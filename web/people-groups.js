import {photoMatches} from './fingerprint.js';
export const PEOPLE_KEY='people-groups-v1';
export const personKey=name=>String(name).trim().normalize('NFC').toLowerCase();
export function personKeys(p){
 const names=new Set();
 for(const tag of p.tags||[])if(typeof tag==='string'&&/^person:/i.test(tag)){const k=personKey(tag.slice(7));if(k)names.add(k)}
 return names;
}
export function validatePeopleGroups(rows){
 if(!Array.isArray(rows)||rows.length>100)throw Error('Maximum 100 people groups');
 const ids=new Set(),names=new Set();
 return rows.map(r=>{
  if(!r||typeof r.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(r.id)||ids.has(r.id)||typeof r.name!=='string'||!r.name.trim()||r.name.trim().length>80||names.has(personKey(r.name))||!['all','any'].includes(r.mode)||!Array.isArray(r.members)||r.members.length<2||r.members.length>20||r.members.some(n=>typeof n!=='string'||!personKey(n)||n.length>120||n.includes(',')))throw Error('Invalid group. Use a unique name and 2–20 people.');
  const members=[...new Set(r.members.map(personKey))];if(members.length!==r.members.length||members.length<2)throw Error('Select distinct people');
  ids.add(r.id);names.add(personKey(r.name));return {id:r.id,name:r.name.trim(),mode:r.mode,members};
 });
}
export function peopleMutation(rows,action){
 const list=validatePeopleGroups(rows),i=list.findIndex(r=>r.id===action.id);
 if(action.type==='delete'){if(i<0)throw Error('Group no longer exists');return list.filter(r=>r.id!==action.id)}
 if(action.type!=='save'||(action.create?i>=0:i<0)||action.id!==action.record?.id)throw Error('Group changed; reopen editor');
 if(i<0)list.push(action.record);else list[i]=action.record;
 return validatePeopleGroups(list);
}
export function matchesPeople(p,view,q,albums,groups){
 if(p.trashed)return false;
 const people=personKeys(p);let match=false;
 if(view.startsWith('person:')){match=people.has(personKey(view.slice(7)))}
 else if(view.startsWith('people:')){const g=groups.get(view.slice(7));if(g)match=g.mode==='all'?g.members.every(n=>people.has(n)):g.members.some(n=>people.has(n))}
 return match&&photoMatches(p,'all',q,albums);
}
