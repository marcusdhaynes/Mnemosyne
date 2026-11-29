// Bounded, local-only image metadata extraction. No decoding of pixel data.
export const MAX_METADATA_BYTES=1024*1024;
const text=(a,start,len)=>String.fromCharCode(...a.subarray(start,start+Math.min(len,512))).replace(/\0.*$/s,'').trim();
const signature=(a,p,s)=>p>=0&&p+s.length<=a.length&&[...s].every((c,i)=>a[p+i]===c.charCodeAt(0));
const dim=x=>Number.isSafeInteger(x)&&x>0&&x<=1000000;
export function captureDate(value,offset){
 if(typeof value!=='string')return null;
 const m=/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
 if(!m)return null;
 const iso=m.slice(1,4).join('-')+'T'+m.slice(4).join(':'),utc=Date.parse(iso+'Z');
 if(!Number.isFinite(utc)||utc<0||new Date(utc).toISOString().slice(0,19)!==iso)return null;
 const tz=typeof offset==='string'&&/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(offset)?offset:null;
 const date=tz?Date.parse(iso+tz):utc;
 return Number.isFinite(date)&&date>=0?{date,dateSource:tz?'EXIF capture (offset)':'EXIF capture (timezone unknown)'}:null;
}
function tiff(a,includeLocation){
 if(a.length<8)return {};
 const le=signature(a,0,'II');if(!le&&!signature(a,0,'MM'))return {};
 const dv=new DataView(a.buffer,a.byteOffset,a.byteLength),ok=(p,n)=>Number.isSafeInteger(p)&&p>=0&&n>=0&&p+n<=a.length;
 const u16=p=>ok(p,2)?dv.getUint16(p,le):0,u32=p=>ok(p,4)?dv.getUint32(p,le):0;
 if(u16(2)!==42)return {};
 const visited=new Set();
 function ifd(p){
  const entries=new Map();if(!p||visited.has(p)||!ok(p,2))return entries;
  visited.add(p);const n=u16(p);if(n>512||!ok(p+2,n*12))return entries;
  for(let i=0;i<n;i++){const q=p+2+i*12,tag=u16(q),type=u16(q+2),count=u32(q+4),unit=({1:1,2:1,3:2,4:4,5:8})[type];
   if(!unit||!count||count>1024)continue;
   const bytes=count*unit,at=bytes<=4?q+8:u32(q+8);if(!ok(at,bytes))continue;
   if(type===2)entries.set(tag,text(a,at,count));
   else if(type===5&&count<=3){const values=[];for(let k=0;k<count;k++){const den=u32(at+k*8+4);values.push(den?u32(at+k*8)/den:NaN)}entries.set(tag,values)}
   else if(count===1)entries.set(tag,type===3?u16(at):type===4?u32(at):a[at]);
  }
  return entries;
 }
 const root=ifd(u32(4)),exif=ifd(root.get(0x8769)),out={};
 for(const [k,tag] of [['cameraMake',0x10f],['cameraModel',0x110]]){const v=root.get(tag);if(typeof v==='string'&&v)out[k]=v.slice(0,200)}
 const date=captureDate(exif.get(0x9003),exif.get(0x9011));if(date)Object.assign(out,date);
 const width=exif.get(0xa002)||root.get(0x100),height=exif.get(0xa003)||root.get(0x101);
 if(dim(width)&&dim(height))Object.assign(out,{width,height});
 const orientation=root.get(0x112);if(Number.isInteger(orientation)&&orientation>=1&&orientation<=8)out.orientation=orientation;
 if(includeLocation){
  const gps=ifd(root.get(0x8825));
  const coordinate=(parts,ref,positive,negative,max)=>{
   if(!Array.isArray(parts)||parts.length!==3||parts.some(v=>!Number.isFinite(v)||v<0)||parts[1]>=60||parts[2]>=60||![positive,negative].includes(ref))return null;
   const v=parts[0]+parts[1]/60+parts[2]/3600;return v<=max?(ref===negative?-v:v):null;
  };
  const latitude=coordinate(gps.get(2),gps.get(1),'N','S',90),longitude=coordinate(gps.get(4),gps.get(3),'E','W',180);
  if(latitude!==null&&longitude!==null)out.location={latitude,longitude};
 }
 return out;
}
export function parseImageMetadata(bytes,{includeLocation=false}={}){
 const a=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),dv=new DataView(a.buffer,a.byteOffset,a.byteLength);
 const u16=p=>dv.getUint16(p),u32=p=>dv.getUint32(p),le32=p=>dv.getUint32(p,true);
 let out={},width=0,height=0;
 try{
  if(a.length>=8&&(signature(a,0,'II')||signature(a,0,'MM')))return tiff(a,includeLocation);
  if(a.length>=2&&a[0]===255&&a[1]===216){
   for(let p=2;p+3<a.length;){
    if(a[p++]!==255)break;while(p<a.length&&a[p]===255)p++;
    const marker=a[p++];if(marker===0xda||marker===0xd9||p+2>a.length)break;
    if(marker===1||(marker>=0xd0&&marker<=0xd7))continue;
    const n=u16(p);if(n<2||p+n>a.length)break;
    if(marker===0xe1&&n>=8&&signature(a,p+2,'Exif\0\0'))Object.assign(out,tiff(a.subarray(p+8,p+n),includeLocation));
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&n>=8){height=u16(p+3);width=u16(p+5)}
    p+=n;
   }
  }else if(a.length>=24&&a[0]===137&&signature(a,1,'PNG\r\n\x1a\n')&&signature(a,12,'IHDR')){
   width=u32(16);height=u32(20);
   for(let p=8;p+12<=a.length;){const n=u32(p);if(n>a.length-p-12)break;if(signature(a,p+4,'eXIf'))Object.assign(out,tiff(a.subarray(p+8,p+8+n),includeLocation));p+=12+n}
  }else if(a.length>=12&&signature(a,0,'RIFF')&&signature(a,8,'WEBP')){
   for(let p=12;p+8<=a.length;){const n=le32(p+4),q=p+8;if(n>a.length-q)break;
    if(signature(a,p,'VP8X')&&n>=10){width=1+a[q+4]+a[q+5]*256+a[q+6]*65536;height=1+a[q+7]+a[q+8]*256+a[q+9]*65536}
    if(signature(a,p,'VP8L')&&n>=5&&a[q]===0x2f){const bits=le32(q+1);width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1}
    if(signature(a,p,'VP8 ')&&n>=10&&a[q+3]===0x9d&&a[q+4]===1&&a[q+5]===0x2a){width=dv.getUint16(q+6,true)&0x3fff;height=dv.getUint16(q+8,true)&0x3fff}
    if(signature(a,p,'EXIF'))Object.assign(out,tiff(a.subarray(q+(signature(a,q,'Exif\0\0')?6:0),q+n),includeLocation));
    p=q+n+(n%2);
   }
  }else if(a.length>=10&&(signature(a,0,'GIF87a')||signature(a,0,'GIF89a'))){width=dv.getUint16(6,true);height=dv.getUint16(8,true)}
 }catch{return {}}
 if(dim(width)&&dim(height))Object.assign(out,{width,height});
 return out;
}
export async function extractImageMetadata(file,options){
 try{return parseImageMetadata(new Uint8Array(await file.slice(0,MAX_METADATA_BYTES).arrayBuffer()),options)}catch{return {}}
}
export function optionalMetadata(info){
 const result={};for(const k of ['cameraMake','cameraModel'])if(typeof info?.[k]==='string'&&info[k].trim())result[k]=info[k].trim().slice(0,200);
 if(Number.isInteger(info?.orientation)&&info.orientation>=1&&info.orientation<=8)result.orientation=info.orientation;
 const loc=info?.location;if(loc&&Number.isFinite(loc.latitude)&&Number.isFinite(loc.longitude)&&Math.abs(loc.latitude)<=90&&Math.abs(loc.longitude)<=180)result.location={latitude:loc.latitude,longitude:loc.longitude};
 return result;
}
