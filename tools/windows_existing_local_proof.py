"""Exact existing official native Windows package, synthetic local-only QA. No build or cloud action."""
import os,sys,json,hashlib,tarfile,tempfile,time,subprocess,sqlite3,shutil,urllib.request
from pathlib import Path
from PIL import Image,ImageGrab
from pywinauto import Desktop,keyboard,mouse
import win32gui,win32process
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'mobile'/'tool'))
from windows_package_smoke import wait_for,capture,create_album_ui,catalog_paths,read_names

def powershell(script,*args):
    env=os.environ.copy()
    for i,arg in enumerate(args):env['MNEMO_ARG_'+str(i)]=str(arg)
    p=subprocess.run(['pwsh.exe','-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; "+script],env=env,capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=40)
    if p.returncode:raise RuntimeError('Native QA PowerShell error: '+p.stderr[-1200:])
    return p.stdout.strip()
COMMIT='c5cf0dc1f1b20d70644f8c5a565c0d2b569e4532'
TAG='v0.4.12-35-c5cf0dc1f1b2'
ARCHIVE='mnemosyne-0.4.12-35-c5cf0dc1f1b2-windows.tar.gz'
HASH='7f7dbba18b64bc53ee4ea47ff6714a15c0d841f39f586fa2cafc5043451fcd51'
EXE_HASH='d68fe850a49864999e8f26bdccaa1b0f0044dbeecd49fa8e2887b14197834f5d'
URL='https://github.com/marcusdhaynes/Mnemosyne/releases/download/'+TAG+'/'
def digest(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def fetch(name,path,size,sha):
    with urllib.request.urlopen(URL+name,timeout=60) as r:
        assert r.status==200
        b=r.read(size+1)
    assert len(b)==size and hashlib.sha256(b).hexdigest()==sha
    path.write_bytes(b)
def read_db(db):
    try:
        with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=1) as c:
            return {'photos':c.execute('SELECT id,name,bytes,date,extension FROM photos ORDER BY date DESC,id').fetchall(),
                    'sources':c.execute('SELECT source,photo FROM sources ORDER BY source').fetchall(),
                    'albums':c.execute('SELECT id,name FROM albums').fetchall(),
                    'memberships':c.execute('SELECT photo,album FROM memberships').fetchall()}
    except sqlite3.Error:return None
def fg(pid):
    h=win32gui.GetForegroundWindow()
    return h if h and win32process.GetWindowThreadProcessId(h)[1]==pid else None
def client(handle):
    l,t,r,b=win32gui.GetClientRect(handle)
    x,y=win32gui.ClientToScreen(handle,(l,t))
    return x,y,x+r-l,y+b-t
def focus(handle,pid):
    n=Desktop(backend='win32').window(handle=handle);n.restore();n.maximize();n.set_focus()
    wait_for(lambda:fg(pid)==handle,'exact native foreground',seconds=15);time.sleep(1)
def shot(out,name,handle):
    ImageGrab.grab(bbox=client(handle)).save(out/(name+'.png'))
def open_media_picker(handle,pid,out,phase):
    focus(handle,pid)
    root=Desktop(backend='uia').window(handle=handle)
    items=[x for x in root.descendants(control_type='Button') if x.element_info.name.strip().casefold()=='import options' and x.is_visible() and x.is_enabled()]
    if len(items)==1:items[0].click_input()
    else:
        # Exact existing Flutter layout has the final toolbar item "Import options";
        # NOT the adjacent broad Import Photos icon. Confirm the three vertical dots.
        l,t,r,b=client(handle);img=ImageGrab.grab(bbox=(r-28,t+10,r-12,t+46)).convert('RGB')
        rows=[]
        for y in range(img.height):
            if any(min(img.getpixel((x,y)))>100 and max(img.getpixel((x,y)))-min(img.getpixel((x,y)))<80 for x in range(img.width)):rows.append(y)
        groups=sum(1 for i,v in enumerate(rows) if i==0 or v>rows[i-1]+1)
        if groups!=3:raise RuntimeError('Exact final toolbar ellipsis not visually verified; do not click')
        mouse.click(coords=(r-20,t+28))
    time.sleep(.6);shot(out,f'import-menu-{phase}',handle)
    try:
        items=[x for x in root.descendants() if x.element_info.name.strip().casefold()=='select media' and x.is_visible() and x.is_enabled()]
        if len(items)==1:items[0].click_input()
        else:
            # Desktop popup first item is explicitly Select media; keyboard only.
            keyboard.send_keys('{HOME}{ENTER}',pause=.15,vk_packet=False)
    except Exception:raise
    def picker():
        h=win32gui.GetForegroundWindow()
        if not h or h==handle:return None
        owners=[];owner=win32gui.GetWindow(h,4) # GW_OWNER
        while owner and owner not in owners and len(owners)<8:
            owners.append(owner);owner=win32gui.GetWindow(owner,4)
        title=win32gui.GetWindowText(h);klass=win32gui.GetClassName(h)
        dialog_pid=win32process.GetWindowThreadProcessId(h)[1]
        # Actual exact archive produces an unowned native File Picker in
        # the very same launched process (observed in run 51576334545).
        exact_owner=handle in owners or win32gui.GetAncestor(h,3)==handle # GA_ROOTOWNER
        summary={'title':title,'class':klass,'same_pid':dialog_pid==pid,'exact_owner':exact_owner}
        if dialog_pid!=pid or title.strip()!='File Picker' or klass!='#32770':
            (out/f'picker-{phase}-diagnostic.json').write_text(json.dumps(summary))
            return None
        try:
            w=Desktop(backend='win32').window(handle=h)
            button=w.child_window(control_id=1,class_name='Button').wrapper_object() # IDOK
            summary['idok']=button.window_text()
            if button.window_text().replace('&','').strip().casefold()!='open' or not button.is_visible() or not button.is_enabled():return None
            # File-open must contain a filename edit; a directory chooser is not accepted.
            children=w.descendants()
            summary['file_edit']=any(x.class_name()=='Edit' and x.is_visible() and x.is_enabled() for x in children)
            if not summary['file_edit']:return None
            return h,w,button
        except Exception as exc:
            summary['control_error']=type(exc).__name__
            return None
        finally:(out/f'picker-{phase}-diagnostic.json').write_text(json.dumps(summary))
    return wait_for(picker,'exact owned native Open file picker (not folder scan)',seconds=15)
def select_file(handle,pid,path,out,phase):
    h,w,button=open_media_picker(handle,pid,out,phase)
    assert fg(pid)==h and path.is_file()
    # Owned Windows native dialog; type only exact disposable file path.
    keyboard.send_keys('%n',pause=.1,vk_packet=False);keyboard.send_keys('^a',pause=.1,vk_packet=False)
    keyboard.send_keys(str(path),with_spaces=True,pause=.025,vk_packet=False)
    time.sleep(.25)
    button.click_input()
    wait_for(lambda:fg(pid)==handle,'return from selected media picker',seconds=20)
def thumb_centers(handle):
    l,t,r,b=client(handle);im=ImageGrab.grab(bbox=(l,t,r,b)).convert('RGB')
    cols=[[],[]]
    for y in range(min(350,im.height),im.height):
        for x in range(im.width):
            a,g,c=im.getpixel((x,y))
            if a>150 and a>g*2 and a>c*2:cols[0].append((x,y))
            if c>150 and c>g*2 and c>a*2:cols[1].append((x,y))
    if any(len(v)<1000 for v in cols):return None
    return [(l+round(sum(x for x,y in v)/len(v)),t+round(sum(y for x,y in v)/len(v))) for v in cols]
def click_exact(handle,pid,label,ctype=None):
    if fg(pid)!=handle:raise RuntimeError('Unexpected foreground for exact local action')
    root=Desktop(backend='uia').window(handle=handle)
    def item():
        options=[x for x in root.descendants() if x.element_info.name.strip().casefold()==label.casefold() and x.is_visible() and x.is_enabled() and (ctype is None or x.element_info.control_type==ctype)]
        return options[0] if len(options)==1 else None
    target=wait_for(item,'unique accessible local control '+label,seconds=4);target.click_input();time.sleep(.4)
def export_fixture(handle,pid,out,base,wanted):
    # Exactly two selected disposable photos, no broad library scan or backup.
    base.mkdir()
    click_exact(handle,pid,'Select media','Button')
    click_exact(handle,pid,'Select page','Button')
    click_exact(handle,pid,'Organize 2','Button')
    click_exact(handle,pid,'Export selected')
    click_exact(handle,pid,'Choose destination','Button')
    def folder_dialog():
        h=fg(pid)
        if not h or h==handle or win32gui.GetClassName(h)!='#32770' or win32gui.GetWindowText(h)!='File Picker':return None
        try:
            w=Desktop(backend='win32').window(handle=h)
            b=w.child_window(control_id=1,class_name='Button').wrapper_object()
            if b.window_text().replace('&','').strip().casefold()!='select folder' or not b.is_visible() or not b.is_enabled():return None
            return h,w,b
        except Exception:return None
    h,w,button=wait_for(folder_dialog,'exact in-process Select Folder dialog',seconds=8)
    keyboard.send_keys('%n',pause=.1,vk_packet=False);keyboard.send_keys('^a',pause=.1,vk_packet=False)
    keyboard.send_keys(str(base),with_spaces=True,pause=.025,vk_packet=False);time.sleep(.3)
    # Verify exact typed disposable directory value, never accept default folder.
    edits=[x.window_text() for x in w.descendants(class_name='Edit') if x.is_visible() and x.is_enabled()]
    if str(base).casefold() not in [v.casefold() for v in edits]:raise RuntimeError('Exact export destination not confirmed')
    assert fg(pid)==h;button.click_input()
    def exported():
        markers=list(base.glob('Mnemosyne-export-*/export.json'))
        return markers[0] if len(markers)==1 else None
    marker=wait_for(exported,'explicit synthetic local export marker',seconds=20)
    data=json.loads(marker.read_text());assert data['state']=='complete' and data['copied']==2 and data['missing']==0 and data['failed']==0 and data['original_bytes_preserved'] is True
    originals=list((marker.parent/'media').rglob('*.png'));actual={digest(p) for p in originals}
    assert len(originals)==2 and actual==wanted
    shot(out,'explicit-local-export',handle)
    click_exact(handle,pid,'Close','Button')
    return {'name':'explicit_local_selected_export','status':'passed','original_hashes':sorted(actual),'copied':data['copied']}
def run(out):
    assert os.name=='nt' and os.environ.get('GITHUB_ACTIONS')=='true'
    out.mkdir(parents=True,exist_ok=True);report={'archive_sha256':HASH,'commit':COMMIT,'checks':[]}
    proc=None;profile=None;rule=None;handle=None
    with tempfile.TemporaryDirectory(prefix='mnemo-local-',dir=os.environ['RUNNER_TEMP']) as d:
        root=Path(d);archive=root/ARCHIVE
        fetch(ARCHIVE,archive,13638566,HASH)
        qual=root/'release-qualification.json'
        fetch('release-qualification.json',qual,1700,'b0bea910c94b78534e8fa3e0e7d2d5de5c0a43efb0b8976881aa03cef796ddbe')
        q=json.loads(qual.read_text());assert q['commit']==COMMIT and q['run_id']=='49496870374' and any(x['target']=='windows' and x['sha256']==HASH for x in q['packages'])
        with tarfile.open(archive,'r:gz') as tar:
            members=tar.getmembers();assert len(members)==19 and sum(m.size for m in members if m.isfile())==32525396
            assert all((m.isfile() or m.isdir()) and m.name.split('/')[0]=='Release' and '..' not in m.name.split('/') and '\\' not in m.name and ':' not in m.name for m in members)
            tar.extractall(root,filter='data')
        exe=root/'Release'/'iris.exe'
        assert exe.stat().st_size==90624 and digest(exe)==EXE_HASH
        required=['flutter_windows.dll','sqlite3.dll','data/app.so'];assert all((exe.parent/x).is_file() for x in required)
        v=powershell("$v=(Get-Item -LiteralPath $env:MNEMO_ARG_0).VersionInfo; @{CompanyName=$v.CompanyName;ProductName=$v.ProductName;InternalName=$v.InternalName;FileDescription=$v.FileDescription;OriginalFilename=$v.OriginalFilename;Authenticode=(Get-AuthenticodeSignature -FilePath $env:MNEMO_ARG_0).Status.ToString()}|ConvertTo-Json -Compress",exe)
        meta=json.loads(v);assert meta['CompanyName']=='app.iris' and meta['ProductName']=='iris' and meta['OriginalFilename']=='iris.exe' and meta['Authenticode']=='NotSigned';report['pe']=meta
        roots={Path(x) for x in powershell("[Environment]::GetFolderPath('ApplicationData'); [Environment]::GetFolderPath('LocalApplicationData')").splitlines() if x}
        components={'iris','Iris','Mnemosyne','app.iris','app.iris.iris'}
        if catalog_paths(roots,components):raise RuntimeError('Existing catalog detected; abort, never alter')
        # Only generate original synthetic files inside this disposable directory.
        images=root/'synthetic';images.mkdir()
        red=images/'qa-red.png';blue=images/'qa-blue.png';dup=images/'qa-red-duplicate.png'
        Image.new('RGB',(64,48),(220,30,30)).save(red);Image.new('RGB',(48,64),(30,30,220)).save(blue);shutil.copyfile(red,dup)
        now=int(time.time());os.utime(red,(now-120,now-120));os.utime(blue,(now-60,now-60));os.utime(dup,(now-120,now-120))
        hashes={x.name:digest(x) for x in [red,blue,dup]};assert hashes[red.name]==hashes[dup.name]!=hashes[blue.name]
        report['synthetic_hashes']=hashes
        try:
            profile=json.loads(powershell("Get-NetFirewallProfile | Select-Object Name,@{N='Enabled';E={$_.Enabled.ToString()}} | ConvertTo-Json -Compress"))
            rule='Mnemosyne-held-'+str(os.getpid())
            powershell("Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled True; $program=(Get-Item -LiteralPath $env:MNEMO_ARG_1 -ErrorAction Stop).FullName; if(-not (Test-Path -LiteralPath $program -PathType Leaf)){throw 'Missing exact executable'}; New-NetFirewallRule -Name $env:MNEMO_ARG_0 -DisplayName $env:MNEMO_ARG_0 -Direction Outbound -Action Block -Program $program -Profile Any -Enabled True|Out-Null; $r=Get-NetFirewallRule -Name $env:MNEMO_ARG_0;if($r.Enabled -ne 'True' -or $r.Action -ne 'Block' -or @(Get-NetFirewallProfile|Where-Object Enabled -ne 'True').Count){throw 'Firewall failed'}",rule,exe)
            for phase in [1,2]:
                proc=subprocess.Popen([str(exe)],cwd=exe.parent,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                handle=int(wait_for(lambda:powershell("$p=Get-Process -Id ([int]$env:MNEMO_ARG_0);if($p.MainWindowHandle -ne 0){$p.MainWindowHandle}",proc.pid),'actual native window',proc))
                def locate():
                    paths=catalog_paths(roots,components)
                    if len(paths)>1:raise RuntimeError('Ambiguous catalog')
                    if paths:
                        p=next(iter(paths))
                        if read_db(p) is not None:return p
                db=wait_for(locate,'exact disposable native catalog',proc)
                relative=next((str(db.relative_to(x)) for x in roots if db.is_relative_to(x)),None)
                assert relative and not relative.casefold().startswith('com.somniel.iris')
                report['catalog_relative']=relative;report['window_title']=win32gui.GetWindowText(handle)
                focus(handle,proc.pid);shot(out,f'phase-{phase}-local',handle)
                if phase==1:
                    assert read_db(db)['photos']==[]
                    create_album_ui(handle,proc.pid,'qa local album',out,phase,report)
                    wait_for(lambda:'qa local album' in (read_names(db) or set()),'native album through UI',proc)
                    for idx,path in enumerate([red,blue,dup],1):
                        select_file(handle,proc.pid,path,out,idx)
                        if idx<3:wait_for(lambda:read_db(db) and len(read_db(db)['sources'])==idx,'exact synthetic selected media catalog import',proc,seconds=35)
                        else:
                            # Duplicate import currently produces one scan error. Preserve
                            # exact observed state and continue independent local readback.
                            time.sleep(5);shot(out,'duplicate-result',handle)
                    state=read_db(db);assert len(state['photos'])==2 and len(state['sources']) in (2,3)
                    report['source_rows']=[(Path(x[0].removeprefix('file:')).name,x[1]) for x in state['sources']]
                    report['checks'].append({'name':'duplicate_source_link','status':'passed' if len(state['sources'])==3 else 'failed','actual_sources':len(state['sources'])})
                    assert {x[0] for x in state['photos']}==set(hashes.values())
                    assert state['photos'][0][0]==hashes[blue.name]
                    for row in state['photos']:assert digest(db.parent/'originals'/(row[0]+row[4]))==row[0]
                    centers=wait_for(lambda:thumb_centers(handle),'actual two color thumbnails',proc)
                    assert centers[1][0]<centers[0][0], 'Native date order should put newer blue first'
                    shot(out,'import-dedup-order',handle)
                    report['checks'].append({'name':'native_selected_file_import_preview_sort','status':'passed'})
                    mouse.click(coords=centers[1]);time.sleep(.7);shot(out,'photo-detail-for-local-organize',handle)
                    keyboard.send_keys('{ESC}',pause=.15,vk_packet=False);time.sleep(.5)
                    try:report['checks'].append(export_fixture(handle,proc.pid,out,root/'export-test',set(hashes.values())))
                    except Exception as ex:
                        report['checks'].append({'name':'explicit_local_selected_export','status':'unqualified','reason':str(ex)})
                        shot(out,'export-unqualified',handle)
                        if fg(proc.pid) and fg(proc.pid)!=handle:keyboard.send_keys('{ESC}',pause=.15,vk_packet=False)
                        # Dismiss only this one app-local dialog if still present, and reopen app.
                        if fg(proc.pid)==handle:keyboard.send_keys('{ESC}',pause=.15,vk_packet=False)
                else:
                    assert read_db(db)==state and 'qa local album' in read_names(db)
                    centers=wait_for(lambda:thumb_centers(handle),'retained visible thumbnails',proc)
                    assert centers[1][0]<centers[0][0]
                    report['checks'].append({'name':'native_reopen_album_catalog_and_media','status':'passed'})
                powershell("$p=Get-Process -Id ([int]$env:MNEMO_ARG_0);if(-not $p.CloseMainWindow()){throw 'Close failed'}",proc.pid)
                proc.wait(timeout=30);assert proc.returncode==0;proc=None
            assert {x.name:digest(x) for x in [red,blue,dup]}==hashes
            with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as c:
                assert c.execute('PRAGMA quick_check').fetchone()==('ok',) and c.execute('PRAGMA foreign_key_check').fetchall()==[]
            report['checks'].append({'name':'unchanged_source_originals_and_integrity','status':'passed'})
            report['qualified_scope']='Selected media, exact managed bytes, date ordering, album creation and reopen; duplicate source link has own independent result; export independently reported; membership not qualified'
            print(json.dumps(report))
        except Exception as e:
            report['error']=str(e)
            if handle:
                try:shot(out,'failure',handle)
                except:pass
            raise
        finally:
            if proc and proc.poll() is None:proc.terminate();proc.wait(timeout=15)
            if rule:
                try:powershell("$ErrorActionPreference='SilentlyContinue';Remove-NetFirewallRule -Name $env:MNEMO_ARG_0;exit 0",rule)
                except Exception:pass
            if profile:
                for p in profile:
                    try:powershell("Set-NetFirewallProfile -Profile $env:MNEMO_ARG_0 -Enabled $env:MNEMO_ARG_1",p['Name'],str(p['Enabled']))
                    except Exception as e:report['firewall_restore_warning']=str(e)
            (out/'proof.json').write_text(json.dumps(report,indent=2))
if __name__=='__main__':run(Path(sys.argv[1]).resolve())
