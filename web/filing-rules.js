import {metadata,normalizeAction,applyAction,MAX_BULK} from './bulk-organize.js';
export const RULES_KEY='filing-rules-v1';
const ruleFields=['name','path','tag','kind','date-from','date-through','camera'];
const ruleActions=['add-album','primary','add-tags','favorite'];
const lower=x=>String(x??'').toLowerCase();
const equivalent=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validateRules(rows,known,allowMissing=false){
 if(!Array.isArray(rows)||rows.length>50||new Set(rows.map(r=>r?.id)).size!==rows.length)throw Error('Invalid rules (maximum 50)');
 return rows.map(r=>{
  if(!r||typeof r.id!=='string'||!r.id||typeof r.name!=='string'||!r.name.trim()||r.name.length>80||typeof r.enabled!=='boolean'||!ruleFields.includes(r.field)||!ruleActions.includes(r.action)||typeof r.match!=='string'||!r.match.trim()||r.match.length>250)throw Error('Invalid rule');
  const match=r.match.trim();
  if(r.field==='kind'&&!['photo','video'].includes(match))throw Error('Use photo or video');
  if(r.field.startsWith('date-')&&(!/^\d{4}-\d{2}-\d{2}$/.test(match)||!Number.isFinite(Date.parse(match+'T00:00:00Z'))||new Date(match+'T00:00:00Z').toISOString().slice(0,10)!==match))throw Error('Invalid UTC date');
  const value=r.action==='favorite'?'':r.value;
  if(!(allowMissing&&['primary','add-album'].includes(r.action)&&!known.has(value)))normalizeAction({type:r.action,value},known);
  return {id:r.id,name:r.name.trim(),enabled:r.enabled,field:r.field,match,action:r.action,value};
 });
}
export function matchesRule(p,r){
 if(!r.enabled||p.trashed||p.archived)return false;
 const m=lower(r.match);
 switch(r.field){
 case 'name':return lower(p.name).includes(m);
 case 'path':return p.sources.some(s=>lower(s.path).includes(m)||lower(s.label).includes(m));
 case 'tag':return p.tags.some(t=>lower(t)===m);
 case 'kind':return (p.kind??'photo')===r.match;
 case 'date-from':return Number.isFinite(p.date)&&p.date>=Date.parse(r.match+'T00:00:00Z');
 case 'date-through':return Number.isFinite(p.date)&&p.date<Date.parse(r.match+'T00:00:00Z')+86400000;
 case 'camera':return lower([p.camera,p.cameraMake,p.cameraModel].filter(Boolean).join(' ')).includes(m);
 default:return false;
 }
}
export function evaluateRules(p,rules,known){
 // Tag additions are monotonic. Resolve dependencies before ordered album actions.
 let next=p;
 for(let pass=0;pass<=rules.length;pass++){
  let changed=false;
  for(const r of rules)if(r.action==='add-tags'&&matchesRule(next,r)){
   const e=applyAction(next,normalizeAction({type:r.action,value:r.value},known));
   if(e){next={...next,...e.after};changed=true}
  }
  if(!changed)break;
  if(pass===rules.length)throw Error('Rule dependency limit exceeded');
 }
 const matched=[];
 for(const r of rules)if(matchesRule(next,r)){
  matched.push(r.id);
  const e=applyAction(next,normalizeAction({type:r.action,value:r.value},known));
  if(e)next={...next,...e.after};
 }
 const before=metadata(p),after=metadata(next);
 return {matched,entry:equivalent(before,after)?null:{id:p.id,before,after}};
}
export function previewRules(photos,rules,known){
 const active=validateRules(rules,known,true).filter(r=>r.enabled);
 for(const r of active)normalizeAction({type:r.action,value:r.value},known);
 const entries=[],counts=Object.fromEntries(active.map(r=>[r.id,0]));let matched=0,changed=0;
 for(const p of photos){
  const x=evaluateRules(p,active,known);
  if(x.matched.length)matched++;
  for(const id of x.matched)counts[id]++;
  if(x.entry){changed++;if(entries.length<MAX_BULK)entries.push({...x.entry,name:p.name})}
 }
 return {entries,counts,matched,changed,tooMany:changed>MAX_BULK};
}
export function confirmEntry(photo,entry,rules,known){
 if(!photo)throw Error('An item disappeared; preview again');
 const actual=evaluateRules(photo,rules,known).entry;
 if(!actual||!equivalent(actual.before,entry.before)||!equivalent(actual.after,entry.after))throw Error('An item changed since preview; preview again');
 return actual;
}
