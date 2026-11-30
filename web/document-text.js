import {writeSignature,INDEX_PREFIX,rebuildSignatures} from './document-signatures.js';
import {JOURNAL_KEY} from './catalog-journal.js';
import {mediaMatches} from './media.js';
const changes=typeof BroadcastChannel==='function'&&typeof window!=='undefined'?new BroadcastChannel('mnemosyne-document-changes-v1'):null;
export function notifyTextChange(){if(typeof window!=='undefined')window.dispatchEvent(new Event('mnemosyne-text-changed'));changes?.postMessage('changed')}
if(changes)changes.onmessage=()=>window.dispatchEvent(new Event('mnemosyne-text-changed'));
export const TEXT_PREFIX='document-text-v1:',TEXT_VERSION=1,MAX_TEXT=64000;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
export const TEXT_KINDS={all:'All transcribed images',invoice:'Invoices',receipt:'Receipts',document:'Documents',text:'Other text'};
export function cleanText(value){
 if(typeof value!=='string')throw Error('Expected text');
 if(value.length>MAX_TEXT*2)throw Error('Text exceeds input limit');
 const s=value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').replace(/\r\n?/g,'\n').trim();
 if([...s].length>MAX_TEXT)throw Error('Maximum 64,000 Unicode characters');
 return s;
}
export const searchable=value=>cleanText(value).normalize('NFC').toLowerCase().replace(/\s+/g,' ');
export function documentKind(value){
 const s=searchable(value);if(!s)return 'empty';
 if(/\b(invoice|faktur|facture|rechnung)\b/.test(s)&&/\b(total|amount|due|tax|subtotal|jumlah|betrag)\b/.test(s))return 'invoice';
 if(/\b(receipt|struk|kuitansi|nota|quittung)\b/.test(s)||s.includes('reçu')||/\b(subtotal|tax|vat|ppn)\b/.test(s)&&/\b(total|paid|cash|change|jumlah)\b/.test(s))return 'receipt';
 return s.length>=120||value.split('\n').filter(v=>v.trim()).length>=5?'document':'text';
}
export const textEligible=p=>!!p&&!p.trashed&&mediaMatches(p,'images');
export function textMatches(record,query,kind='all'){
 if(!record||record.version!==TEXT_VERSION||record.hidden||!record.text)return false;
 if(kind!=='all'&&record.kind!==kind)return false;
 return searchable(record.text).includes(searchable(query));
}
export async function readText(db,id){const t=db.transaction('settings'),p=done(t);try{const r=await req(t.objectStore('settings').get(TEXT_PREFIX+id));await p;return r?.version===TEXT_VERSION?r:{token:null,text:'',hidden:false,kind:'empty'}}catch(e){await p.catch(()=>{});throw e}}
export async function saveText(db,{id,revision,expected,text,hidden=false,remove=false}){
 if(!/^[a-f0-9]{64}$/.test(id)||typeof hidden!=='boolean')throw Error('Invalid text record');
 const value=cleanText(text),t=db.transaction(['photos','settings'],'readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),[photo,journal,old]=await Promise.all([req(t.objectStore('photos').get(id)),req(s.get(JOURNAL_KEY)),req(s.get(TEXT_PREFIX+id))]);
 if(!revision||journal?.head!==revision||!textEligible(photo)||(old?.token??null)!==expected)throw Error('Library or transcription changed; reopen image');
 if(remove){s.put(crypto.randomUUID(),'document-text-reset-v1');s.delete(TEXT_PREFIX+id);s.delete(INDEX_PREFIX+id);await p;notifyTextChange();return {token:null,text:'',hidden:false,kind:'empty'}}
 const next={version:TEXT_VERSION,token:crypto.randomUUID(),text:value,hidden,kind:documentKind(value),source:'manual',updated:Date.now()};s.put(next,TEXT_PREFIX+id);writeSignature(s,id,next,searchable);await p;notifyTextChange();return next;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function findText(db,rows,{query='',kind='all',predicate=null,score=null,cancelled=()=>false}={}){
 if(typeof query!=='string'||query.length>500||!Object.hasOwn(TEXT_KINDS,kind))throw Error('Invalid document search');
 const ids=new Set(),scores=new Map(),live=new Set(rows.filter(textEligible).map(p=>p.id)),counts={invoice:0,receipt:0,document:0,text:0},t=db.transaction('settings'),p=done(t);
 let hidden=0,invalid=0;
 try{await new Promise((ok,no)=>{const r=t.objectStore('settings').openCursor(IDBKeyRange.bound(TEXT_PREFIX,TEXT_PREFIX+'\uffff'));r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c||cancelled()){ok();return}const id=String(c.key).slice(TEXT_PREFIX.length),v=c.value;
 if(live.has(id)&&v?.version===TEXT_VERSION){try{if(v.hidden)hidden++;else if(v.text&&Object.hasOwn(counts,v.kind)){counts[v.kind]++;if(textMatches(v,query,kind)){const text=searchable(v.text),value=score?score(text):(!predicate||predicate(text))?0:null;if(value!==null){ids.add(id);if(score)scores.set(id,value)}}}}catch{invalid++}}
 c.continue()}});await p;return {ids,scores,counts,hidden,invalid,cancelled:cancelled()}}catch(e){await p.catch(()=>{});throw e}
}
export async function eraseText(db){const t=db.transaction('settings','readwrite'),p=done(t);let count=0;t.objectStore('settings').delete(IDBKeyRange.bound(INDEX_PREFIX,INDEX_PREFIX+'\uffff'));t.objectStore('settings').put(crypto.randomUUID(),'document-text-reset-v1');try{await new Promise((ok,no)=>{const r=t.objectStore('settings').openCursor(IDBKeyRange.bound(TEXT_PREFIX,TEXT_PREFIX+'\uffff'));r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){ok();return}t.objectStore('settings').delete(INDEX_PREFIX+String(c.key).slice(TEXT_PREFIX.length));c.delete();count++;c.continue()}});await p;notifyTextChange();return count}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}}
export function wireDocumentText({db,getAnchor,getRows,getRevision,closeDetail,openPhoto,browse}){
 const $=id=>document.getElementById(id),editor=$('textEditor'),browser=$('textBrowser'),status=$('textEditorStatus'),searchStatus=$('textSearchStatus');let anchor=null,record=null,revision=null,busy=false,epoch=0;
 const controls=v=>{busy=v;for(const id of ['textSave','textRemove','textBack','textValue','textHidden'])$(id).disabled=v};
 function showRecord(){ $('textValue').value=record.text;$('textHidden').checked=record.hidden;status.textContent='Saved category: '+record.kind+' · '+(record.source?.startsWith('ocr-')?'local OCR ('+record.source.slice(4,-3)+')':'manual transcription');}
 $('findText').onclick=async()=>{if(busy)return;anchor=getAnchor();if(!textEligible(anchor))return;record=null;revision=getRevision();closeDetail();editor.showModal();controls(true);$('textValue').value='';status.textContent='Loading local transcription…';try{record=await readText(db,anchor.id);showRecord()}catch(e){status.textContent=e.message}finally{controls(false)}};
 async function save(remove){if(busy||!record)return;if(remove&&!confirm('Delete this local transcription?'))return;controls(true);try{record=await saveText(db,{id:anchor.id,revision,expected:record.token,text:remove?'':$('textValue').value,hidden:!remove&&$('textHidden').checked,remove});showRecord();status.textContent=remove?'Transcription removed.':'Transcription saved · '+record.kind}catch(e){status.textContent=e.message}finally{controls(false)}}
 $('textSave').onclick=()=>save(false);$('textRemove').onclick=()=>save(true);
 function back(){if(busy)return;const id=anchor?.id;editor.close();$('textValue').value='';record=null;if(id)openPhoto(id)}
 $('textBack').onclick=back;editor.addEventListener('cancel',e=>{e.preventDefault();back()});
 for(const [key,value] of Object.entries(TEXT_KINDS))$('textKind').add(new Option(value,key));
 async function search(open=false){const token=++epoch,rev=getRevision();$('textSearch').disabled=true;try{const r=await findText(db,getRows(),{query:$('textQuery').value,kind:$('textKind').value,cancelled:()=>token!==epoch||rev!==getRevision()});if(token!==epoch||r.cancelled)return;searchStatus.textContent=r.ids.size+' matching images · '+r.hidden+' hidden · '+Object.entries(r.counts).map(([k,v])=>v+' '+k).join(' · ');if(open){browser.close();browse(r.ids)}}catch(e){searchStatus.textContent=e.message}finally{if(token===epoch)$('textSearch').disabled=false}}
 $('settingsText').onclick=()=>{$('settingsOverview').close();browser.showModal();search()};
 $('textSearch').onclick=()=>search(true);$('textPreview').onclick=()=>search();
 $('textErase').onclick=async()=>{if(!confirm('Erase all local transcriptions and hidden text records? Originals and personal tags remain.'))return;epoch++;try{const n=await eraseText(db);$('textQuery').value='';await search();searchStatus.textContent=n+' local transcriptions removed.'; }catch(e){searchStatus.textContent=e.message}};
 $('textRebuildIndex').onclick=async()=>{const b=$('textRebuildIndex');b.disabled=true;try{const r=await rebuildSignatures(db,{normalize:searchable,reset:b.dataset.complete==='true'});b.dataset.complete=String(r.complete);$('textIndexStatus').textContent=r.complete?'Index pass complete.':'Indexed '+r.scanned+' records; continue to resume.';b.textContent=r.complete?'Rebuild text index':'Continue index maintenance'}catch(e){$('textIndexStatus').textContent=e.message}finally{b.disabled=false}};
 browser.addEventListener('close',()=>{epoch++;$('textSearch').disabled=false;$('textQuery').value=''});
}
