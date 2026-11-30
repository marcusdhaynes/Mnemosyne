export const INDEX_PREFIX='document-signature-v1:',INDEX_VERSION=1,WORDS=64,MAX_INDEX_ROWS=150000,REBUILD_BATCH=100;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
export function signature(text){
 const bits=new Uint32Array(WORDS);
 for(let i=0;i+2<text.length;i++){
  let a=text.charCodeAt(i),b=text.charCodeAt(i+1),c=text.charCodeAt(i+2),h=Math.imul(a^0x9e37,16777619)^Math.imul(b,2246822519)^Math.imul(c,3266489917);
  const x=h&2047,y=(h^(h>>>11)^Math.imul(h,1597334677))&2047;bits[x>>>5]|=1<<(x&31);bits[y>>>5]|=1<<(y&31);
 }
 return bits;
}
export function includesSignature(bits,needed){if(!(bits instanceof Uint32Array)||bits.length!==WORDS)return true;for(let i=0;i<WORDS;i++)if(((bits[i]&needed[i])>>>0)!==needed[i])return false;return true}
export function buildSignature(id,record,normalize){
 if(!record||record.hidden||!record.text||record.version!==1)return null;
 return {id,version:INDEX_VERSION,token:record.token,kind:record.kind,bits:signature(normalize(record.text))};
}
export function prepareGroups(groups){return groups.map(group=>group.filter(t=>!t.negate&&t.text.length>=3).map(t=>signature(t.text)))}
export function possibleMatch(entry,prepared,kind='all'){
 if(!entry||entry.version!==INDEX_VERSION||!(entry.bits instanceof Uint32Array)||entry.bits.length!==WORDS)return true;
 if(kind!=='all'&&entry.kind!==kind)return false;
 return !prepared.length||prepared.some(group=>group.every(bits=>includesSignature(entry.bits,bits)));
}
export function exactGroups(groups,text){return !groups.length||groups.some(g=>g.every(t=>text.includes(t.text)!==!!t.negate))}
export function writeSignature(store,id,record,normalize){const entry=buildSignature(id,record,normalize);if(entry)store.put(entry,INDEX_PREFIX+id);else store.delete(INDEX_PREFIX+id)}
const range=prefix=>IDBKeyRange.bound(prefix,prefix+'\uffff');
export async function searchSignatures(db,rows,{groups,kind,normalize,score=null,approximate=false,prefix='document-text-v1:',cancelled=()=>false}){
 const t=db.transaction('settings'),p=done(t),s=t.objectStore('settings'),ids=new Set(),scores=new Map(),prepared=approximate?[]:prepareGroups(groups);
 try{const keys=await req(s.getAllKeys(range(prefix),MAX_INDEX_ROWS+1));if(keys.length>MAX_INDEX_ROWS){await p;return null}
 const entries=await req(s.getAll(range(INDEX_PREFIX),MAX_INDEX_ROWS+1));if(entries.length>MAX_INDEX_ROWS){await p;return null}
 const index=new Map(entries.filter(e=>e?.version===INDEX_VERSION&&typeof e.id==='string').map(e=>[e.id,e])),live=new Set(rows.filter(r=>!r.trashed&&r.kind!=='video').map(r=>r.id));let checked=0,pruned=0,legacy=0;
 for(const key of keys){if(cancelled())break;const id=String(key).slice(prefix.length);if(!live.has(id))continue;const e=index.get(id);if(!e)legacy++;if(!possibleMatch(e,prepared,kind)){pruned++;continue}const r=await req(s.get(key));checked++;
 try{if(r?.version===1&&!r.hidden&&r.text&&(kind==='all'||r.kind===kind)){const text=normalize(r.text),value=score?score(text):exactGroups(groups,text)?0:null;if(value!==null){ids.add(id);if(score)scores.set(id,value)}}}catch{/* Invalid text record is excluded, as in the original scan. */}}
 await p;return {ids,scores,checked,pruned,legacy,cancelled:cancelled()}
 }catch(e){await p.catch(()=>{});throw e}
}
export async function rebuildSignatures(db,{normalize,prefix='document-text-v1:',limit=REBUILD_BATCH,reset=false}){
 const t=db.transaction('settings','readwrite'),p=done(t),s=t.objectStore('settings'),checkpoint=INDEX_PREFIX+'checkpoint';let scanned=0,written=0,last=null,complete=false;
 try{const previous=reset?null:await req(s.get(checkpoint));if(previous?.complete){await p;return {scanned,written,complete:true}}
 const bounds=previous?.last?IDBKeyRange.bound(previous.last,prefix+'\uffff',true,false):range(prefix);
 await new Promise((ok,no)=>{const r=s.openCursor(bounds);r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){complete=true;ok();return}if(scanned>=limit){ok();return}last=String(c.key);scanned++;const id=last.slice(prefix.length);try{writeSignature(s,id,c.value,normalize);written++}catch{s.delete(INDEX_PREFIX+id)}c.continue()}});
 s.put({version:INDEX_VERSION,last,complete},checkpoint);await p;return {scanned,written,complete};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
