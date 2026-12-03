import { createHash } from 'node:crypto';

export const ROOT_NAME = 'Mnemosyne - Private Storage';
export function segment(value) {
  if (typeof value !== 'string') throw new Error('Invalid folder label');
  const result = value.normalize('NFC').replace(/[\/\\\u0000-\u001f\u007f]/g, '_').trim().slice(0, 120);
  if (!result || result === '.' || result === '..') throw new Error('Invalid folder label');
  return result;
}
export function stamp(date, timeZone = 'UTC') {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new Error('Invalid backup time');
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(date);
  const p = Object.fromEntries(parts.map(({type,value})=>[type,value]));
  return p.year+p.month+p.day+p.hour+p.minute;
}
const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const quote = s => s.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
const folder = 'application/vnd.google-apps.folder';
const BASE = 'https://www.googleapis.com/drive/v3/';
export function createBusinessDrive({getAccessToken, expectedOwner, rootId, approved=false, fetchImpl=fetch}) {
  if (!approved) throw new Error('Drive backup disabled pending provider approval');
  if (!expectedOwner || !rootId || typeof getAccessToken !== 'function') throw new Error('Missing business configuration');
  const owner = expectedOwner.trim().toLowerCase();
  async function request(path, options={}) {
    const token = await getAccessToken();
    if (!token) throw new Error('Business Drive authorization missing');
    const response = await fetchImpl(BASE+path, {...options, headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...options.headers}});
    if (!response.ok) throw new Error('Drive request failed: '+response.status);
    return response.json();
  }
  async function verify() {
    const {user} = await request('about?fields=user(emailAddress)');
    if (user?.emailAddress?.toLowerCase() !== owner) throw new Error('Wrong Google Drive account');
    const root = await request('files/'+encodeURIComponent(rootId)+'?fields=id,name,mimeType,trashed,ownedByMe,shared');
    if (root.name !== ROOT_NAME || root.mimeType !== folder || root.trashed || !root.ownedByMe || root.shared) throw new Error('Business root must be private and business-owned');
    return root.id;
  }
  async function ensure(parent, name, key) {
    const q = "'"+quote(parent)+"' in parents and trashed = false and mimeType = '"+folder+"' and appProperties has { key='mnemosyneKey' and value='"+key+"' }";
    const result = await request('files?'+new URLSearchParams({q,fields:'nextPageToken,files(id,name,shared)',pageSize:'100'}));
    if (result.nextPageToken || result.files.length > 1) throw new Error('Ambiguous backup folder; reconcile before continuing');
    if (result.files.length) {
      if (result.files[0].shared) throw new Error('Backup folder unexpectedly shared');
      return result.files[0].id;
    }
    const created = await request('files?fields=id,name,shared',{method:'POST',body:JSON.stringify({name,mimeType:folder,parents:[parent],appProperties:{mnemosyneKey:key}})});
    if (created.shared || !created.id) throw new Error('Unsafe folder creation result');
    return created.id;
  }
  // All identity fields below must come from authenticated server-side records, never raw client authorization claims.
  // Caller must serialize operations by account/device/session to avoid concurrent duplicate creation.
  async function ensureBackupPath({accountId,deviceId,deviceName,deviceModel,sessionId,startedAt,timeZone='UTC',customerFolders=[],consent=false}) {
    if (consent !== true) throw new Error('Backup consent required');
    for (const id of [accountId,deviceId,sessionId]) if (typeof id !== 'string' || !id.trim()) throw new Error('Missing authenticated identifier');
    const root = await verify();
    const label = segment(deviceName)+' ['+segment(deviceModel)+']';
    const timestamp = stamp(startedAt,timeZone);
    const deviceKey = hash('device',accountId,deviceId);
    const device = await ensure(root,label,deviceKey);
    const sessionKey = hash('session',accountId,deviceId,sessionId);
    const session = await ensure(device,'['+timestamp+']',sessionKey);
    const ids = {};
    for (const name of new Set(customerFolders.map(segment))) {
      const id = await ensure(session,name,hash('folder',sessionKey,name));
      Object.defineProperty(ids,name,{value:id,enumerable:true});
    }
    return {deviceFolderId:device,sessionFolderId:session,customerFolders:ids};
  }
  // Call from a trusted backend after authenticating the customer, checking current consent,
  // reserving capacity and taking a durable per-device/session lock. Never expose tokens or
  // arbitrary Drive folder IDs to the client. Keep the input path relative to the selected source.
  async function ensureOriginalParent(context, relativeFolders = []) {
    if (!Array.isArray(relativeFolders) || relativeFolders.length > 64) throw new Error('Invalid relative path');
    const labels = relativeFolders.map(segment);
    const path = await ensureBackupPath({...context,customerFolders:[]});
    let parent = path.sessionFolderId;
    const sessionKey = hash('session',context.accountId,context.deviceId,context.sessionId);
    const chain = [];
    for (const label of labels) {
      chain.push(label);
      parent = await ensure(parent,label,hash('relative-folder',sessionKey,...chain));
    }
    return parent;
  }
  return {verify,ensureBackupPath,ensureOriginalParent};
}
