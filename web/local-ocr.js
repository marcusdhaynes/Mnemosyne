import {writeSignature} from './document-signatures.js';
import {eligibleContent} from './visual-content.js';
import {verifyOriginal,integrityItem} from './library-integrity.js';
import {JOURNAL_KEY} from './catalog-journal.js';
import {TEXT_PREFIX,TEXT_VERSION,cleanText,documentKind,notifyTextChange,searchable} from './document-text.js';
export const OCR_RESET='document-text-reset-v1',OCR_BATCH=10,OCR_EDGE=2000;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
export const OCR_LANGUAGES={'eng':'English','ara':'Arabic','ind':'Indonesian','eng+ara':'English + Arabic','eng+ind':'English + Indonesian'};
export function validateLanguage(language='eng'){if(!Object.hasOwn(OCR_LANGUAGES,language))throw Error('Unsupported OCR language');return language}
let loader;
export async function createLocalOcr(language='eng'){
 validateLanguage(language);
 const base=new URL('./vendor/ocr-v1/',import.meta.url);
 if(!loader)loader=new Promise((ok,no)=>{const s=document.createElement('script');s.src=new URL('tesseract.min.js',base);s.onload=()=>ok();s.onerror=()=>{s.remove();no(Error('Local OCR assets unavailable; check installed build and connection'))};document.head.append(s)}).catch(e=>{loader=null;throw e});
 await loader;
 if(typeof globalThis.Tesseract?.createWorker!=='function')throw Error('Local OCR engine unavailable');
 const worker=await globalThis.Tesseract.createWorker(language.split('+'),1,{workerPath:new URL('worker.min.js',base).href,corePath:new URL('core/',base).href,langPath:new URL('lang/',base).href,workerBlobURL:false,cacheMethod:'none',gzip:true});
 return {recognize:async blob=>cleanText((await worker.recognize(blob)).data.text),close:()=>worker.terminate()};
}
export function planOcr(rows,records){
 const pending=[],counts={pending:0,completed:0,excluded:0};
 for(const p of rows){if(!eligibleContent(p)){counts.excluded++;continue}if(records.has(p.id)){counts.completed++;continue}counts.pending++;if(pending.length<OCR_BATCH)pending.push(p)}
 return {pending,counts};
}
export async function ocrInventory(db){
 const t=db.transaction('settings'),p=done(t),s=t.objectStore('settings'),ids=new Set();
 try{const reset=await req(s.get(OCR_RESET));await new Promise((ok,no)=>{const r=s.openKeyCursor(IDBKeyRange.bound(TEXT_PREFIX,TEXT_PREFIX+'\uffff'));r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){ok();return}ids.add(String(c.key).slice(TEXT_PREFIX.length));c.continue()}});await p;return {ids,reset:reset??null}}catch(e){await p.catch(()=>{});throw e}
}
export async function commitOcr(db,{id,revision,reset,text,language='eng'}){
 validateLanguage(language);const value=cleanText(text),t=db.transaction(['photos','settings'],'readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),[photo,journal,old,currentReset]=await Promise.all([req(t.objectStore('photos').get(id)),req(s.get(JOURNAL_KEY)),req(s.get(TEXT_PREFIX+id)),req(s.get(OCR_RESET))]);
 if(!revision||journal?.head!==revision||!eligibleContent(photo)||(currentReset??null)!==reset)throw Error('Library or text deletion changed; refresh');
 if(old!==undefined){await p;return false}
 const record={version:TEXT_VERSION,token:crypto.randomUUID(),text:value,hidden:false,kind:documentKind(value),source:'ocr-'+language+'-v1',updated:Date.now()};s.add(record,TEXT_PREFIX+id);writeSignature(s,id,record,searchable);await p;notifyTextChange();return true
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function recognizePhoto(db,photo,engine){
 const item=await integrityItem(db,photo.id);if(await verifyOriginal(photo.id,item.photo,item.original)!=='verified')throw Error('Original unavailable or unverified: '+photo.name);
 let bitmap;try{const scale=Math.min(1,OCR_EDGE/Math.max(photo.width,photo.height));bitmap=await createImageBitmap(item.original,{resizeWidth:Math.max(1,Math.round(photo.width*scale)),resizeHeight:Math.max(1,Math.round(photo.height*scale)),imageOrientation:'from-image'});const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0);const png=await new Promise((ok,no)=>canvas.toBlob(b=>b?ok(b):no(Error('OCR image conversion failed')),'image/png'));return await engine.recognize(png)}finally{bitmap?.close()}
}
export async function runOcr({db,rows,revision,cancelled=()=>false,progress=()=>{},inventory=ocrInventory,create=createLocalOcr,recognize=recognizePhoto,commit=commitOcr,language='eng'}){
 validateLanguage(language);
 const {ids,reset}=await inventory(db),plan=planOcr(rows,ids);let saved=0,attempted=0,engine;
 if(!plan.pending.length||cancelled())return {saved,attempted,paused:cancelled()};
 try{engine=await create(language);for(const photo of plan.pending){if(cancelled())break;const text=await recognize(db,photo,engine);if(cancelled())break;attempted++;if(await commit(db,{id:photo.id,revision,reset,text,...(language==='eng'?{}:{language})}))saved++;progress({attempted,saved,total:plan.pending.length});await new Promise(r=>setTimeout(r,0))}return {saved,attempted,paused:cancelled()}}
 finally{await engine?.close()}
}
export function wireOcr({db,getRows,getRevision}){
 const $=id=>document.getElementById(id),dialog=$('textBrowser'),status=$('ocrStatus');let running=false,stop=false;
 async function counts(){const {ids}=await ocrInventory(db),c=planOcr(getRows(),ids).counts;status.textContent=c.completed+' recorded · '+c.pending+' pending · '+c.excluded+' excluded'}
 const refresh=()=>counts().catch(e=>status.textContent=e.message);
 const observer=new MutationObserver(()=>{if(dialog.open&&!running)refresh()});observer.observe(dialog,{attributes:true,attributeFilter:['open']});
 $('ocrPause').onclick=()=>{stop=true;$('ocrPause').disabled=true;status.textContent='Pausing after current recognition…'};
 $('ocrScan').onclick=async()=>{if(running)return;const language=validateLanguage($('ocrLanguage').value);if(!confirm('Recognize text locally in up to 10 eligible images using '+OCR_LANGUAGES[language]+' OCR? Existing transcriptions will not be overwritten.'))return;running=true;stop=false;const controls=['ocrLanguage','ocrScan','textSearch','textPreview','textErase'];for(const id of controls)$(id).disabled=true;$('ocrPause').disabled=false;status.textContent='Loading local OCR engine…';
 try{const revision=getRevision(),work=()=>runOcr({db,rows:getRows(),revision,language,cancelled:()=>stop||document.hidden||!dialog.open||revision!==getRevision(),progress:x=>status.textContent=x.attempted+' / '+x.total+' recognized'});const r=navigator.locks?await navigator.locks.request('mnemosyne-ocr-v1',{ifAvailable:true},lock=>lock?work():null):await work();await counts();status.textContent+=' · '+(r?(r.paused?'Paused':'Batch finished')+' ('+r.saved+' new)':'Another OCR batch is active');if(dialog.open)$('textPreview').click()}
 catch(e){status.textContent='OCR deferred: '+e.message}finally{running=false;for(const id of controls)$(id).disabled=false;$('ocrPause').disabled=true}
 };
 dialog.addEventListener('close',()=>{stop=true});
 dialog.addEventListener('cancel',()=>{stop=true});
}
