import {distance,validFingerprint} from './visual-fingerprint.js';
import {personKeys} from './people-groups.js';
import {dayTime,DAY} from './timeline.js';
const validLocation=l=>l&&Number.isFinite(l.latitude)&&Number.isFinite(l.longitude)&&Math.abs(l.latitude)<=90&&Math.abs(l.longitude)<=180;
export function kilometers(a,b){if(!validLocation(a)||!validLocation(b))return Infinity;const rad=Math.PI/180,dlat=(b.latitude-a.latitude)*rad,dlon=(b.longitude-a.longitude)*rad,h=Math.sin(dlat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(dlon/2)**2;return 6371*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))))}
const intersect=(a,b)=>[...a].filter(x=>b.has(x));
const tags=p=>new Set((p.tags||[]).filter(t=>typeof t==='string'&&!/^person:/i.test(t)).map(t=>t.trim().normalize('NFC').toLowerCase()).filter(Boolean));
const capture=p=>Number.isFinite(p.date)&&p.dateSource==='EXIF capture (timezone unknown)';
export const MODES=['all','visual','people','time','location','event','organization'];
export function prepareAnchor(p,events=[]){const ranges=[];for(const e of events){try{const from=dayTime(e.from),to=dayTime(e.through)+DAY;if(p.date>=from&&p.date<to)ranges.push({from,to,name:e.name})}catch{}}return {p,people:personKeys(p),tags:tags(p),albums:new Set(p.albums||[]),ranges}}
export function relatedScore(anchor,p,mode='all'){
 if(!MODES.includes(mode))throw Error('Invalid discovery mode');
 const a=anchor.p;if(!p||p.id===a.id||p.trashed||a.trashed)return null;
 const reasons=[];let score=0;
 const add=(kind,label,points)=>{if(mode==='all'||mode===kind){reasons.push({kind,label,points});score+=points}};
 if(a.kind!=='video'&&p.kind!=='video'&&validFingerprint(a.visualFingerprint)&&validFingerprint(p.visualFingerprint)){const d=distance(a.visualFingerprint,p.visualFingerprint),color=Math.max(...a.visualFingerprint.mean.map((v,i)=>Math.abs(v-p.visualFingerprint.mean[i])));if(d<=24&&color<=40)add('visual','Visual fingerprint match ('+d+'/128 bits differ)',60-d)}
 const people=intersect(anchor.people,personKeys(p));if(people.length)add('people','Shared people labels: '+people.slice(0,4).join(', '),Math.min(45,25+10*people.length));
 if(Number.isFinite(a.date)&&Number.isFinite(p.date)){const delta=Math.abs(a.date-p.date),trusted=capture(a)&&capture(p);if(delta<=3600000)add('time',trusted?'Capture timestamps within 1 hour (timezone unknown)':'Recorded dates within 1 hour',trusted?30:12);else if(delta<=DAY)add('time','Recorded dates within 24 hours',8)}
 const km=kilometers(a.location,p.location);if(km<=1)add('location','Recorded GPS within 1 km',30);else if(km<=10)add('location','Recorded GPS within 10 km',15);
 const sharedEvents=anchor.ranges.filter(e=>p.date>=e.from&&p.date<e.to);if(sharedEvents.length)add('event','Shared event date range: '+sharedEvents.slice(0,3).map(e=>e.name).join(', '),20);
 const sharedTags=intersect(anchor.tags,tags(p)),sharedAlbums=intersect(anchor.albums,new Set(p.albums||[]));if(sharedTags.length)add('organization','Shared tags: '+sharedTags.slice(0,4).join(', '),Math.min(18,sharedTags.length*6));if(sharedAlbums.length)add('organization',sharedAlbums.length+' shared album(s)',Math.min(15,sharedAlbums.length*5));
 return score?{photo:p,score,reasons}:null
}
export async function discoverRelated(anchor,rows,{events=[],mode='all',limit=60,cancelled=()=>false,progress=()=>{},yieldTask=()=>new Promise(r=>setTimeout(r,0))}={}){
 if(!MODES.includes(mode)||!Number.isInteger(limit)||limit<1||limit>100)throw Error('Invalid discovery options');
 const prepared=prepareAnchor(anchor,events),hits=[];let checked=0,total=0;
 const order=(a,b)=>b.score-a.score||a.photo.id.localeCompare(b.photo.id);
 for(const p of rows){if(cancelled())break;const match=relatedScore(prepared,p,mode);if(match){total++;hits.push(match);if(hits.length>=limit*2){hits.sort(order);hits.length=limit}}checked++;if(checked%256===0){progress({checked,total:rows.length});await yieldTask()}}
 hits.sort(order);return {matches:hits.slice(0,limit),total,checked,cancelled:checked<rows.length}
}
export function wireRelated({db,getAnchor,getRows,getEvents,getRevision,openPhoto,closeDetail}){
 const $=id=>document.getElementById(id),dialog=$('relatedDialog'),list=$('relatedResults'),status=$('relatedStatus');let epoch=0,anchor=null,urls=[],running=false;
 const clear=()=>{for(const u of urls)URL.revokeObjectURL(u);urls=[];list.replaceChildren()};
 const close=()=>{epoch++;running=false;clear();dialog.close()};
 async function run(){const token=++epoch,revision=getRevision();running=true;clear();$('relatedCancel').disabled=false;
  try{const r=await discoverRelated(anchor,getRows(),{events:getEvents(),mode:$('relatedMode').value,cancelled:()=>token!==epoch||revision!==getRevision(),progress:x=>{if(token===epoch)status.textContent=x.checked+' / '+x.total+' checked'}});if(token!==epoch)return;if(r.cancelled||revision!==getRevision()){status.textContent='Catalog changed; run discovery again.';return}
   status.textContent=r.total+' related items · showing '+r.matches.length+' · heuristic relevance, not identification';
   for(const hit of r.matches){const b=document.createElement('button');b.className='related-card';const img=document.createElement('img');img.alt='';img.hidden=true;const title=document.createElement('strong');title.textContent=hit.photo.name;const why=document.createElement('small');why.textContent=hit.reasons.map(x=>x.label).join(' · ');b.append(img,title,why);b.onclick=()=>{close();openPhoto(hit.photo.id)};list.append(b);
    const t=db.transaction('thumbs'),req=t.objectStore('thumbs').get(hit.photo.id);req.onsuccess=()=>{if(token!==epoch||!b.isConnected||!(req.result instanceof Blob))return;const url=URL.createObjectURL(req.result);urls.push(url);img.src=url;img.hidden=false}
   }
  }catch(e){if(token===epoch)status.textContent=e.message}finally{if(token===epoch){running=false;$('relatedCancel').disabled=true}}
 }
 $('findRelated').onclick=()=>{anchor=getAnchor();if(!anchor||anchor.trashed)return;closeDetail();$('relatedAnchor').textContent=anchor.name;$('relatedMode').value='all';dialog.showModal();run()};
 $('relatedMode').onchange=()=>run();$('relatedRefresh').onclick=()=>run();$('relatedCancel').onclick=()=>{epoch++;running=false;$('relatedCancel').disabled=true;status.textContent='Discovery cancelled.'};
 $('relatedClose').onclick=()=>{close();if(anchor)openPhoto(anchor.id)};dialog.addEventListener('cancel',e=>{e.preventDefault();close();if(anchor)openPhoto(anchor.id)});
}
