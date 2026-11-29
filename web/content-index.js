import {CONTENT_PREFIX,CONTENT_VERSION,VISUAL_LABELS,eligibleContent,scanContent} from './visual-content.js';
export const AUTO_KEY='visual-content-auto-v1',AUTO_BATCH=20;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
export function planContent(rows,cache,limit=AUTO_BATCH){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('Invalid batch size');
 const pending=[],counts={eligible:0,analyzed:0,unavailable:0,pending:0,ineligible:0},labels=new Map(Object.keys(VISUAL_LABELS).map(k=>[k,new Set()]));
 for(const p of rows){if(!eligibleContent(p)){counts.ineligible++;continue}counts.eligible++;const r=cache.get(p.id);
  if(!r||r.version!==CONTENT_VERSION){counts.pending++;if(pending.length<limit)pending.push(p);continue}
  if(r.status){counts.unavailable++;continue}counts.analyzed++;
  for(const l of r.labels||[])labels.get(l.id)?.add(p.id)
 }
 return {pending,counts,labels}
}
export async function contentInventory(db){
 const t=db.transaction('settings'),p=done(t),map=new Map();
 try{await new Promise((ok,no)=>{const r=t.objectStore('settings').openCursor(IDBKeyRange.bound(CONTENT_PREFIX,CONTENT_PREFIX+'\uffff'));r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){ok();return}const v=c.value,key=String(c.primaryKey??c.key),id=key.slice(CONTENT_PREFIX.length);if(v?.version===CONTENT_VERSION&&/^[a-f0-9]{64}$/.test(id)&&(!v.id||v.id===id))map.set(id,{version:v.version,status:v.status,labels:(v.labels||[]).filter(x=>Object.hasOwn(VISUAL_LABELS,x.id)).map(x=>({id:x.id}))});c.continue()}});await p;return map}catch(e){await p.catch(()=>{});throw e}
}
export async function readAuto(db){const t=db.transaction('settings'),p=done(t);try{const r=await req(t.objectStore('settings').get(AUTO_KEY));await p;return r===true}catch(e){await p.catch(()=>{});throw e}}
export async function writeAuto(db,value){const t=db.transaction('settings','readwrite'),p=done(t);t.objectStore('settings').put(value===true,AUTO_KEY);await p}
export async function runAutoBatch({db,rows,revision,cancelled=()=>false,inventory=contentInventory,scan=scanContent}){
 const cache=await inventory(db),plan=planContent(rows,cache);
 if(cancelled()||!plan.pending.length)return {...plan,attempted:0};
 const result=await scan(db,plan.pending,{revision,limit:AUTO_BATCH,cancelled});
 return {...plan,attempted:result.attempted}
}
export function wireContentIndex({db,getRows,getRevision,isBusy,browse}){
 const $=id=>document.getElementById(id),dialog=$('contentDialog'),status=$('contentIndexStatus'),toggle=$('contentAuto'),select=$('contentBrowseLabel');
 let enabled=false,running=false,timer=null,epoch=0,displayRevision=0;
 const safe=()=>enabled&&!document.hidden&&!document.querySelector('dialog[open]')&&!isBusy();
 async function show(){const display=++displayRevision,cache=await contentInventory(db),plan=planContent(getRows(),cache);if(display!==displayRevision)return plan;const c=plan.counts;status.textContent=c.analyzed+' analyzed · '+c.pending+' pending · '+c.unavailable+' unavailable · '+c.ineligible+' excluded';$('contentIndexProgress').max=Math.max(1,c.eligible);$('contentIndexProgress').value=c.analyzed+c.unavailable;return plan}
 const schedule=(delay=5000)=>{clearTimeout(timer);if(enabled)timer=setTimeout(tick,delay)};
 async function tick(){
  if(!safe()||running){schedule();return}
  if(!navigator.locks){status.textContent='Automatic indexing requires browser Web Locks; manual scan remains available.';schedule(30000);return}
  running=true;let delay=5000;const token=epoch,revision=getRevision(),rows=getRows();
  try{await navigator.locks.request('mnemosyne-visual-index-v1',{ifAvailable:true},async lock=>{if(!lock||!safe()||!await readAuto(db))return;const result=await runAutoBatch({db,rows,revision,cancelled:()=>token!==epoch||!safe()||getRevision()!==revision});if(!result.attempted)delay=60000})}
  catch(e){status.textContent='Index paused for this pass: '+e.message}
  finally{running=false;schedule(delay)}
 }
 toggle.onchange=async()=>{const wanted=toggle.checked;epoch++;try{await writeAuto(db,wanted);enabled=wanted;schedule(0);await show()}catch(e){toggle.checked=enabled;status.textContent=e.message}};
 $('contentIndexRefresh').onclick=()=>show().catch(e=>status.textContent=e.message);
 $('contentBrowse').onclick=async()=>{try{const plan=await show(),label=select.value,ids=plan.labels.get(label);if(!ids)throw Error('Choose a visual category');dialog.close();browse(label,ids)}catch(e){status.textContent=e.message}};
 for(const [id,name] of Object.entries(VISUAL_LABELS))select.add(new Option(name,id));
 dialog.addEventListener('close',()=>{displayRevision++;schedule(1000)});
 // Observe opening without replacing Round 88's manual scan handler.
 const observer=new MutationObserver(()=>{if(dialog.open){epoch++;show().catch(e=>status.textContent=e.message)}});
 observer.observe(dialog,{attributes:true,attributeFilter:['open']});
 document.addEventListener('visibilitychange',()=>{epoch++;schedule(1000)});
 readAuto(db).then(v=>{enabled=v;toggle.checked=v;schedule()}).catch(e=>status.textContent=e.message);
}
