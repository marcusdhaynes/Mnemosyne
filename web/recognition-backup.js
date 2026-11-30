import {cleanText,documentKind,searchable} from './document-text.js';
import {validateRegions} from './face-regions.js';
import {subjectCategory} from './subject-vision.js';
import {writeSignature} from './document-signatures.js';
export const RECOGNITION_PREFIXES={text:'document-text-v1:',faces:'face-regions-v1:',subjects:'subject-vision-v1:'};
const MAX_RECORDS=50000,MAX_JSON_BYTES=8*1024*1024;
const hex=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const validTime=v=>Number.isSafeInteger(v)&&v>=0;
const fail=()=>{throw Error('Invalid or oversized recognition backup record')};
export function cleanRecognition(kind,record){
 if(!record||record.version!==1)fail();
 if(kind==='text'){
  const text=cleanText(record.text);
  if(text!==record.text||typeof record.hidden!=='boolean'||record.kind!==documentKind(text)||!['manual','ocr-eng-v1','ocr-ara-v1','ocr-ind-v1','ocr-eng+ara-v1','ocr-eng+ind-v1'].includes(record.source)||!validTime(record.updated))fail();
  return {version:1,text,hidden:record.hidden,kind:record.kind,source:record.source,updated:record.updated};
 }
 if(kind==='faces'){
  const regions=validateRegions(record.regions);
  if(record.status!==undefined&&record.status!=='complete')fail();
  return {version:1,regions,...(record.status===undefined?{}:{status:record.status})};
 }
 if(kind==='subjects'){
  if(!Array.isArray(record.labels)||record.labels.length>5||!validTime(record.at))fail();
  const seen=new Set(),labels=record.labels.map(x=>{
   if(!x||!Number.isInteger(x.index)||x.index<0||x.index>999||seen.has(x.index)||typeof x.label!=='string'||!x.label||x.label.length>200||!Number.isFinite(x.confidence)||x.confidence<.20||x.confidence>1||!x.category||subjectCategory(x.index,x.label)!==x.category)fail();
   seen.add(x.index);return {index:x.index,label:x.label,confidence:x.confidence,category:x.category};
  });return {version:1,labels,at:record.at};
 }
 fail();
}
export function validateRecognition(rows,photos){
 if(!Array.isArray(rows)||rows.length>MAX_RECORDS)fail();
 const media=new Map(photos.map(p=>[p.id,p])),seen=new Set();let bytes=0;
 return rows.map(r=>{
  if(!r||!Object.hasOwn(RECOGNITION_PREFIXES,r.kind)||!hex(r.id)||!media.has(r.id)||media.get(r.id).kind==='video')fail();
  const key=r.kind+':'+r.id;if(seen.has(key))fail();seen.add(key);
  const entry={id:r.id,kind:r.kind,record:cleanRecognition(r.kind,r.record)};
  bytes+=new TextEncoder().encode(JSON.stringify(entry)).byteLength;if(bytes>MAX_JSON_BYTES)fail();
  return entry;
 });
}
export async function collectRecognition(store,photos){
 const rows=[];let bytes=0;const media=new Map(photos.map(p=>[p.id,p]));
 for(const [kind,prefix] of Object.entries(RECOGNITION_PREFIXES)){
  await new Promise((resolve,reject)=>{const r=store.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'));r.onerror=()=>reject(r.error);r.onsuccess=()=>{const c=r.result;if(!c){resolve();return}try{if(rows.length>=MAX_RECORDS)fail();const id=String(c.key).slice(prefix.length);if(!hex(id)||!media.has(id)||media.get(id).kind==='video')fail();const row={id,kind,record:cleanRecognition(kind,c.value)};bytes+=new TextEncoder().encode(JSON.stringify(row)).byteLength;if(bytes>MAX_JSON_BYTES)fail();rows.push(row);c.continue()}catch(e){reject(e)}}});
 }
 return validateRecognition(rows,photos);
}
export async function recognitionExists(store){
 for(const prefix of Object.values(RECOGNITION_PREFIXES)){const count=await new Promise((resolve,reject)=>{const r=store.count(IDBKeyRange.bound(prefix,prefix+'\uffff'));r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});if(count)return true}return false;
}
export function restoreRecognition(store,rows,photos){
 for(const {id,kind,record} of validateRecognition(rows,photos)){
  const value=kind==='subjects'?record:{...record,token:crypto.randomUUID()};
  store.add(value,RECOGNITION_PREFIXES[kind]+id);
  if(kind==='text')writeSignature(store,id,value,searchable);
 }
}
