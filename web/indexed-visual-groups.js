import {validFingerprint,eligible} from './visual-fingerprint.js';
import {pairCompatible} from './visual-groups.js';
export const INDEXED_GROUP_LIMIT=100000, GROUP_WORK_LIMIT=8000000;
const pixelArea=p=>Number.isFinite(p.width*p.height)&&p.width>0&&p.height>0?p.width*p.height:0;
const aspect=p=>pixelArea(p)?([5,6,7,8].includes(p.orientation)?p.height/p.width:p.width/p.height):null;
const words=hash=>[0,8,16,24].map(i=>parseInt(hash.slice(i,i+8),16)>>>0);
function popcount(x){x=x-((x>>>1)&0x55555555);x=(x&0x33333333)+((x>>>2)&0x33333333);return (((x+(x>>>4))&0x0f0f0f0f)*0x01010101)>>>24}
export function wordDistance(a,b){return popcount(a[0]^b[0])+popcount(a[1]^b[1])+popcount(a[2]^b[2])+popcount(a[3]^b[3])}
const signature=p=>JSON.stringify([p.visualFingerprint.hash,p.visualFingerprint.mean,aspect(p)]);
class RepresentativeIndex{
 constructor(){this.root=null;this.version=0;this.cached=null}
 *add(hash,group,spend){
  const value=words(hash);
  if(!this.root){this.root={value,groups:[group],children:new Map()};this.version++;return}
  let n=this.root;
  for(;;){
   spend();yield;
   const delta=wordDistance(value,n.value);
   if(delta===0){n.groups.push(group);this.version++;return}
   const child=n.children.get(delta);
   if(child){n=child;continue}
   n.children.set(delta,{value,groups:[group],children:new Map()});this.version++;return
  }
 }
 *find(hash,threshold,spend){
  if(this.cached?.hash===hash&&this.cached.version===this.version&&this.cached.threshold===threshold)return this.cached.groups;
  const value=words(hash),stack=this.root?[this.root]:[],groups=[];
  while(stack.length){
   const n=stack.pop();spend();yield;
   const delta=wordDistance(value,n.value);
   if(delta<=threshold)for(const i of n.groups){spend();groups.push(i);yield}
   for(const [edge,child] of n.children)if(edge>=delta-threshold&&edge<=delta+threshold)stack.push(child);
  }
  groups.sort((a,b)=>a-b);
  this.cached={hash,version:this.version,threshold,groups};return groups;
 }
}
export function* buildIndexedGroups(photos,threshold=16,{workLimit=GROUP_WORK_LIMIT,maxRows=INDEXED_GROUP_LIMIT}={}){
 if(![8,16,24].includes(threshold)||!Number.isSafeInteger(workLimit)||workLimit<1||workLimit>GROUP_WORK_LIMIT||!Number.isSafeInteger(maxRows)||maxRows<1||maxRows>INDEXED_GROUP_LIMIT)throw Error('Invalid scan configuration');
 let pending=0,excluded=0;const rows=[],ids=new Set();
 for(const p of photos){
  if(p.trashed||p.kind==='video')continue;
  if(validFingerprint(p.visualFingerprint)){
   if(ids.has(p.id))throw Error('Duplicate catalog ID');
   ids.add(p.id);rows.push(p);
   if(rows.length>maxRows)throw Error('Narrow to '+maxRows.toLocaleString()+' indexed photos or fewer. No partial groups published.');
  }else if(eligible(p))pending++;else excluded++;
 }
 rows.sort((a,b)=>pixelArea(b)-pixelArea(a)||a.id.localeCompare(b.id));
 const groups=[],index=new RepresentativeIndex();let work=0,comparisons=0,processed=0;
 const spend=()=>{if(++work>workLimit)throw Error('Similarity work limit reached. Narrow the collection or use stricter sensitivity. No partial groups published.')};
 const progress=()=>({processed,total:rows.length,comparisons,work});
 for(const p of rows){
  const search=index.find(p.visualFingerprint.hash,threshold,spend);
  let r;
  do{r=search.next();if(!r.done&&work%64===0)yield progress()}while(!r.done);
  const sig=signature(p);let placed=false;
  for(const i of r.value){
   spend();if(work%64===0)yield progress();
   const group=groups[i];
   if(!group.signatures.has(sig)){
    let compatible=true;
    for(const q of group.signatures.values()){
     spend();comparisons++;if(work%64===0)yield progress();
     if(!pairCompatible(p,q,threshold)){compatible=false;break}
    }
    if(!compatible)continue;
    group.signatures.set(sig,p);
   }
   group.members.push(p);placed=true;break
  }
  if(!placed){
   const i=groups.length;groups.push({members:[p],signatures:new Map([[sig,p]])});
   const insert=index.add(p.visualFingerprint.hash,i,spend);
   for(let step=insert.next();!step.done;step=insert.next())if(work%64===0)yield progress();
  }
  processed++;if(processed%64===0)yield progress();
 }
 const result=groups.filter(g=>g.members.length>1).map(g=>g.members).sort((a,b)=>b.length-a.length||a[0].id.localeCompare(b[0].id));
 return {groups:result,indexed:rows.length,pending,excluded,comparisons,work,singletons:groups.length-result.length};
}
export const GROUP_PAGE_SIZE=50;
export function groupPage(groups,index){
 const selected=Math.max(0,Math.min(groups.length-1,Number.isSafeInteger(index)?index:0)),start=Math.floor(selected/GROUP_PAGE_SIZE)*GROUP_PAGE_SIZE;
 return {start,selected,items:groups.slice(start,start+GROUP_PAGE_SIZE),previous:start>0,next:start+GROUP_PAGE_SIZE<groups.length};
}
