import {photoMatches} from './fingerprint.js';
export const EVENT_KEY='timeline-events-v1',DAY=86400000;
export function dayTime(day){
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('Use YYYY-MM-DD');
 const n=Date.parse(day+'T00:00:00Z');
 if(!Number.isFinite(n)||n<0||new Date(n).toISOString().slice(0,10)!==day)throw Error('Invalid calendar date');
 return n;
}
export function dayKey(n){
 if(!Number.isFinite(n)||n<0||n>253402300799999)return null;
 return new Date(n).toISOString().slice(0,10);
}
export function monthBounds(month){
 if(typeof month!=='string'||!/^\d{4}-\d{2}$/.test(month))throw Error('Invalid month');
 const start=dayTime(month+'-01'),next=new Date(start);next.setUTCMonth(next.getUTCMonth()+1);
 return {start,end:next.getTime(),days:Math.round((next.getTime()-start)/DAY)};
}
export function monthGrid(photos,month){
 const {start,end,days}=monthBounds(month),counts=Array(days).fill(0);
 for(const p of photos)if(!p.trashed&&!p.archived&&p.date>=start&&p.date<end)counts[Math.floor((p.date-start)/DAY)]++;
 return {offset:new Date(start).getUTCDay(),counts,total:counts.reduce((a,b)=>a+b,0)};
}
export function validateEvents(rows){
 if(!Array.isArray(rows)||rows.length>200)throw Error('Maximum 200 events and trips');
 const ids=new Set();
 return rows.map(r=>{
  if(!r||typeof r.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(r.id)||ids.has(r.id)||typeof r.name!=='string'||!r.name.trim()||r.name.trim().length>80||!['event','trip'].includes(r.kind)||dayTime(r.from)>dayTime(r.through))throw Error('Invalid event or date range');
  ids.add(r.id);return {id:r.id,name:r.name.trim(),kind:r.kind,from:r.from,through:r.through};
 });
}
export function eventMutation(rows,action){
 const list=validateEvents(rows),i=list.findIndex(r=>r.id===action.id);
 if(action.type==='delete'){if(i<0)throw Error('Event no longer exists');return list.filter(r=>r.id!==action.id)}
 if(action.type!=='save'||(action.create?i>=0:i<0)||action.id!==action.record?.id)throw Error('Event changed; reopen editor');
 if(i<0)list.push(action.record);else list[i]=action.record;return validateEvents(list);
}
export function dateMatches(p,view,query,albums,events){
 if(p.trashed)return false;
 let start,end;
 if(view.startsWith('date:')){
  const key=view.slice(5);
  try{if(key.length===7)({start,end}=monthBounds(key));else{start=dayTime(key);end=start+DAY}}catch{return false}
 }else if(view.startsWith('event:')){
  const event=events.get(view.slice(6));if(!event)return false;start=dayTime(event.from);end=dayTime(event.through)+DAY;
 }else return false;
 return p.date>=start&&p.date<end&&photoMatches(p,'all',query,albums);
}
export function suggestEvents(photos,month){
 const {start,end}=monthBounds(month),days=new Map();
 for(const p of photos)if(!p.trashed&&!p.archived&&p.date>=start&&p.date<end){const k=dayKey(p.date);days.set(k,(days.get(k)||0)+1)}
 const out=[];let group=null;
 for(const [day,count] of [...days].sort((a,b)=>a[0].localeCompare(b[0]))){
  if(group&&dayTime(day)-dayTime(group.through)<=DAY){group.through=day;group.count+=count}
  else{if(group&&group.count>=2)out.push(group);group={from:day,through:day,count}}
 }
 if(group&&group.count>=2)out.push(group);return out;
}
