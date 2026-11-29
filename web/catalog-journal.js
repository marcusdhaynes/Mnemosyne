export const JOURNAL_KEY='catalog-change-journal-v1';
export const MAX_BATCHES=64,MAX_IDS=4096;
export function appendChange(previous,token,ids){
 const clean=ids===null?null:[...new Set(ids)];
 const batch={from:previous?.head??null,to:token,ids:clean&&clean.length<=MAX_IDS?clean:null};
 let batches=[...(previous?.batches||[]),batch].slice(-MAX_BATCHES);
 let count=batches.reduce((n,b)=>n+(b.ids?.length||0),0);
 while(count>MAX_IDS&&batches.length>1){count-=batches[0].ids?.length||0;batches.shift()}
 return {head:token,batches};
}
export function changesSince(record,token){
 if(!record||!token)return null;
 if(record.head===token)return [];
 const start=record.batches.findIndex(b=>b.from===token);
 if(start<0)return null;
 let cursor=token;const ids=new Set();
 for(const b of record.batches.slice(start)){
  if(b.from!==cursor||b.ids===null)return null;
  for(const id of b.ids)ids.add(id);cursor=b.to;
 }
 return cursor===record.head?[...ids]:null;
}
export function mergeChanges(rows,changes){
 if(!changes.length)return rows;
 const next=new Map(rows.map(p=>[p.id,p]));
 for(const {id,photo} of changes){if(photo)next.set(id,photo);else next.delete(id)}
 return [...next.values()];
}
