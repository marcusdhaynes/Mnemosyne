//! WPD calls (Windows only). Read-only: every device is opened with
//! `WPD_CLIENT_DESIRED_ACCESS = GENERIC_READ`, and the only interfaces used are
//! enumeration, property reads and `IPortableDeviceResources::GetStream(STGM_READ)`.
//! No call here can create, change, move or delete a device object.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::io::{self, Read};
use std::rc::Rc;

use windows::core::{GUID, PCWSTR, PWSTR};
use windows::Win32::Devices::PortableDevices::{
    IPortableDevice, IPortableDeviceContent, IPortableDeviceKeyCollection, IPortableDeviceManager,
    IPortableDeviceProperties, IPortableDeviceValues, PortableDeviceFTM, PortableDeviceKeyCollection,
    PortableDeviceManager, PortableDeviceValues, WPD_CLIENT_DESIRED_ACCESS, WPD_CLIENT_MAJOR_VERSION,
    WPD_CLIENT_MINOR_VERSION, WPD_CLIENT_NAME, WPD_CLIENT_REVISION, WPD_CLIENT_SHARE_MODE,
    WPD_CONTENT_TYPE_FOLDER, WPD_CONTENT_TYPE_FUNCTIONAL_OBJECT, WPD_DEVICE_MANUFACTURER,
    WPD_DEVICE_MODEL, WPD_DEVICE_OBJECT_ID, WPD_OBJECT_CONTENT_TYPE, WPD_OBJECT_DATE_CREATED,
    WPD_OBJECT_DATE_MODIFIED, WPD_OBJECT_ISHIDDEN, WPD_OBJECT_NAME, WPD_OBJECT_ORIGINAL_FILE_NAME,
    WPD_OBJECT_SIZE, WPD_RESOURCE_DEFAULT,
};
use windows::Win32::Foundation::{FILETIME, GENERIC_READ, S_OK};
use windows::Win32::System::Com::StructuredStorage::PropVariantToFileTime;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, IStream, CLSCTX_INPROC_SERVER,
    COINIT_MULTITHREADED, STGM_READ,
};
use windows::Win32::System::Variant::PSTF_LOCAL;
use windows::Win32::UI::Shell::PropertiesSystem::PROPERTYKEY;

use super::{
    build_enumeration, device_kind_for, folder_rule, reads_whole_storage, FolderRule, PortableDeviceInfo,
    WalkedObject, WpdUri,
};
use crate::error::{Error, Result};
use crate::file::Enumeration;
use crate::formats::FormatResolver;

const MAX_DEPTH: usize = 24;
/// FILE_SHARE_READ | FILE_SHARE_WRITE: never lock Explorer or the Photos app out.
const SHARE_READ_WRITE: u32 = 0x1 | 0x2;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn werr(ctx: &str, e: windows::core::Error) -> Error {
    // REGDB_E_CLASSNOTREG: WPD is not installed (Windows N/KN without the Media
    // Feature Pack, Windows Server, or Wine).
    if e.code().0 as u32 == 0x8004_0154 {
        return Error::Message(format!(
            "portable device: {ctx}: Windows Portable Devices is not available on this system (0x80040154; on Windows N install the Media Feature Pack)"
        ));
    }
    Error::Message(format!("portable device: {ctx}: {e}"))
}

thread_local! {
    static COM_READY: Cell<bool> = const { Cell::new(false) };
    static SESSIONS: RefCell<HashMap<String, Session>> = RefCell::new(HashMap::new());
}

/// COM stays initialized for the life of the thread so cached device sessions
/// remain valid between calls. If the thread is already an STA (RPC_E_CHANGED_MODE),
/// COM is still usable and we leave it as it is.
fn ensure_com() {
    COM_READY.with(|ready| {
        if !ready.get() {
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            ready.set(true);
        }
    });
}

unsafe fn take_pwstr(p: PWSTR) -> Option<String> {
    if p.is_null() {
        return None;
    }
    let s = p.to_string().ok();
    CoTaskMemFree(Some(p.0 as *const core::ffi::c_void));
    s
}

fn filetime_ms(ft: FILETIME) -> Option<u64> {
    let ticks = ((ft.dwHighDateTime as u64) << 32) | ft.dwLowDateTime as u64;
    // 100 ns ticks since 1601-01-01 -> ms since 1970-01-01.
    (ticks / 10_000).checked_sub(11_644_473_600_000)
}

fn get_string(v: &IPortableDeviceValues, key: &PROPERTYKEY) -> Option<String> {
    unsafe { v.GetStringValue(key).ok().and_then(|p| take_pwstr(p)) }.filter(|s| !s.is_empty())
}

/// WPD dates are VT_DATE in the device's local time; convert to UTC epoch ms.
fn get_date(v: &IPortableDeviceValues, key: &PROPERTYKEY) -> Option<u64> {
    unsafe {
        let pv = v.GetValue(key).ok()?;
        let ft = PropVariantToFileTime(&pv, PSTF_LOCAL).ok()?;
        filetime_ms(ft)
    }
}

fn manager() -> Result<IPortableDeviceManager> {
    ensure_com();
    unsafe { CoCreateInstance(&PortableDeviceManager, None, CLSCTX_INPROC_SERVER) }
        .map_err(|e| werr("could not start the Windows Portable Devices service", e))
}

/// Two-call pattern used by IPortableDeviceManager string getters.
fn manager_string(f: impl Fn(PWSTR, *mut u32) -> windows::core::Result<()>) -> Option<String> {
    let mut len = 0u32;
    f(PWSTR::null(), &mut len).ok()?;
    if len == 0 {
        return None;
    }
    let mut buf = vec![0u16; len as usize + 1];
    let mut len2 = buf.len() as u32;
    f(PWSTR(buf.as_mut_ptr()), &mut len2).ok()?;
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..end])).filter(|s| !s.trim().is_empty())
}

struct ManagerInfo {
    friendly_name: Option<String>,
    manufacturer: Option<String>,
    description: Option<String>,
}

fn manager_info(mgr: &IPortableDeviceManager, device_id: &str) -> ManagerInfo {
    let id = wide(device_id);
    let pid = PCWSTR(id.as_ptr());
    ManagerInfo {
        friendly_name: manager_string(|p, l| unsafe { mgr.GetDeviceFriendlyName(pid, p, l) }),
        manufacturer: manager_string(|p, l| unsafe { mgr.GetDeviceManufacturer(pid, p, l) }),
        description: manager_string(|p, l| unsafe { mgr.GetDeviceDescription(pid, p, l) }),
    }
}

fn device_ids(mgr: &IPortableDeviceManager) -> Result<Vec<String>> {
    unsafe {
        let _ = mgr.RefreshDeviceList();
        let mut count = 0u32;
        mgr.GetDevices(std::ptr::null_mut(), &mut count)
            .map_err(|e| werr("list devices", e))?;
        if count == 0 {
            return Ok(Vec::new());
        }
        let mut ids = vec![PWSTR::null(); count as usize];
        mgr.GetDevices(ids.as_mut_ptr(), &mut count)
            .map_err(|e| werr("list devices", e))?;
        Ok(ids
            .into_iter()
            .take(count as usize)
            .filter_map(|p| take_pwstr(p))
            .collect())
    }
}

#[derive(Clone, Debug)]
struct Obj {
    id: String,
    name: String,
    is_folder: bool,
    hidden: bool,
    size: Option<u64>,
    created_ms: Option<u64>,
    modified_ms: Option<u64>,
}

struct Session {
    _device: IPortableDevice,
    content: IPortableDeviceContent,
    props: IPortableDeviceProperties,
    keys: IPortableDeviceKeyCollection,
    /// parent object id -> children, so each folder is listed once per session.
    children: HashMap<String, Rc<Vec<Obj>>>,
    manufacturer: Option<String>,
    model: Option<String>,
}

impl Session {
    fn open(device_id: &str) -> Result<Self> {
        ensure_com();
        unsafe {
            let device: IPortableDevice = CoCreateInstance(&PortableDeviceFTM, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| werr("create device object", e))?;
            let info: IPortableDeviceValues =
                CoCreateInstance(&PortableDeviceValues, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| werr("create client info", e))?;
            let name = wide("Mnemosyne");
            info.SetStringValue(&WPD_CLIENT_NAME, PCWSTR(name.as_ptr()))
                .map_err(|e| werr("client info", e))?;
            info.SetUnsignedIntegerValue(&WPD_CLIENT_MAJOR_VERSION, 0)
                .map_err(|e| werr("client info", e))?;
            info.SetUnsignedIntegerValue(&WPD_CLIENT_MINOR_VERSION, 1)
                .map_err(|e| werr("client info", e))?;
            info.SetUnsignedIntegerValue(&WPD_CLIENT_REVISION, 0)
                .map_err(|e| werr("client info", e))?;
            // Read-only access. This is the guarantee that nothing on the phone changes.
            info.SetUnsignedIntegerValue(&WPD_CLIENT_DESIRED_ACCESS, GENERIC_READ.0)
                .map_err(|e| werr("client info", e))?;
            info.SetUnsignedIntegerValue(&WPD_CLIENT_SHARE_MODE, SHARE_READ_WRITE)
                .map_err(|e| werr("client info", e))?;
            let id = wide(device_id);
            device.Open(PCWSTR(id.as_ptr()), &info).map_err(|e| {
                werr(
                    "open the device (unlock it; on an iPhone tap Trust; on Android choose File transfer)",
                    e,
                )
            })?;
            let content = device.Content().map_err(|e| werr("device content", e))?;
            let props = content.Properties().map_err(|e| werr("device properties", e))?;
            let keys: IPortableDeviceKeyCollection =
                CoCreateInstance(&PortableDeviceKeyCollection, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| werr("create key collection", e))?;
            for key in [
                &WPD_OBJECT_NAME,
                &WPD_OBJECT_ORIGINAL_FILE_NAME,
                &WPD_OBJECT_CONTENT_TYPE,
                &WPD_OBJECT_SIZE,
                &WPD_OBJECT_DATE_CREATED,
                &WPD_OBJECT_DATE_MODIFIED,
                &WPD_OBJECT_ISHIDDEN,
            ] {
                keys.Add(key).map_err(|e| werr("key collection", e))?;
            }
            let (manufacturer, model) = match props.GetValues(WPD_DEVICE_OBJECT_ID, None) {
                Ok(v) => (get_string(&v, &WPD_DEVICE_MANUFACTURER), get_string(&v, &WPD_DEVICE_MODEL)),
                Err(_) => (None, None),
            };
            Ok(Self {
                _device: device,
                content,
                props,
                keys,
                children: HashMap::new(),
                manufacturer,
                model,
            })
        }
    }

    fn read_obj(&self, id: &str) -> Result<Obj> {
        let idw = wide(id);
        let v = unsafe { self.props.GetValues(PCWSTR(idw.as_ptr()), &self.keys) }
            .map_err(|e| werr("read object properties", e))?;
        let name = get_string(&v, &WPD_OBJECT_ORIGINAL_FILE_NAME)
            .or_else(|| get_string(&v, &WPD_OBJECT_NAME))
            .unwrap_or_else(|| id.to_string());
        let ctype: Option<GUID> = unsafe { v.GetGuidValue(&WPD_OBJECT_CONTENT_TYPE) }.ok();
        let is_folder = matches!(ctype, Some(g) if g == WPD_CONTENT_TYPE_FOLDER || g == WPD_CONTENT_TYPE_FUNCTIONAL_OBJECT);
        let hidden = unsafe { v.GetBoolValue(&WPD_OBJECT_ISHIDDEN) }
            .map(|b| b.as_bool())
            .unwrap_or(false);
        Ok(Obj {
            id: id.to_string(),
            name,
            is_folder,
            hidden,
            size: if is_folder {
                None
            } else {
                unsafe { v.GetUnsignedLargeIntegerValue(&WPD_OBJECT_SIZE) }.ok()
            },
            created_ms: get_date(&v, &WPD_OBJECT_DATE_CREATED),
            modified_ms: get_date(&v, &WPD_OBJECT_DATE_MODIFIED),
        })
    }

    fn children(&mut self, parent: &str) -> Result<Rc<Vec<Obj>>> {
        if let Some(c) = self.children.get(parent) {
            return Ok(c.clone());
        }
        let pw = wide(parent);
        let en = unsafe { self.content.EnumObjects(0, PCWSTR(pw.as_ptr()), None) }
            .map_err(|e| werr("list folder", e))?;
        let mut ids = Vec::new();
        loop {
            let mut batch = [PWSTR::null(); 128];
            let mut fetched = 0u32;
            let hr = unsafe { en.Next(&mut batch, &mut fetched) };
            for p in batch.iter().take(fetched as usize) {
                if let Some(s) = unsafe { take_pwstr(*p) } {
                    ids.push(s);
                }
            }
            if hr.is_err() {
                return Err(werr("list folder", windows::core::Error::from(hr)));
            }
            if hr != S_OK || fetched == 0 {
                break;
            }
        }
        let mut objs = Vec::with_capacity(ids.len());
        for id in ids {
            // One unreadable object should not hide the rest of the folder.
            if let Ok(o) = self.read_obj(&id) {
                objs.push(o);
            }
        }
        let rc = Rc::new(objs);
        self.children.insert(parent.to_string(), rc.clone());
        Ok(rc)
    }

    /// Resolve names below the device root to an object. Root is "DEVICE".
    fn resolve(&mut self, segments: &[String]) -> Result<Obj> {
        let mut current = Obj {
            id: "DEVICE".into(),
            name: String::new(),
            is_folder: true,
            hidden: false,
            size: None,
            created_ms: None,
            modified_ms: None,
        };
        for seg in segments {
            let mut found = find_child(&self.children(&current.id)?, seg);
            if found.is_none() {
                // The phone may have changed since we cached this folder.
                self.children.remove(&current.id);
                found = find_child(&self.children(&current.id)?, seg);
            }
            current = found.ok_or_else(|| {
                Error::Message(format!("portable device: not found: {}", segments.join("/")))
            })?;
        }
        Ok(current)
    }

    fn walk(
        &mut self,
        parent: &Obj,
        segs: &mut Vec<String>,
        storage_depth: usize,
        filter: bool,
        out: &mut Vec<WalkedObject>,
        skipped: &mut u64,
    ) -> Result<()> {
        if segs.len() > MAX_DEPTH {
            return Ok(());
        }
        let kids = self.children(&parent.id)?;
        for child in kids.iter() {
            if child.hidden || child.name.starts_with('.') {
                if !child.is_folder {
                    *skipped += 1;
                }
                continue;
            }
            segs.push(child.name.clone());
            if child.is_folder {
                let mut child_filter = filter;
                if filter {
                    match folder_rule(&segs[storage_depth..]) {
                        FolderRule::Include => child_filter = false,
                        FolderRule::Descend => {}
                        FolderRule::Skip => {
                            segs.pop();
                            continue;
                        }
                    }
                }
                // A folder that cannot be listed is skipped, not fatal.
                let _ = self.walk(child, segs, storage_depth, child_filter, out, skipped);
            } else if filter {
                // Loose files at a storage root or in WhatsApp/ are not media folders.
                *skipped += 1;
            } else {
                out.push(WalkedObject {
                    segments: segs.clone(),
                    object_id: child.id.clone(),
                    size: child.size,
                    created_ms: child.created_ms,
                    modified_ms: child.modified_ms,
                });
            }
            segs.pop();
        }
        Ok(())
    }
}

fn find_child(kids: &[Obj], name: &str) -> Option<Obj> {
    kids.iter()
        .find(|o| o.name == name)
        .or_else(|| kids.iter().find(|o| o.name.eq_ignore_ascii_case(name)))
        .cloned()
}

/// Run `f` with an open (cached) session. A failed call drops the session so the
/// next call reopens the device (for example after it was unplugged).
fn with_session<R>(device_id: &str, f: impl FnOnce(&mut Session) -> Result<R>) -> Result<R> {
    SESSIONS.with(|cell| {
        let mut map = cell.borrow_mut();
        if !map.contains_key(device_id) {
            let s = Session::open(device_id)?;
            map.insert(device_id.to_string(), s);
        }
        let result = f(map.get_mut(device_id).expect("session inserted"));
        if result.is_err() {
            map.remove(device_id);
        }
        result
    })
}

pub(super) fn discover() -> Result<Vec<PortableDeviceInfo>> {
    let mgr = manager()?;
    let mut out = Vec::new();
    for id in device_ids(&mgr)? {
        let mi = manager_info(&mgr, &id);
        let opened = with_session(&id, |s| Ok((s.manufacturer.clone(), s.model.clone())));
        let (manufacturer, model, note) = match opened {
            Ok((m, md)) => (m.or(mi.manufacturer.clone()), md, None),
            Err(e) => (mi.manufacturer.clone(), None, Some(e.to_string())),
        };
        let friendly = mi
            .friendly_name
            .clone()
            .or_else(|| mi.description.clone())
            .or_else(|| model.clone())
            .unwrap_or_else(|| "Portable device".into());
        let kind = device_kind_for(manufacturer.as_deref(), model.as_deref(), Some(&friendly));
        out.push(PortableDeviceInfo {
            uri: WpdUri::device(id.clone()).to_string(),
            device_id: id,
            friendly_name: friendly,
            manufacturer,
            model,
            description: mi.description,
            device_kind: kind.to_string(),
            note,
        });
    }
    Ok(out)
}

pub(super) fn enumerate(uri: &WpdUri, resolver: &dyn FormatResolver) -> Result<Enumeration> {
    let mgr = manager()?;
    let mi = manager_info(&mgr, &uri.device_id);
    let (objects, skipped, kind, label) = with_session(&uri.device_id, |s| {
        let kind = device_kind_for(
            s.manufacturer.as_deref().or(mi.manufacturer.as_deref()),
            s.model.as_deref(),
            mi.friendly_name.as_deref(),
        );
        let label = mi
            .friendly_name
            .clone()
            .or_else(|| s.model.clone())
            .unwrap_or_else(|| "Portable device".into());
        let whole = reads_whole_storage(kind);
        let mut out = Vec::new();
        let mut skipped = 0u64;
        let target = s.resolve(&uri.segments)?;
        let mut segs = uri.segments.clone();
        if !target.is_folder {
            out.push(WalkedObject {
                segments: segs,
                object_id: target.id.clone(),
                size: target.size,
                created_ms: target.created_ms,
                modified_ms: target.modified_ms,
            });
        } else if uri.segments.is_empty() {
            // Device root: each child is a storage (Internal shared storage, SD card).
            let storages = s.children(&target.id)?;
            for storage in storages.iter() {
                if storage.hidden || !storage.is_folder {
                    continue;
                }
                segs.push(storage.name.clone());
                let _ = s.walk(storage, &mut segs, 1, !whole, &mut out, &mut skipped);
                segs.pop();
            }
        } else if uri.segments.len() == 1 {
            // One storage: apply the media-folder rules below it.
            s.walk(&target, &mut segs, 1, !whole, &mut out, &mut skipped)?;
        } else {
            // A folder the user picked: read all of it.
            s.walk(&target, &mut segs, uri.segments.len(), false, &mut out, &mut skipped)?;
        }
        Ok((out, skipped, kind, label))
    })?;
    build_enumeration(uri, label, kind, objects, skipped, resolver)
}

pub(super) fn stat(uri: &WpdUri) -> Result<Option<u64>> {
    with_session(&uri.device_id, |s| {
        let obj = s.resolve(&uri.segments)?;
        if obj.is_folder {
            return Err(Error::Message(format!("portable device: {uri} is a folder")));
        }
        Ok(obj.size)
    })
}

struct StreamReader(IStream);

impl Read for StreamReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let want = buf.len().min(u32::MAX as usize) as u32;
        let mut got = 0u32;
        let hr = unsafe { self.0.Read(buf.as_mut_ptr() as *mut core::ffi::c_void, want, Some(&mut got)) };
        if hr.is_err() {
            return Err(io::Error::other(format!("portable device read failed: {}", windows::core::Error::from(hr))));
        }
        Ok(got as usize)
    }
}

pub(super) fn open_reader(uri: &WpdUri) -> Result<(Option<u64>, Box<dyn Read>)> {
    with_session(&uri.device_id, |s| {
        let obj = s.resolve(&uri.segments)?;
        if obj.is_folder {
            return Err(Error::Message(format!("portable device: {uri} is a folder")));
        }
        let resources = unsafe { s.content.Transfer() }.map_err(|e| werr("open transfer", e))?;
        let idw = wide(&obj.id);
        let mut optimal = 0u32;
        let mut stream: Option<IStream> = None;
        unsafe {
            resources.GetStream(
                PCWSTR(idw.as_ptr()),
                &WPD_RESOURCE_DEFAULT,
                STGM_READ.0,
                &mut optimal,
                &mut stream,
            )
        }
        .map_err(|e| werr("open file for reading", e))?;
        let stream = stream.ok_or_else(|| Error::Message("portable device: no data stream".into()))?;
        Ok((obj.size, Box::new(StreamReader(stream)) as Box<dyn Read>))
    })
}
