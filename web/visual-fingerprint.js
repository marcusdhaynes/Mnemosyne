// Versioned, local 128-bit directional perceptual hash plus mean RGB.
export const VISUAL_VERSION=1,SCAN_LIMIT=50,REVIEW_LIMIT=100;
export function validFingerprint(f){
 return !!f&&f.version===VISUAL_VERSION&&typeof f.hash==='string'&&/^[0-9a-f]{32}$/.test(f.hash)&&Array.isArray(f.mean)&&f.mean.length===3&&f.mean.every(x=>Number.isInteger(x)&&x>=0&&x<=255)&&Number.isInteger(f.contrast)&&f.contrast>=12&&f.contrast<=255;
}
export function visualMetadata(info){
 if(validFingerprint(info?.visualFingerprint)){const f=info.visualFingerprint;return {visualFingerprint:{version:f.version,hash:f.hash,mean:[...f.mean],contrast:f.contrast}}}
 if(['low-detail','unavailable'].includes(info?.visualStatus))return {visualStatus:info.visualStatus};
 return {};
}
export function fingerprintPixels(rgba){
 if(!rgba||rgba.length!==9*9*4)throw Error('Expected 9 × 9 RGBA pixels');
 const gray=[],sum=[0,0,0];
 for(let i=0;i<81;i++){const p=i*4,alpha=rgba[p+3]/255,r=rgba[p]*alpha+255*(1-alpha),g=rgba[p+1]*alpha+255*(1-alpha),b=rgba[p+2]*alpha+255*(1-alpha);sum[0]+=r;sum[1]+=g;sum[2]+=b;gray.push(Math.round(.299*r+.587*g+.114*b))}
 const contrast=Math.max(...gray)-Math.min(...gray);if(contrast<12)return {visualStatus:'low-detail'};
 let bits='';for(let y=0;y<8;y++)for(let x=0;x<8;x++)bits+=gray[y*9+x]>gray[y*9+x+1]?'1':'0';
 for(let y=0;y<8;y++)for(let x=0;x<8;x++)bits+=gray[y*9+x]>gray[(y+1)*9+x]?'1':'0';
 let hash='';for(let p=0;p<128;p+=4)hash+=parseInt(bits.slice(p,p+4),2).toString(16);
 return {visualFingerprint:{version:VISUAL_VERSION,hash,mean:sum.map(n=>Math.round(n/81)),contrast}};
}
export async function extractVisual(blob){
 let bitmap;
 try{
  if(!blob)return {visualStatus:'unavailable'};
  bitmap=await createImageBitmap(blob,{resizeWidth:9,resizeHeight:9,resizeQuality:'high',imageOrientation:'from-image'});
  const canvas=document.createElement('canvas');canvas.width=canvas.height=9;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0,9,9);
  return fingerprintPixels(ctx.getImageData(0,0,9,9).data);
 }catch{return {visualStatus:'unavailable'}}finally{bitmap?.close()}
}
const pop=[0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4];
export function distance(a,b){
 if(!validFingerprint(a)||!validFingerprint(b))return Infinity;
 let n=0;for(let i=0;i<32;i++)n+=pop[parseInt(a.hash[i],16)^parseInt(b.hash[i],16)];return n;
}
export function eligible(p){return !!p&&!p.trashed&&p.kind!=='video'&&!validFingerprint(p.visualFingerprint)&&!['low-detail','unavailable'].includes(p.visualStatus)}
export function similarPhotos(anchor,photos,maxDistance=16){
 if(!validFingerprint(anchor?.visualFingerprint))return {matches:[],total:0,indexed:0,pending:0};
 if(![8,16,24].includes(maxDistance))throw Error('Invalid similarity threshold');
 const hits=[];let total=0,indexed=0,pending=0;
 const order=(a,b)=>a.distance-b.distance||a.color-b.color||a.photo.id.localeCompare(b.photo.id);
 for(const p of photos){
  if(p.id===anchor.id||p.trashed||p.kind==='video')continue;
  const f=p.visualFingerprint;
  if(!validFingerprint(f)){if(eligible(p))pending++;continue}
  indexed++;
  const color=Math.max(...f.mean.map((v,i)=>Math.abs(v-anchor.visualFingerprint.mean[i])));
  if(color>40)continue;
  const delta=distance(anchor.visualFingerprint,f);
  if(delta>maxDistance)continue;
  total++;hits.push({photo:p,distance:delta,color});
  if(hits.length>=REVIEW_LIMIT*2){hits.sort(order);hits.length=REVIEW_LIMIT}
 }
 hits.sort(order);return {matches:hits.slice(0,REVIEW_LIMIT),total,indexed,pending};
}
