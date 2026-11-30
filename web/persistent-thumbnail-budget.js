// Persistent thumbnail payload budget, opt-in; no schema upgrade or original writes.
export const BUDGET_KEY='thumbnail-budget-v1',ACCESS_PREFIX='thumbnail-access-v1:',MIB=1048576;
export const CACHE_REVISION_KEY='thumbnail-revision-v1';
export const BUDGET_CHOICES=[0,32,64,128,256,512,1024];
const MAX_ROWS=250000;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Cache transaction aborted'));t.onerror=()=>no(t.error)});
const scan=(store,range,visit)=>new Promise((ok,no)=>{const r=store.openCursor(range);r.onerror=()=>no(r.error);r.onsuccess=()=>{try{const c=r.result;if(!c){ok();return}visit(c);c.continue()}catch(e){no(e)}}});
const range=()=>IDBKeyRange.bound(ACCESS_PREFIX,ACCESS_PREFIX+'\uffff');
export function validateBudget(mib){if(!BUDGET_CHOICES.includes(mib))throw Error('Unsupported thumbnail storage budget');return mib}
export function evictionPlan(rows,budget){
 if(!Number.isSafeInteger(budget)||budget<0||rows.length>MAX_ROWS)throw Error('Invalid cache budget or inventory limit');
 const size=r=>Number.isSafeInteger(r.bytes)&&r.bytes>=0?r.bytes:0;
 let total=rows.reduce((n,r)=>n+size(r),0);const before=total,remove=[];
 if(budget===0)return {before,after:total,remove};
 const sorted=[...rows].sort((a,b)=>(a.access||0)-(b.access||0)||String(a.id).localeCompare(String(b.id)));
 for(const row of sorted){if(total<=budget)break;remove.push(row.id);total-=size(row)}
 return {before,after:total,remove};
}
export const validRevision=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)?v:null;
export function nextCacheRevision(settings){const bytes=crypto.getRandomValues(new Uint8Array(16)),revision=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');settings.put(revision,CACHE_REVISION_KEY);return revision}
export async function readCacheState(db){const t=db.transaction('settings'),p=done(t);try{const s=t.objectStore('settings'),[v,revision]=await Promise.all([req(s.get(BUDGET_KEY)),req(s.get(CACHE_REVISION_KEY))]);await p;return {mib:BUDGET_CHOICES.includes(v)?v:0,revision:validRevision(revision)}}catch(e){await p.catch(()=>{});throw e}}
export async function readBudget(db){return (await readCacheState(db)).mib}
export async function touchThumbnail(db,id,now=Date.now()){
 const t=db.transaction(['thumbs','settings'],'readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),[budget,exists,old]=await Promise.all([req(s.get(BUDGET_KEY)),req(t.objectStore('thumbs').getKey(id)),req(s.get(ACCESS_PREFIX+id))]);if(BUDGET_CHOICES.includes(budget)&&budget>0&&exists!==undefined&&(!Number.isFinite(old)||now-old>=60000))s.put(now,ACCESS_PREFIX+id);await p}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function enforceBudget(db,{mib}={}){
 if(mib!==undefined)validateBudget(mib);
 const t=db.transaction(['thumbs','settings'],'readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),store=t.objectStore('thumbs'),[current,prior]=await Promise.all([req(s.get(BUDGET_KEY)),req(s.get(CACHE_REVISION_KEY))]),previous=BUDGET_CHOICES.includes(current)?current:0,budget=mib??previous;
 let revision=validRevision(prior);
 if(mib!==undefined)s.put(budget,BUDGET_KEY);
 if(!budget){if(budget!==previous)revision=nextCacheRevision(s);await p;return {mib:budget,revision,removed:0,freed:0,before:null,after:null}}
 const access=new Map(),rows=[];
 await scan(s,range(),c=>{if(access.size>=MAX_ROWS)throw Error('Thumbnail access inventory exceeds maintenance limit');access.set(String(c.key).slice(ACCESS_PREFIX.length),Number.isFinite(c.value)?c.value:0)});
 await scan(store,undefined,c=>{if(rows.length>=MAX_ROWS)throw Error('Thumbnail inventory exceeds maintenance limit');const id=c.key;rows.push({id,bytes:c.value instanceof Blob?c.value.size:0,access:access.get(id)||0});access.delete(id)});
 const plan=evictionPlan(rows,budget*MIB);for(const id of plan.remove){store.delete(id);s.delete(ACCESS_PREFIX+id)}for(const id of access.keys())s.delete(ACCESS_PREFIX+id);
 if(budget!==previous||plan.remove.length)revision=nextCacheRevision(s);
 await p;return {mib:budget,revision,removed:plan.remove.length,freed:plan.before-plan.after,before:plan.before,after:plan.after};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
