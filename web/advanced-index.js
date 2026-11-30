import {compareRelevance} from './document-relevance.js';
import {searchText} from './fingerprint.js';
import {compileFilter,validateFilter,needsDocument,needsDerived} from './advanced-search.js';
import {mediaMatches} from './media.js';
import {personKey,personKeys} from './people-groups.js';
const norm=s=>s.trim().toLocaleLowerCase();
const parts=s=>s?s.split(', '):[];
const kinds=['images','videos','shorts','long-videos','unknown-duration'];
const dimensions=['size','width','height','date'];
const numeric=(p,k)=>Number.isFinite(p[k])&&(k==='date'||p[k]>=0)?p[k]:null;
const orientation=p=>Number.isFinite(p.width)&&Number.isFinite(p.height)&&p.width>0&&p.height>0?(p.width>p.height?'landscape':p.width<p.height?'portrait':'square'):null;
const key=(k,v)=>k+'\u0000'+v;
const EMPTY=new Uint32Array();
const lowerBound=(a,v)=>{let l=0,r=a.length;while(l<r){const m=(l+r)>>>1;if(a[m][0]<v)l=m+1;else r=m}return l};
const upperBound=(a,v)=>{let l=0,r=a.length;while(l<r){const m=(l+r)>>>1;if(a[m][0]<=v)l=m+1;else r=m}return l};
export class AdvancedIndex {
 constructor({maxPostings=2400000,maxTerms=100000,maxRows=150000,schedule=null,clock=()=>performance.now(),sliceMs=8}={}){
  this.limits={maxPostings,maxTerms,maxRows};this.schedule=schedule;this.clock=clock;this.sliceMs=sliceMs;this.epoch=0;this.clear()
 }
 clear(){this.epoch++;this.rows=null;this.albums=null;this.ready=false;this.building=false;this.postings=new Map();this.ranges=new Map();this.labels=new Map();this.cache=new Map();this.stats={records:0,indexed:false,candidates:0,verified:0}}
 ensure(rows,albums){
  if(this.rows===rows&&this.albums===albums)return;
  this.clear();this.rows=rows;this.albums=albums;this.stats.records=rows.length;
  if(rows.length>this.limits.maxRows)return;
  const iter=this.build(rows),epoch=this.epoch;
  const fail=()=>{this.postings.clear();this.ranges.clear();this.labels.clear();this.ready=false;this.building=false;this.stats.indexed=false};
  if(!this.schedule){try{while(!iter.next().done){}}catch{fail()}return}
  this.building=true;
  const step=()=>{if(epoch!==this.epoch)return;try{const start=this.clock();let units=0;do{if(iter.next().done){this.building=false;return}units++}while(units<512&&this.clock()-start<this.sliceMs);this.schedule(step)}catch{fail()}};
  try{this.schedule(step)}catch{fail()}
 }
 *build(rows){
  let links=0;const add=(k,i)=>{let a=this.postings.get(k);if(!a){if(this.postings.size>=this.limits.maxTerms)throw Error('Term budget');a=[];this.postings.set(k,a)}if(++links>this.limits.maxPostings)throw Error('Posting budget');a.push(i)};
  for(const k of dimensions)this.ranges.set(k,[]);
  const suggest=(kind,value)=>{if(typeof value!=='string'||!value.trim()||value.length>250)return;const k=key(kind,norm(value));if(!this.labels.has(k)&&this.labels.size>=20000)return;const row=this.labels.get(k)||{kind,value:value.trim(),count:0};row.count++;this.labels.set(k,row)};
  for(let i=0;i<rows.length;i++){
   yield;
   const p=rows[i];if(p.trashed)continue;
   for(const k of kinds)if(mediaMatches(p,k))add(key('kind',k),i);
   add(key('favorite',p.favorite?'yes':'no'),i);
   const o=orientation(p);if(o)add(key('orientation',o),i);
   for(const tag of new Set((p.tags||[]).map(norm))){add(key('tag',tag),i);suggest('tags',tag)}
   for(const person of personKeys(p)){add(key('person',person),i);suggest('people',person)}
   for(const k of dimensions){const n=numeric(p,k);if(n!==null)this.ranges.get(k).push([k==='size'?n/1048576:n,i])}
   suggest('camera',[p.cameraMake,p.cameraModel].filter(Boolean).join(' '));
   for(const label of new Set((p.sources||[]).map(s=>s.label)))suggest('source',label);
   for(const id of new Set(p.albums||[]))suggest('album',this.albums.get(id)?.name);
  }
  for(const [k,a] of this.postings){this.postings.set(k,Uint32Array.from(a));yield}
  for(const a of this.ranges.values()){a.sort((x,y)=>x[0]-y[0]||x[1]-y[1]);yield}
  this.ready=true;this.cache.clear();this.stats={records:rows.length,indexed:true,postings:links,terms:this.postings.size,candidates:0,verified:0};
 }
 candidate(f){
  if(!this.ready)return null;
  const options=[],get=(k,v)=>this.postings.get(key(k,v))||EMPTY;
  const list=(kind,terms,mode)=>{if(!terms.length)return;if(mode==='all'){for(const term of terms)options.push(get(kind,term))}else{const union=new Set();for(const term of terms)for(const i of get(kind,term))union.add(i);options.push(union)}};
  if(f.kind!=='all')options.push(get('kind',f.kind));
  if(f.favorite!=='any')options.push(get('favorite',f.favorite));
  if(f.orientation!=='any')options.push(get('orientation',f.orientation));
  list('tag',parts(f.tags),f.tagMode);list('person',parts(f.people).map(personKey),f.peopleMode);
  const range=(k,min,max,exclusive=false)=>{if(min===null&&max===null)return;const a=this.ranges.get(k),l=min===null?0:lowerBound(a,min),r=max===null?a.length:exclusive?lowerBound(a,max):upperBound(a,max);options.push({length:Math.max(0,r-l),*[Symbol.iterator](){for(let j=l;j<r;j++)yield a[j][1]}})};
  range('size',f.minMiB,f.maxMiB);
  range('width',f.minWidth,f.maxWidth);range('height',f.minHeight,f.maxHeight);
  range('date',f.from?Date.parse(f.from+'T00:00:00Z'):null,f.to?Date.parse(f.to+'T00:00:00Z')+86400000:null,true);
  if(!options.length)return null;
  return options.reduce((a,b)=>(a.size??a.length)<=(b.size??b.length)?a:b)
 }
 result(rows,albums,raw,query='',sort='new',documentIds=null){
  this.ensure(rows,albums);const f=validateFilter(raw),q=query.toLocaleLowerCase(),cacheKey=JSON.stringify([f,q,sort]);
  const document=needsDerived(f);if(!document&&this.cache.has(cacheKey))return this.cache.get(cacheKey);
  const match=compileFilter(f,documentIds),candidates=this.candidate(f),result=[];let checked=0;
  const test=p=>{checked++;if(match(p,albums)&&(!q||searchText(p,albums).includes(q)))result.push(p)};
  if(candidates===null)for(const p of rows)test(p);else for(const i of candidates)test(rows[i]);
  result.sort((a,b)=>(f.documentOrder==='relevance'&&document?compareRelevance(a,b,documentIds?.scores):0)||(sort==='name'?a.name.localeCompare(b.name):sort==='old'?a.date-b.date:b.date-a.date)||a.id.localeCompare(b.id));
  this.stats.candidates=checked;this.stats.verified=result.length;
  if(!document)this.cache.set(cacheKey,result);if(this.cache.size>3)this.cache.delete(this.cache.keys().next().value);return result
 }
 page(rows,albums,filter,query,sort,index=0,limit=120,documentIds=null){const r=this.result(rows,albums,filter,query,sort,documentIds),total=r.length,pages=Math.max(1,Math.ceil(total/limit));index=Math.max(0,Math.min(pages-1,index));return {rows:r.slice(index*limit,(index+1)*limit),total,pages,index}}
 suggestions(kind,prefix='',limit=12){if(!this.ready)return [];const p=norm(prefix);return [...this.labels.values()].filter(x=>x.kind===kind&&norm(x.value).includes(p)).sort((a,b)=>b.count-a.count||a.value.localeCompare(b.value)).slice(0,limit)}
 facets(rows,albums,filter,documentIds=null){const r=this.result(rows,albums,filter,'','new',documentIds),counts={photos:0,videos:0,favorites:0,landscape:0,portrait:0,square:0};for(const p of r){counts[mediaMatches(p,'videos')?'videos':'photos']++;if(p.favorite)counts.favorites++;const o=orientation(p);if(o)counts[o]++}return counts}
}
export function recentSearches(rows,filter,name='Advanced search',now=Date.now()){
 const clean=validateFilter(filter),signature=JSON.stringify(clean);
 return [{filter:clean,name:String(name).slice(0,80),at:now},...(Array.isArray(rows)?rows:[]).filter(x=>{try{return JSON.stringify(validateFilter(x.filter))!==signature}catch{return false}})].slice(0,20)
}
