export const PAGE_SIZE=120;
// Cache only the current query; keep page navigation from repeatedly sorting.
export class LibraryView {
  constructor(matches){this.matches=matches;this.cached=null;}
  page(rows,albums,view,query,sort,index=0,limit=PAGE_SIZE){
    if(!Number.isSafeInteger(limit)||limit<1||limit>PAGE_SIZE)throw new RangeError("Invalid page size");
    const old=this.cached;
    if(!old||old.rows!==rows||old.albums!==albums||old.view!==view||old.query!==query||old.sort!==sort){
      const result=rows.filter(row=>this.matches(row,view,query,albums));
      result.sort((a,b)=>((sort==='name'?a.name.localeCompare(b.name):sort==='old'?a.date-b.date:b.date-a.date)||a.id.localeCompare(b.id)));
      this.cached={rows,albums,view,query,sort,result};
    }
    const result=this.cached.result,total=result.length,pages=Math.max(1,Math.ceil(total/limit));
    index=Math.max(0,Math.min(pages-1,Number.isSafeInteger(index)?index:0));
    return {rows:result.slice(index*limit,(index+1)*limit),total,pages,index};
  }
  clear(){this.cached=null;}
}
// Active jobs from previous generations still count toward the global limit.
export class PreviewQueue {
  constructor(maxActive=4){if(!Number.isSafeInteger(maxActive)||maxActive<1)throw new RangeError('Invalid concurrency');this.maxActive=maxActive;this.active=0;this.pending=[];this.generation=0;this.paused=false;}
  reset(){this.generation++;this.pending.length=0;return this.generation;}
  enqueue(generation,load,accept){if(generation!==this.generation)return;this.pending.push({generation,load,accept});this.pump();}
  setPaused(value){this.paused=!!value;if(!this.paused)this.pump();}
  pump(){while(!this.paused&&this.active<this.maxActive&&this.pending.length){
    const job=this.pending.shift();if(job.generation!==this.generation)continue;
    this.active++;
    Promise.resolve().then(()=>job.generation===this.generation?job.load():null).then(value=>{
      if(job.generation===this.generation&&value!=null)job.accept(value);
    }).catch(()=>{}).finally(()=>{this.active--;this.pump();});
  }}
}
