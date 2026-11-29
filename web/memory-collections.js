import {personKeys} from './people-groups.js';
import {dayKey,DAY} from './timeline.js';
import {albumMutation} from './album-tree.js';
import {JOURNAL_KEY,appendChange} from './catalog-journal.js';
export const MAX_MEMORIES=60,MAX_MEMBERS=1000;
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const done=t=>new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error||Error('Transaction aborted'));t.onerror=()=>no(t.error||Error('Transaction failed'))});
const validGPS=l=>l&&Number.isFinite(l.latitude)&&Number.isFinite(l.longitude)&&Math.abs(l.latitude)<=90&&Math.abs(l.longitude)<=180;
export function placeCell(l){if(!validGPS(l))return null;return Math.min(1799,Math.floor((l.latitude+90)*10))+':'+Math.min(3599,Math.floor((l.longitude+180)*10))}
export function peoplePairs(p){const names=[...personKeys(p)].sort().slice(0,12),pairs=[];for(let i=0;i<names.length;i++)for(let j=i+1;j<names.length;j++)pairs.push([names[i],names[j]]);return pairs}
export async function suggestMemories(rows,{now=Date.now(),cancelled=()=>false,progress=()=>{},yieldTask=()=>new Promise(r=>setTimeout(r,0))}={}){
 const today=dayKey(now);if(!today)throw Error('Invalid reference date');
 const groups=new Map(),days=new Map();let checked=0,limited=false,storedIds=0;
 const remember=(g,id)=>{if(g.ids.length>=MAX_MEMBERS)return;if(storedIds>=500000){limited=true;return}g.ids.push(id);storedIds++};
 function add(key,kind,title,p,day){
  let g=groups.get(key);if(!g){if(groups.size>=20000){limited=true;return}g={key,kind,title,count:0,ids:[],days:new Set()};groups.set(key,g)}
  g.count++;remember(g,p.id);if(day&&g.days.size<2)g.days.add(day);
 }
 for(const p of rows){
  if(cancelled())return {collections:[],checked,cancelled:true,limited};
  checked++;
  if(!p.trashed){const day=dayKey(p.date),cell=placeCell(p.location);
   if(day){if(!days.has(day)){if(days.size<20000)days.set(day,{count:0,ids:[]});else limited=true}
    const d=days.get(day);if(d){d.count++;remember(d,p.id)}
    if(day.slice(5)===today.slice(5)&&day.slice(0,4)<today.slice(0,4))add('anniversary:'+day,'anniversary','On this day · '+day.slice(0,4),p,day);
    if(cell)add('trip:'+cell+':'+day.slice(0,7),'trip','Possible outing · '+day.slice(0,7),p,day);
   }
   if(cell)add('place:'+cell,'place','Recorded location area',p,day);
   for(const pair of peoplePairs(p))add('people:'+JSON.stringify(pair),'people',pair.join(' & '),p,day);
  }
  if(checked%256===0){progress(checked,rows.length);await yieldTask()}
 }
 if(cancelled())return {collections:[],checked,cancelled:true,limited};
 const eventGroups=[];let cluster=null;
 function finish(){if(cluster&&cluster.count>=3)eventGroups.push({key:'event:'+cluster.from+':'+cluster.to,kind:'event',title:'Recorded date cluster · '+cluster.from+(cluster.from===cluster.to?'':' to '+cluster.to),count:cluster.count,ids:cluster.ids});cluster=null}
 for(const [day,d] of [...days].sort((a,b)=>a[0].localeCompare(b[0]))){if(!cluster||Date.parse(day)-Date.parse(cluster.to)>DAY||Date.parse(day)-Date.parse(cluster.from)>=7*DAY){finish();cluster={from:day,to:day,count:0,ids:[]}}cluster.to=day;cluster.count+=d.count;cluster.ids.push(...d.ids.slice(0,MAX_MEMBERS-cluster.ids.length))}
 finish();
 const suggested=[...eventGroups,...[...groups.values()].filter(g=>g.kind==='anniversary'||g.count>=3&&(g.kind!=='people'&&g.kind!=='trip'||g.days.size>=2)).map(({days,...g})=>g)];
 const order=(a,b)=>b.count-a.count||a.key.localeCompare(b.key),collections=[];
 // Balance categories so high-volume folders cannot hide all other suggestions.
 for(const kind of ['anniversary','event','trip','place','people'])collections.push(...suggested.filter(g=>g.kind===kind&&g.ids.length>0).sort(order).slice(0,12));
 return {collections,checked,cancelled:false,limited,eligible:suggested.length};
}
export async function createMemoryAlbum(db,{revision,ids,name,albumId=crypto.randomUUID()}){
 if(!revision||!Array.isArray(ids)||!ids.length||ids.length>MAX_MEMBERS||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)))throw Error('Invalid memory selection');
 if(typeof name!=='string'||!name.trim()||name.trim().length>120)throw Error('Enter a valid album name');
 const t=db.transaction(['albums','photos','settings'],'readwrite'),p=done(t);
 try{const settings=t.objectStore('settings'),journal=await req(settings.get(JOURNAL_KEY));if(journal?.head!==revision)throw Error('Library changed; refresh suggestions');
  const albums=t.objectStore('albums'),photos=t.objectStore('photos'),existing=await req(albums.getAll()),result=albumMutation(existing,{type:'save',id:albumId,name,create:true,parentId:null});
  const album=result.albums.find(a=>a.id===albumId);albums.add(album);
  for(const id of ids){const photo=await req(photos.get(id));if(!photo||photo.trashed)throw Error('Media changed; refresh suggestions');photos.put({...photo,albums:[...new Set([...photo.albums,albumId])],primary:photo.primary??albumId})}
  settings.put(appendChange(journal,crypto.randomUUID(),null),JOURNAL_KEY);await p;return {album,count:ids.length};
 }catch(e){try{t.abort()}catch{}await p.catch(()=>{});throw e}
}
export function wireMemories({db,getRows,getRevision,refresh,openAlbum}){
 const $=id=>document.getElementById(id),dialog=$('memoriesDialog'),list=$('memorySuggestions'),status=$('memoryStatus');let epoch=0,revision=null,running=false;
 async function run(){const token=++epoch;revision=getRevision();running=true;list.replaceChildren();$('memoryCancel').disabled=false;
  try{const r=await suggestMemories(getRows(),{cancelled:()=>token!==epoch||revision!==getRevision(),progress:(n,total)=>{if(token===epoch)status.textContent=n+' / '+total+' checked'}});if(token!==epoch)return;if(r.cancelled){status.textContent='Library changed; refresh suggestions.';return}
   status.textContent=r.collections.length+' suggested collections'+(r.limited?' · discovery budget reached; some groups omitted':'');
   for(const g of r.collections){const row=document.createElement('section'),title=document.createElement('strong'),meta=document.createElement('p'),button=document.createElement('button');row.className='memory-card';title.textContent=g.title;meta.textContent=g.kind+' · '+g.count+' media'+(g.count>g.ids.length?' · '+g.ids.length+' available to save':'');button.textContent='Save as album';button.onclick=async()=>{if(running)return;const name=prompt('Name this album (save '+g.ids.length+' media references)',g.title.slice(0,120));if(name===null)return;running=true;button.disabled=true;try{const saved=await createMemoryAlbum(db,{revision,ids:g.ids,name});await refresh();dialog.close();openAlbum(saved.album.id)}catch(e){status.textContent=e.message}finally{running=false;button.disabled=false}};row.append(title,meta,button);list.append(row)}
  }catch(e){if(token===epoch)status.textContent=e.message}finally{if(token===epoch){running=false;$('memoryCancel').disabled=true}}
 }
 $('settingsMemories').onclick=()=>{$('settingsOverview').close();dialog.showModal();run()};
 $('memoryRefresh').onclick=()=>{if(!running)run()};$('memoryCancel').onclick=()=>{epoch++;running=false;$('memoryCancel').disabled=true;status.textContent='Discovery cancelled.'};
 dialog.addEventListener('close',()=>{epoch++;running=false});dialog.addEventListener('cancel',()=>{epoch++;running=false});
}
