import {classification,classificationAction} from './classification.js';
export const MAX_BULK=1000;
export const UNDO_KEY='bulk-undo-v1';
const fields=['albums','primary','tags','favorite','trashed'];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function metadata(p){return {...Object.fromEntries(fields.map(k=>[k,Array.isArray(p[k])?[...p[k]]:p[k]])),...classification(p)}}
export function checkedIds(ids){
 if(!Array.isArray(ids)||!ids.length||ids.length>MAX_BULK||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!id))throw Error('Select between 1 and 1,000 distinct items');
 return ids;
}
export function normalizeAction(action,known){
 const {type,value}=action,classified=classificationAction(type,value);
 if(classified)return {type,value:classified};
 if(['add-album','remove-album','primary'].includes(type)){
  if(!known.has(value))throw Error('Album no longer exists');
  return {type,value};
 }
 if(['add-tags','remove-tags'].includes(type)){
  if(typeof value!=='string')throw Error('Enter tags');
  const tags=[...new Set(value.split(',').map(t=>t.trim()).filter(Boolean))];
  if(!tags.length||tags.length>100||tags.some(t=>t.length>120))throw Error('Enter 1–100 tags, each up to 120 characters');
  return {type,value:tags};
 }
 if(['favorite','unfavorite','trash','restore'].includes(type))return {type};
 throw Error('Unknown organization action');
}
export function applyAction(p,action){
 if(!p)throw Error('A selected item no longer exists');
 if(p.trashed&&action.type!=='restore'&&action.type!=='trash')throw Error('Restore trashed items before organizing');
 const next=metadata(p),v=action.value;
 switch(action.type){
 case 'add-album':next.albums=[...new Set([...next.albums,v])];next.primary??=v;break;
 case 'remove-album':next.albums=next.albums.filter(a=>a!==v);if(next.primary===v)next.primary=next.albums[0]??null;break;
 case 'primary':next.albums=[...new Set([...next.albums,v])];next.primary=v;break;
 case 'add-tags':next.tags=[...new Set([...next.tags,...v])];break;
 case 'remove-tags':next.tags=next.tags.filter(t=>!v.includes(t));break;
 case 'favorite':next.favorite=true;break;
 case 'unfavorite':next.favorite=false;break;
 case 'trash':next.trashed=true;break;
 case 'restore':next.trashed=false;break;
 case 'rating':case 'color':case 'archive':case 'unarchive':case 'classify':Object.assign(next,v);break;
 default:throw Error('Unknown action');
 }
 if(next.tags.length>10000)throw Error('Tag limit exceeded');
 const before=metadata(p);
 return same(before,next)?null:{id:p.id,before,after:next};
}
export function undoPatch(photo,entry,known){
 const keys=Object.keys(entry.after);const current=photo?metadata(photo):null;
 if(!current||!same(Object.fromEntries(keys.map(k=>[k,current[k]])),entry.after))throw Error('An item changed since this operation; undo would overwrite newer edits');
 if(entry.before.albums.some(id=>!known.has(id))||(entry.before.primary!==null&&!entry.before.albums.includes(entry.before.primary)))throw Error('An original album no longer exists; undo cannot safely restore it');
 return {...photo,...entry.before};
}
