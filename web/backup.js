import {validateRecognition} from './recognition-backup.js';
import {isVideo} from './media.js';
import {validatePresets} from './advanced-search.js';
import {validatePeopleGroups} from './people-groups.js';
import {validateEvents} from './timeline.js';
import {visualMetadata} from './visual-fingerprint.js';
import {optionalMetadata} from './image-metadata.js';
import {validateSmart} from './smart-collections.js';
import {validateAlbums} from './album-tree.js';
import {sha256} from './fingerprint.js';
const MAGIC='MNBWEB01', HEADER=76, MAX_MANIFEST=16*1024*1024;
export const MAX_BACKUP=512*1024*1024;
const MAX_ROWS=50000, hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const string=(v,max=4096)=>typeof v==='string'&&v.length<=max;
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const list=(v,max)=>Array.isArray(v)&&v.length<=max;
const unique=v=>new Set(v).size===v.length;
const fail=msg=>{throw Error(msg)};
export function validateManifest(m,payloadBytes){
 if(!m||![1,2].includes(m.format)||!list(m.albums,MAX_ROWS)||!list(m.entries,MAX_ROWS)||!integer(payloadBytes)||payloadBytes>MAX_BACKUP)fail('Unsupported or oversized backup');
 const ids=new Set(validateAlbums(m.albums).keys()),media=new Set();
 if(m.advancedPresets!==undefined)validatePresets(m.advancedPresets);
 if(m.peopleGroups!==undefined)validatePeopleGroups(m.peopleGroups);
 if(m.events!==undefined)validateEvents(m.events);
 if(m.smartCollections!==undefined)validateSmart(m.smartCollections);
 let bytes=0;
 for(const e of m.entries){
  const p=e?.photo;
  if(!p||!hex(p.id)||media.has(p.id)||!string(p.name,4096)||!p.name||!string(p.type,255)||!integer(p.size)||!integer(p.date)||!string(p.dateSource,256)||!integer(p.imported)||typeof p.favorite!=='boolean'||typeof p.trashed!=='boolean'||!['photo','video'].includes(p.kind))fail('Invalid or duplicate media record');
  if(!list(p.albums,MAX_ROWS)||!unique(p.albums)||p.albums.some(id=>!ids.has(id))||(p.primary!==null&&!p.albums.includes(p.primary)))fail('Invalid album membership');
  if(!list(p.tags,10000)||p.tags.some(t=>!string(t,4096))||!list(p.sources,MAX_ROWS)||!p.sources.length||p.sources.some(s=>!s||!string(s.label)||!string(s.path)))fail('Invalid media metadata');
  for(const k of ['visualFingerprint','visualStatus'])if(p[k]!==undefined&&visualMetadata(p)[k]===undefined)fail('Invalid visual metadata');
  for(const k of ['cameraMake','cameraModel','orientation','location'])if(p[k]!==undefined&&optionalMetadata(p)[k]===undefined)fail('Invalid optional image metadata');
  for(const k of ['durationMs','width','height'])if(p[k]!=null&&(!Number.isFinite(p[k])||p[k]<0))fail('Invalid media dimensions or duration');
  if(!integer(e.thumbBytes)||e.thumbBytes>2*1024*1024||(e.thumbBytes?(!hex(e.thumbSha)||!['image/png','image/jpeg','image/webp'].includes(e.thumbType)):(e.thumbSha!==null||e.thumbType!==null)))fail('Invalid thumbnail record');
  media.add(p.id);bytes+=p.size+e.thumbBytes;if(bytes>payloadBytes)fail('Truncated backup');
 }
 if(m.format===2)validateRecognition(m.recognition,m.entries.map(e=>e.photo));else if(m.recognition!==undefined)fail('Unexpected recognition data in legacy archive');
 if(bytes!==payloadBytes)fail('Unexpected trailing data');
 return {media:media.size,albums:ids.size,bytes};
}
function cleanPhoto(p){
 return {id:p.id,name:p.name,size:p.size,type:p.type||'',date:p.date,dateSource:p.dateSource,imported:p.imported??p.date,sources:p.sources.map(s=>({label:s.label,path:s.path})),albums:[...p.albums],primary:p.primary??null,tags:[...p.tags],favorite:p.favorite,trashed:p.trashed,kind:p.kind??(isVideo(p)?'video':'photo'),durationMs:p.durationMs??null,width:p.width??null,height:p.height??null,...optionalMetadata(p),...visualMetadata(p)};
}
export async function encodeBackup(snapshot,progress=()=>{}){
 const manifest={format:1,albums:snapshot.albums.map(a=>({id:a.id,name:a.name,...(a.parentId?{parentId:a.parentId}:{})})),entries:[]};
 if(snapshot.advancedPresets?.length)manifest.advancedPresets=validatePresets(snapshot.advancedPresets);
 if(snapshot.peopleGroups?.length)manifest.peopleGroups=validatePeopleGroups(snapshot.peopleGroups);
 if(snapshot.events?.length)manifest.events=validateEvents(snapshot.events);
 if(snapshot.smartCollections?.length)manifest.smartCollections=validateSmart(snapshot.smartCollections);
 if(snapshot.recognition!==undefined){manifest.format=2;manifest.recognition=validateRecognition(snapshot.recognition,snapshot.items.map(i=>cleanPhoto(i.photo)))}
 const payload=[];let bytes=0;
 for(const item of snapshot.items){
  const {photo,original,thumb}=item,p=cleanPhoto(photo);
  if(!(original instanceof Blob)||original.size!==p.size)fail('Missing or wrong-sized original: '+p.name);
  bytes+=original.size+(thumb?.size||0);if(bytes>MAX_BACKUP)fail('Backup exceeds 512 MiB; use the native app for larger libraries');
  if(await sha256(original)!==p.id)fail('Original checksum mismatch: '+p.name);
  if(thumb&&(!(thumb instanceof Blob)||thumb.size>2*1024*1024||!['image/png','image/jpeg','image/webp'].includes(thumb.type)))fail('Invalid cached thumbnail: '+p.name);
  manifest.entries.push({photo:p,thumbBytes:thumb?.size||0,thumbSha:thumb?.size?await sha256(thumb):null,thumbType:thumb?.size?thumb.type:null});
  payload.push(original);if(thumb?.size)payload.push(thumb);
  progress(manifest.entries.length,snapshot.items.length);
 }
 validateManifest(manifest,bytes);
 const meta=new Blob([JSON.stringify(manifest)],{type:'application/json'});
 if(meta.size>MAX_MANIFEST||HEADER+meta.size+bytes>MAX_BACKUP)fail('Backup exceeds archive limits');
 const header=new Uint8Array(HEADER);header.set(new TextEncoder().encode(MAGIC));new DataView(header.buffer).setUint32(8,meta.size);header.set(new TextEncoder().encode(await sha256(meta)),12);
 return new Blob([header,meta,...payload],{type:'application/octet-stream'});
}
export async function decodeBackup(file,progress=()=>{}){
 if(!(file instanceof Blob)||file.size<HEADER||file.size>MAX_BACKUP)fail('Invalid or oversized backup file');
 const raw=await file.slice(0,HEADER).arrayBuffer(),decoder=new TextDecoder('utf-8',{fatal:true});
 if(decoder.decode(raw.slice(0,8))!==MAGIC)fail('Not a Mnemosyne browser backup');
 const len=new DataView(raw).getUint32(8),digest=decoder.decode(raw.slice(12,76));
 if(!len||len>MAX_MANIFEST||HEADER+len>file.size||!hex(digest))fail('Invalid archive header');
 const meta=file.slice(HEADER,HEADER+len);
 if(await sha256(meta)!==digest)fail('Backup metadata checksum mismatch');
 const manifest=JSON.parse(decoder.decode(await meta.arrayBuffer()));
 validateManifest(manifest,file.size-HEADER-len);
 const items=[];let offset=HEADER+len;
 for(const e of manifest.entries){
  const p=cleanPhoto(e.photo),original=file.slice(offset,offset+p.size,p.type);offset+=p.size;
  if(await sha256(original)!==p.id)fail('Original checksum mismatch: '+p.name);
  let thumb=null;
  if(e.thumbBytes){thumb=file.slice(offset,offset+e.thumbBytes,e.thumbType);offset+=e.thumbBytes;if(await sha256(thumb)!==e.thumbSha)fail('Thumbnail checksum mismatch: '+p.name)}
  items.push({photo:p,original,thumb});progress(items.length,manifest.entries.length);
 }
 return {...(manifest.format===2?{recognition:validateRecognition(manifest.recognition,items.map(i=>i.photo))}:{}),...(manifest.advancedPresets?.length?{advancedPresets:validatePresets(manifest.advancedPresets)}:{}),...(manifest.peopleGroups?.length?{peopleGroups:validatePeopleGroups(manifest.peopleGroups)}:{}),...(manifest.events?.length?{events:validateEvents(manifest.events)}:{}),...(manifest.smartCollections?.length?{smartCollections:validateSmart(manifest.smartCollections)}:{}),albums:manifest.albums.map(a=>({id:a.id,name:a.name,...(a.parentId?{parentId:a.parentId}:{})})),items};
}
