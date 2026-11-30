import {sha256} from './fingerprint.js';
import {isVideo,videoDuration} from './media.js';
import {validateAlbums} from './album-tree.js';
import {MAX_BACKUP,encodeBackup,decodeBackup} from './backup.js';
export const LEGACY_NAME='mnemosyne-library',MAX_LEGACY=50000;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Legacy read aborted'));t.onerror=()=>no(t.error)});
const validStr=(v,n)=>typeof v==='string'&&v.length<=n;
const time=v=>Number.isSafeInteger(v)&&v>=0;
const fail=m=>{throw Error(m)};
const unique=a=>[...new Set(a)];
export async function readLegacy(){
 const db=await new Promise((resolve,reject)=>{
  const r=indexedDB.open(LEGACY_NAME);let absent=false,blocked=false;
  r.onupgradeneeded=()=>{absent=true;r.transaction.abort()};
  r.onerror=()=>absent?resolve(null):reject(r.error);
  r.onblocked=()=>{blocked=true;reject(Error('Close other legacy library tabs and retry'))};
  r.onsuccess=()=>{if(blocked)r.result.close();else resolve(r.result)};
 });
 if(!db)return null;
 try{
  if(db.version!==1||!['photos','media','albums'].every(k=>db.objectStoreNames.contains(k)))fail('Unsupported legacy database schema');
  const t=db.transaction(['photos','media','albums'],'readonly'),p=done(t);
  try{
   const counts=await Promise.all(['photos','media','albums'].map(k=>req(t.objectStore(k).count())));
   if(counts.some(n=>n>MAX_LEGACY)||counts[0]!==counts[1])fail('Legacy library exceeds migration limits or contains missing/orphaned originals');
   const [photos,media,albums]=await Promise.all(['photos','media','albums'].map(k=>req(t.objectStore(k).getAll())));await p;
   return {photos,media,albums};
  }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
 }finally{db.close()}
}
export async function prepareLegacy(raw,progress=()=>{}){
 if(!raw||!['photos','media','albums'].every(k=>Array.isArray(raw[k])&&raw[k].length<=MAX_LEGACY))fail('Invalid legacy library');
 const byId=new Map(),albums=[],names=new Set(),ids=new Set();
 let renamedAlbums=0,legacyEdits=0,reviewRecords=0,uncachedThumbs=0,duplicateRows=0,missingHashes=0,conflicts=0;
 for(const a of raw.albums){
  if(!validStr(a?.id,128)||!a.id||ids.has(a.id)||!validStr(a.name,120)||!a.name.trim())fail('Invalid legacy album');
  ids.add(a.id);let name=a.name.trim(),suffix=1;while(names.has(name.toLowerCase())){const tail=' ('+(++suffix)+')';name=a.name.trim().slice(0,120-tail.length)+tail}if(name!==a.name.trim())renamedAlbums++;
  names.add(name.toLowerCase());albums.push({id:a.id,name});
 }
 validateAlbums(albums);
 for(const m of raw.media){if(!validStr(m?.id,128)||!m.id||byId.has(m.id)||!(m.original instanceof Blob))fail('Missing or duplicate legacy original');byId.set(m.id,m)}
 if(byId.size!==raw.photos.length)fail('Missing or orphaned legacy original');
 let scanned=0,sourceBytes=0,uniqueBytes=0;const items=new Map(),seen=new Set();
 for(const r of raw.photos){
  if(!validStr(r?.id,128)||!r.id||seen.has(r.id)||!byId.has(r.id)||!validStr(r.name,4096)||!r.name||!validStr(r.type,255)||!time(r.takenAt)||!time(r.importedAt)||typeof r.favorite!=='boolean'||!['image','video'].includes(r.kind)||!(r.deletedAt==null||time(r.deletedAt)))fail('Invalid legacy media metadata');
  seen.add(r.id);const m=byId.get(r.id),original=m.original;if(r.size!==original.size)fail('Legacy original size mismatch: '+r.name);
  sourceBytes+=original.size;if(sourceBytes>MAX_BACKUP)fail('Legacy source exceeds 512 MiB migration limit');
  const id=await sha256(original);if(r.hash!=null&&r.hash!==id)fail('Legacy original checksum mismatch: '+r.name);if(r.hash==null)missingHashes++;
  const memberships=r.albumIds??[],tags=r.tags??[],people=r.people??[];
  if(!Array.isArray(memberships)||memberships.some(a=>!ids.has(a))||!Array.isArray(tags)||!Array.isArray(people)||tags.some(v=>!validStr(v,4096))||people.some(v=>!validStr(v,80))||tags.length+people.length>10000)fail('Invalid legacy memberships or tags');
  if(r.edits&&Object.entries(r.edits).some(([k,v])=>v!==({brightness:100,contrast:100,saturation:100,rotation:0})[k]))legacyEdits++;
  if(r.reviewSuggestions?.length||r.faces?.length||r.phash)reviewRecords++;
  const folder=r.folder??'';if(!validStr(folder,4096))fail('Invalid legacy folder');const path=folder?folder+'/'+r.name:r.name;if(path.length>4096)fail('Legacy source path too long');
  const kind=r.kind==='video'?'video':'photo',source={label:'Legacy browser',path};
  const photo={id,name:r.name,size:original.size,type:r.type,date:r.takenAt,dateSource:'legacy-catalog',imported:r.importedAt,sources:[source],albums:unique(memberships),primary:memberships[0]??null,tags:unique([...tags,...people.filter(v=>v.trim()).map(v=>'person:'+v)]),favorite:r.favorite,trashed:r.deletedAt!=null,kind,durationMs:kind==='video'?videoDuration(r.duration):null,width:Number.isFinite(r.width)&&r.width>0?r.width:null,height:Number.isFinite(r.height)&&r.height>0?r.height:null};
  let thumb=m.thumbnail??null;if(thumb&&(!(thumb instanceof Blob)||!['image/png','image/jpeg','image/webp'].includes(thumb.type)||thumb.size>2*1024*1024)){thumb=null;uncachedThumbs++}
  const old=items.get(id);
  if(old){duplicateRows++;const p=old.photo;if(p.kind!==photo.kind)fail('Conflicting media types for identical bytes');if(p.date!==photo.date||p.trashed!==photo.trashed||p.favorite!==photo.favorite||p.name!==photo.name)conflicts++;p.date=Math.min(p.date,photo.date);p.imported=Math.min(p.imported,photo.imported);p.favorite||=photo.favorite;p.trashed&&=photo.trashed;p.tags=unique([...p.tags,...photo.tags]);p.albums=unique([...p.albums,...photo.albums]);p.primary??=photo.primary;if(!p.sources.some(x=>x.path===source.path))p.sources.push(source);old.thumb??=thumb;
  }else{items.set(id,{photo,original,thumb});uniqueBytes+=original.size}
  progress(++scanned,raw.photos.length);
 }
 const snapshot={albums,items:[...items.values()]};
 const report={rows:scanned,originals:items.size,albums:albums.length,duplicateRows,sourceBytes,uniqueBytes,renamedAlbums,legacyEdits,reviewRecords,uncachedThumbs,missingHashes,conflicts};
 // Validate full destination manifest and all payload checksums before returning a preview.
 const archive=await encodeBackup(snapshot);return {snapshot:await decodeBackup(archive),report};
}
