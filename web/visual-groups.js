import {validFingerprint,distance,eligible} from './visual-fingerprint.js';
export const GROUP_LIMIT=1000,REVIEW_HISTORY_LIMIT=500,GROUP_REVIEW_KEY='visual-group-review-v1';
const area=p=>Number.isFinite(p.width*p.height)&&p.width>0&&p.height>0?p.width*p.height:0;
function ratio(p){
 if(!area(p))return null;
 return [5,6,7,8].includes(p.orientation)?p.height/p.width:p.width/p.height;
}
export function pairCompatible(a,b,threshold){
 const f=a.visualFingerprint,g=b.visualFingerprint;
 if(!validFingerprint(f)||!validFingerprint(g))return false;
 if(Math.max(...f.mean.map((x,i)=>Math.abs(x-g.mean[i])))>40)return false;
 const r=ratio(a),t=ratio(b);
 if(r!==null&&t!==null&&Math.max(r/t,t/r)>1.15)return false;
 return distance(f,g)<=threshold;
}
// Deterministic greedy complete-link partition. It intentionally avoids transitive
// chaining; it is not an enumeration of all overlapping maximal cliques.
export function* buildGroups(photos,threshold=16){
 if(![8,16,24].includes(threshold))throw Error('Invalid threshold');
 let pending=0,excluded=0;const rows=[];
 for(const p of photos){
  if(p.trashed||p.kind==='video')continue;
  if(validFingerprint(p.visualFingerprint))rows.push(p);
  else if(eligible(p))pending++;
  else excluded++;
 }
 if(rows.length>GROUP_LIMIT)throw Error('Narrow the current collection or search to 1,000 indexed photos or fewer. No partial grouping was performed.');
 rows.sort((a,b)=>area(b)-area(a)||a.id.localeCompare(b.id));
 const ids=new Set();for(const p of rows){if(ids.has(p.id))throw Error('Duplicate catalog ID');ids.add(p.id)}
 const groups=[];let comparisons=0,processed=0;
 for(const p of rows){
  let placed=false;
  for(const group of groups){
   let compatible=true;
   for(const q of group){
    comparisons++;
    const ok=pairCompatible(p,q,threshold);
    yield {processed,total:rows.length,comparisons};
    if(!ok){compatible=false;break}
   }
   if(compatible){group.push(p);placed=true;break}
  }
  if(!placed)groups.push([p]);
  processed++;
  yield {processed,total:rows.length,comparisons};
 }
 return {groups:groups.filter(g=>g.length>1).sort((a,b)=>b.length-a.length||a[0].id.localeCompare(b[0].id)),indexed:rows.length,pending,excluded,comparisons,singletons:groups.filter(g=>g.length===1).length};
}
export function reviewHistory(previous,key,reviewed){
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||typeof reviewed!=='boolean')throw Error('Invalid group review');
 const keys=(Array.isArray(previous)?previous:[]).filter(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!==key);
 if(reviewed)keys.push(key);
 return [...new Set(keys)].slice(-REVIEW_HISTORY_LIMIT);
}
export async function groupKey(group,threshold){
 const value=JSON.stringify([1,threshold,group.map(p=>[p.id,p.visualFingerprint.hash,p.visualFingerprint.mean,p.width??null,p.height??null,p.orientation??null]).sort((a,b)=>a[0].localeCompare(b[0]))]);
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
