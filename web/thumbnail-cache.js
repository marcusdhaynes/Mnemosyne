// Cache compressed thumbnail blobs, never decoded images or original media.
export const THUMB_CACHE_BYTES=8*1024*1024,THUMB_CACHE_ENTRIES=256,THUMB_TTL=30000;
export class ThumbnailCache {
 constructor(load,{maxBytes=THUMB_CACHE_BYTES,maxEntries=THUMB_CACHE_ENTRIES,ttl=THUMB_TTL,clock=()=>performance.now()}={}){
  if(typeof load!=='function'||!Number.isSafeInteger(maxBytes)||maxBytes<0||!Number.isSafeInteger(maxEntries)||maxEntries<0||!Number.isFinite(ttl)||ttl<0)throw Error('Invalid thumbnail cache configuration');
  Object.assign(this,{load,maxBytes,maxEntries,ttl,clock});this.entries=new Map();this.pending=new Map();this.bytes=0;this.epoch=0;this.hits=0;this.reads=0;this.shared=0;this.evictions=0;
 }
 stats(){return {entries:this.entries.size,bytes:this.bytes,hits:this.hits,reads:this.reads,shared:this.shared,evictions:this.evictions,pending:this.pending.size}}
 remove(id){const old=this.entries.get(id);if(old){this.bytes-=old.blob.size;this.entries.delete(id)}}
 clear(){this.epoch++;this.entries.clear();this.pending.clear();this.bytes=0}
 set(id,blob){
  if(!(blob instanceof Blob)||!blob.size||blob.size>2*1024*1024||blob.size>this.maxBytes||!this.maxEntries||!['image/webp','image/jpeg','image/png'].includes(blob.type))return;
  this.remove(id);this.entries.set(id,{blob,at:this.clock()});this.bytes+=blob.size;
  while(this.bytes>this.maxBytes||this.entries.size>this.maxEntries){this.remove(this.entries.keys().next().value);this.evictions++}
 }
 async get(id){
  const old=this.entries.get(id);
  if(old){if(this.clock()-old.at<this.ttl){this.entries.delete(id);this.entries.set(id,old);this.hits++;return old.blob}this.remove(id)}
  const existing=this.pending.get(id);if(existing){this.shared++;return existing}
  const epoch=this.epoch;this.reads++;
  const job=Promise.resolve().then(()=>this.load(id)).then(blob=>{if(epoch!==this.epoch)return null;if(!(blob instanceof Blob)||!blob.size||blob.size>2*1024*1024||!['image/webp','image/jpeg','image/png'].includes(blob.type))return null;this.set(id,blob);return blob}).finally(()=>{if(this.pending.get(id)===job)this.pending.delete(id)});
  this.pending.set(id,job);return job;
 }
}
