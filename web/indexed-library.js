// In-memory substring index, bounded in postings, vocabulary and cached text.
// A budget overflow is always searched by exact fallback, never silently omitted.
export class IndexedLibraryView {
 constructor(matches,text,{maxPostings=3000000,maxTerms=200000,maxText=16000000,maxRowText=4096,maxRowTerms=512,schedule=null,clock=()=>performance.now(),sliceMs=8}={}){
  this.matches=matches;this.text=text;this.schedule=schedule;this.clock=clock;this.sliceMs=sliceMs;this.epoch=0;this.budget={maxPostings,maxTerms,maxText,maxRowText,maxRowTerms};this.clear();
 }
 clear(){this.epoch++;this.ready=false;this.building=false;this.rows=null;this.baseRows=null;this.overlay=new Map();this.albums=null;this.postings=new Map();this.texts=[];this.overflow=[];this.cache=new Map();this.stats={records:0,postings:0,terms:0,overflow:0,candidates:0,verified:0,builds:0};}
 ensure(rows,albums){
  if(this.rows===rows&&this.albums===albums)return;
  this.clear();this.rows=rows;this.baseRows=rows;this.albums=albums;
  const work=this.buildSteps(rows,albums);
  if(!this.schedule){while(!work.next().done){}return}
  this.building=true;const epoch=this.epoch;
  const step=()=>{
   if(epoch!==this.epoch)return;
   try{
    const start=this.clock();let units=0;
    do{if(work.next().done){this.building=false;return}units++}while(units<512&&this.clock()-start<this.sliceMs);
    this.schedule(step);
   }catch{
    // An allocation or scheduler failure must not leave partial postings visible.
    if(epoch===this.epoch){this.postings.clear();this.texts=[];this.overflow=[];this.ready=false;this.building=false;this.stats.buildFailed=true;}
   }
  };
  try{this.schedule(step)}catch{this.building=false;this.stats.buildFailed=true}
 }
 *buildSteps(rows,albums){
  let chars=0,links=0;
  const {maxPostings,maxTerms,maxText,maxRowText,maxRowTerms}=this.budget;
  for(let i=0;i<rows.length;i++){
   yield;
   const t=this.text(rows[i],albums);
   if(t.length>maxRowText||chars+t.length>maxText){this.overflow.push(i);continue}
   this.texts[i]=t;chars+=t.length;
   const grams=new Set();for(let k=0;k+2<t.length&&grams.size<=maxRowTerms;k++)grams.add(t.slice(k,k+3));
   let added=0;for(const g of grams)if(!this.postings.has(g))added++;
   if(grams.size>maxRowTerms||links+grams.size>maxPostings||this.postings.size+added>maxTerms){this.overflow.push(i);continue}
   for(const g of grams){let list=this.postings.get(g);if(!list){list=[];this.postings.set(g,list)}list.push(i);links++}
  }
  for(const [g,list] of this.postings){this.postings.set(g,Uint32Array.from(list));yield}
  this.stats={records:rows.length,postings:links,terms:this.postings.size,overflow:this.overflow.length,candidates:0,verified:0,builds:1};this.ready=true;
 }
 update(rows,albums,changes){
  if(!this.ready||!this.baseRows||this.albums!==albums){this.clear();return}
  for(const {id,photo} of changes)this.overlay.set(id,photo);
  if(this.overlay.size>1000){this.clear();return}
  this.rows=rows;this.cache.clear();this.stats.records=rows.length;this.stats.overlay=this.overlay.size;
 }
 result(rows,albums,view,query,sort='new'){
  this.ensure(rows,albums);
  const q=query.toLocaleLowerCase(),key=JSON.stringify([view,q,sort]);
  if(this.cache.has(key)){const cached=this.cache.get(key);this.cache.delete(key);this.cache.set(key,cached);return cached}
  let candidates=null;
  if(this.ready&&q.length>=3){
   for(let i=0;i+2<q.length;i++){
    const list=this.postings.get(q.slice(i,i+3));
    if(!list){candidates=[];break}
    if(candidates===null||list.length<candidates.length)candidates=list;
   }
  }
  const result=[];let verified=0,seen=0;
  const test=i=>{
   const p=this.baseRows[i];if(this.overlay.has(p.id))return;
   seen++;
   if(q&&!(this.ready?(this.texts[i]??this.text(p,albums)):this.text(p,albums)).includes(q))return;
   verified++;
   if(this.matches(p,view,'',albums))result.push(p);
  };
  if(candidates===null){for(let i=0;i<this.baseRows.length;i++)test(i)}
  else{for(const i of candidates)test(i);for(const i of this.overflow)test(i)}
  for(const p of this.overlay.values()){if(!p)continue;seen++;if(q&&!this.text(p,albums).includes(q))continue;verified++;if(this.matches(p,view,'',albums))result.push(p)}
  result.sort((a,b)=>((sort==='name'?a.name.localeCompare(b.name):sort==='old'?a.date-b.date:b.date-a.date)||a.id.localeCompare(b.id)));
  this.stats.candidates=seen;this.stats.verified=verified;
  this.cache.set(key,result);if(this.cache.size>4)this.cache.delete(this.cache.keys().next().value);
  return result;
 }
 page(rows,albums,view,query,sort,index=0,limit=120){
  if(!Number.isSafeInteger(limit)||limit<1||limit>120)throw RangeError('Invalid page size');
  const result=this.result(rows,albums,view,query,sort),total=result.length,pages=Math.max(1,Math.ceil(total/limit));
  index=Math.max(0,Math.min(pages-1,Number.isSafeInteger(index)?index:0));
  return {rows:result.slice(index*limit,(index+1)*limit),total,pages,index};
 }
}
