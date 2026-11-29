import {verifyOriginal,integrityItem} from './library-integrity.js';
import {JOURNAL_KEY,appendChange} from './catalog-journal.js';
import {personKey} from './people-groups.js';
import {eligibleContent} from './visual-content.js';
export const FACE_PREFIX='face-regions-v1:',FACE_VERSION=1,MAX_FACES=32;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
const clamp=x=>Math.max(0,Math.min(1,x));
export function normalizeBox(box,w=1,h=1){
 if(!box||![box.x,box.y,box.width,box.height,w,h].every(Number.isFinite)||w<=0||h<=0||box.width<=0||box.height<=0)return null;
 const x=clamp(box.x/w),y=clamp(box.y/h),right=clamp((box.x+box.width)/w),bottom=clamp((box.y+box.height)/h);
 return right-x>=.01&&bottom-y>=.01?{x,y,width:right-x,height:bottom-y}:null
}
export function validateRegions(rows){
 if(!Array.isArray(rows)||rows.length>MAX_FACES)throw Error('Maximum 32 face regions per image');
 const seen=new Set();return rows.map(r=>{const box=normalizeBox(r?.box);if(!box||typeof r.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(r.id)||seen.has(r.id)||!['manual','detector'].includes(r.source))throw Error('Invalid face region');seen.add(r.id);
 const name=String(r.name??'').trim().normalize('NFC');if(name.length>80||/[\u0000-\u001f,]/.test(name))throw Error('Use a name up to 80 characters without commas');return {id:r.id,box,source:r.source,name};
 })
}
export async function detectRegions(bitmap,Detector=globalThis.FaceDetector){
 if(typeof Detector!=='function')return {status:'unsupported',regions:[]};
 try{const detector=new Detector({maxDetectedFaces:MAX_FACES,fastMode:false}),found=await detector.detect(bitmap);return {status:'complete',regions:found.slice(0,MAX_FACES).flatMap(f=>{const box=normalizeBox(f.boundingBox,bitmap.width,bitmap.height);return box?[{id:crypto.randomUUID(),box,source:'detector',name:''}]:[]})}}
 catch{return {status:'unavailable',regions:[]}}
}
export async function readFaces(db,id){const t=db.transaction('settings'),p=done(t);try{const r=await req(t.objectStore('settings').get(FACE_PREFIX+id));await p;return r?.version===FACE_VERSION?{token:r.token,regions:validateRegions(r.regions)}:{token:null,regions:[]}}catch(e){await p.catch(()=>{});throw e}}
export async function saveFaces(db,{id,revision,expected,regions,applyNames=false}){
 const clean=validateRegions(regions),t=db.transaction(['photos','settings'],'readwrite'),p=done(t);
 try{const s=t.objectStore('settings'),photos=t.objectStore('photos'),[photo,journal,old]=await Promise.all([req(photos.get(id)),req(s.get(JOURNAL_KEY)),req(s.get(FACE_PREFIX+id))]);if(!revision||journal?.head!==revision||!eligibleContent(photo)||(old?.token??null)!==expected)throw Error('Library or annotations changed; reopen photo');
 const record={version:FACE_VERSION,token:crypto.randomUUID(),regions:clean};s.put(record,FACE_PREFIX+id);
 if(applyNames){const known=new Set(photo.tags.filter(t=>/^person:/i.test(t)).map(t=>personKey(t.slice(7)))),tags=[...photo.tags];for(const r of clean){const key=personKey(r.name);if(key&&!known.has(key)){known.add(key);tags.push('person:'+r.name)}}if(tags.length!==photo.tags.length){photos.put({...photo,tags});s.put(appendChange(journal,crypto.randomUUID(),[id]),JOURNAL_KEY)}}
 await p;return record;
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function clearFaceRegions(db){
 const t=db.transaction('settings','readwrite'),p=done(t);let count=0;t.objectStore('settings').put(crypto.randomUUID(),'face-regions-reset-v1');
 try{await new Promise((ok,no)=>{const r=t.objectStore('settings').openCursor(IDBKeyRange.bound(FACE_PREFIX,FACE_PREFIX+'\uffff'));r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){ok();return}c.delete();count++;c.continue()}});await p;return count}catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export async function faceInventory(db,rows){
 const live=new Map(rows.filter(p=>!p.trashed).map(p=>[p.id,p])),t=db.transaction('settings'),p=done(t),result={photos:0,regions:0,unassigned:0,ids:new Set()};
 try{await new Promise((ok,no)=>{const r=t.objectStore('settings').openCursor(IDBKeyRange.bound(FACE_PREFIX,FACE_PREFIX+'\uffff'));r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){ok();return}const id=String(c.primaryKey??c.key).slice(FACE_PREFIX.length);if(live.has(id)&&c.value?.version===FACE_VERSION){try{const regions=validateRegions(c.value.regions);if(regions.length){result.photos++;result.regions+=regions.length;const count=regions.filter(x=>!x.name).length;result.unassigned+=count;if(count)result.ids.add(id)}}catch{}}c.continue()}});await p;return result}catch(e){await p.catch(()=>{});throw e}
}
export function wireFaces({db,getAnchor,getRows,getRevision,closeDetail,openPhoto,refresh,browse}){
 const $=id=>document.getElementById(id),dialog=$('facesDialog'),canvas=$('faceCanvas'),status=$('faceStatus'),list=$('faceRegions');let anchor=null,record=null,regions=[],bitmap=null,revision=null,busy=false,start=null,drawMode=false,selected=null;
 const setBusy=v=>{busy=v;for(const id of ['faceDetect','faceAdd','faceSave','faceBack','faceClearPhoto','faceCancel'])$(id).disabled=v};
 function paint(){if(!bitmap)return;const c=canvas.getContext('2d');c.drawImage(bitmap,0,0,canvas.width,canvas.height);for(const r of regions){c.strokeStyle=r.id===selected?'#22c55e':'#a78bfa';c.lineWidth=3;c.strokeRect(r.box.x*canvas.width,r.box.y*canvas.height,r.box.width*canvas.width,r.box.height*canvas.height)}}
 function draw(){paint();list.replaceChildren();for(const [i,r] of regions.entries()){const row=document.createElement('div'),label=document.createElement('label'),input=document.createElement('input'),remove=document.createElement('button');row.className='face-row';label.textContent='Region '+(i+1)+' · '+r.source;input.value=r.name;input.maxLength=80;input.placeholder='Unassigned — enter name manually';input.onfocus=()=>{selected=r.id;paint()};input.oninput=()=>{r.name=input.value};label.append(input);remove.textContent='Remove';remove.onclick=()=>{if(busy)return;regions=regions.filter(x=>x.id!==r.id);draw()};row.append(label,remove);list.append(row)}}
 function release(){bitmap?.close();bitmap=null;canvas.width=canvas.height=1;regions=[];start=null;drawMode=false}
 async function open(){anchor=getAnchor();if(!eligibleContent(anchor))return;$('faceApplyNames').checked=false;record=null;selected=null;list.replaceChildren();closeDetail();dialog.showModal();setBusy(true);revision=getRevision();status.textContent='Verifying original…';try{const {photo,original}=await integrityItem(db,anchor.id);if(await verifyOriginal(anchor.id,photo,original)!=='verified')throw Error('Original could not be verified');
 const scale=Math.min(1,768/Math.max(photo.width,photo.height));bitmap=await createImageBitmap(original,{resizeWidth:Math.max(1,Math.round(photo.width*scale)),resizeHeight:Math.max(1,Math.round(photo.height*scale)),resizeQuality:'high',imageOrientation:'from-image'});canvas.width=bitmap.width;canvas.height=bitmap.height;record=await readFaces(db,anchor.id);regions=record.regions.map(r=>({...r,box:{...r.box}}));draw();status.textContent='Mark regions manually, or try local detection where supported.'}catch(e){status.textContent=e.message}finally{setBusy(false)}}
 $('findFaces').onclick=open;
 $('faceDetect').onclick=async()=>{if(busy||!bitmap)return;setBusy(true);try{const result=await detectRegions(bitmap);if(result.status!=='complete'){status.textContent='Automatic detector unavailable; use manual region selection.';return}const overlap=(a,b)=>{const w=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)),h=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)),i=w*h;return i/(a.width*a.height+b.width*b.height-i)};const newRegions=result.regions.filter(r=>!regions.some(x=>overlap(r.box,x.box)>.5)).slice(0,MAX_FACES-regions.length);regions.push(...newRegions);draw();status.textContent=newRegions.length+' suggested regions; review before saving.'}finally{setBusy(false)}};
 $('faceAdd').onclick=()=>{if(!bitmap||busy)return;drawMode=true;status.textContent='Drag a rectangle on the image to mark a face.'};
 const pos=e=>{const r=canvas.getBoundingClientRect();return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)}};
 canvas.onpointerdown=e=>{if(!drawMode||busy)return;start=pos(e);canvas.setPointerCapture(e.pointerId)};
 canvas.onpointerup=e=>{if(!start||!drawMode)return;const end=pos(e),box=normalizeBox({x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)});start=null;drawMode=false;if(box&&regions.length<MAX_FACES){regions.push({id:crypto.randomUUID(),box,source:'manual',name:''});draw();status.textContent='Region added; enter a name or leave unassigned.'}else status.textContent='Region too small or region limit reached.'};
 canvas.onpointercancel=()=>{start=null;drawMode=false};
 $('faceClearPhoto').onclick=()=>{if(!busy&&confirm('Remove all draft regions from this image? Existing People tags are not removed.')){regions=[];draw()}};
 $('faceSave').onclick=async()=>{if(busy||!record||!bitmap)return;setBusy(true);try{record=await saveFaces(db,{id:anchor.id,revision,expected:record.token,regions,applyNames:$('faceApplyNames').checked});await refresh();revision=getRevision();status.textContent='Face regions saved locally.'}catch(e){status.textContent=e.message}finally{setBusy(false)}};
 function back(){if(busy)return;const id=anchor?.id;dialog.close();release();if(id)openPhoto(id)}
 $('faceBack').onclick=$('faceCancel').onclick=back;dialog.addEventListener('cancel',e=>{e.preventDefault();back()});
 $('faceBrowseUnknown').onclick=async()=>{try{const r=await faceInventory(db,getRows());$('faceOverviewStatus').textContent=r.unassigned+' unassigned regions in '+r.ids.size+' images';$('peopleOverview').close();browse(r.ids)}catch(e){$('faceOverviewStatus').textContent=e.message}};
 $('faceEraseAll').onclick=async()=>{if(!confirm('Delete all locally stored face rectangles and assigned region names? Existing People tags remain and can be edited separately.'))return;try{const n=await clearFaceRegions(db);$('faceOverviewStatus').textContent=n+' face annotation records removed.'}catch(e){$('faceOverviewStatus').textContent=e.message}};
}
