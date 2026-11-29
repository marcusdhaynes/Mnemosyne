import {photoMatches} from './fingerprint.js';
export const SMART_KEY='smart-collections-v1';
export const SMART_BASES=['all','images','videos','shorts','long-videos','unknown-duration','favorites','unfiled'];
export function validateSmart(rows){
 if(!Array.isArray(rows)||rows.length>50)throw Error('Maximum 50 smart collections');
 const ids=new Set(),names=new Set();
 return rows.map(r=>{
  if(!r||typeof r.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(r.id)||ids.has(r.id)||typeof r.name!=='string'||!r.name.trim()||r.name.trim().length>80||names.has(r.name.trim().toLowerCase())||!SMART_BASES.includes(r.base)||typeof r.query!=='string'||r.query.length>250||typeof r.tags!=='string'||r.tags.length>500)throw Error('Invalid or duplicate smart collection');
  if(!['any','favorite','not-favorite'].includes(r.favorite))throw Error('Invalid favorite filter');
  const tags=[...new Set(r.tags.split(',').map(x=>x.trim().toLowerCase()).filter(Boolean))];
  if(tags.length>20||tags.some(x=>x.length>120))throw Error('Use up to 20 tags of 120 characters each');
  ids.add(r.id);names.add(r.name.trim().toLowerCase());
  return {id:r.id,name:r.name.trim(),base:r.base,query:r.query.trim(),tags:tags.join(', '),favorite:r.favorite};
 });
}
export function matchesSmart(photo,rule,albums){
 if(!rule||photo.trashed||!photoMatches(photo,rule.base,rule.query,albums))return false;
 if(rule.favorite==='favorite'&&!photo.favorite||rule.favorite==='not-favorite'&&photo.favorite)return false;
 const tags=new Set(photo.tags.map(t=>t.trim().toLowerCase()));
 return rule.tags.split(',').map(x=>x.trim()).filter(Boolean).every(t=>tags.has(t));
}
export function collectionMatches(photo,view,query,albums,smart){
 if(!view.startsWith('smart:'))return photoMatches(photo,view,query,albums);
 return matchesSmart(photo,smart.get(view.slice(6)),albums)&&photoMatches(photo,'all',query,albums);
}
export function smartMutation(rows,action){
 const list=validateSmart(rows),i=list.findIndex(r=>r.id===action.id);
 if(action.type==='delete'){if(i<0)throw Error('Collection no longer exists');return list.filter(r=>r.id!==action.id)}
 if(action.type!=='save'||(action.create?i>=0:i<0)||action.id!==action.record?.id)throw Error('Collection changed; reopen editor');
 if(i<0)list.push(action.record);else list[i]=action.record;
 return validateSmart(list);
}
