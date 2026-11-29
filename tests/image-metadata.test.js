import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImageMetadata,captureDate,optionalMetadata} from '../web/image-metadata.js';

function makeTiff(le=true){
 const a=new Uint8Array(512),v=new DataView(a.buffer),u16=(p,n)=>v.setUint16(p,n,le),u32=(p,n)=>v.setUint32(p,n,le),str=(p,s)=>{for(let i=0;i<s.length;i++)a[p+i]=s.charCodeAt(i)};
 str(0,le?'II':'MM');u16(2,42);u32(4,8);
 function entry(p,tag,type,count,value){u16(p,tag);u16(p+2,type);u32(p+4,count);if(type===3&&count===1)u16(p+8,value);else u32(p+8,value)}
 u16(8,5);entry(10,0x10f,2,6,200);entry(22,0x110,2,8,210);entry(34,0x112,3,1,6);entry(46,0x8769,4,1,80);entry(58,0x8825,4,1,140);str(200,'Canon\0');str(210,'EOS R50\0');
 u16(80,4);entry(82,0x9003,2,20,230);entry(94,0x9011,2,7,250);entry(106,0xa002,4,1,6000);entry(118,0xa003,4,1,4000);str(230,'2026:01:02 12:00:00\0');str(250,'+07:00\0');
 u16(140,4);entry(142,1,2,2,0);str(150,'S\0');entry(154,2,5,3,300);entry(166,3,2,2,0);str(174,'E\0');entry(178,4,5,3,324);
 for(const [p,n] of [[300,8],[308,30],[316,0],[324,115],[332,15],[340,0]]){u32(p,n);u32(p+4,1)}
 return a;
}
function jpeg(le=true){const t=makeTiff(le),a=new Uint8Array(2+4+6+t.length+11+2),v=new DataView(a.buffer);a.set([255,216,255,225],0);v.setUint16(4,8+t.length);a.set([69,120,105,102,0,0],6);a.set(t,12);a.set([255,192,0,9,8,15,160,23,112,0,0,255,217],12+t.length);return a}
const meta=parseImageMetadata(jpeg());
const checks=[
 ['little endian EXIF',()=>meta.cameraMake==='Canon'&&meta.cameraModel==='EOS R50'&&meta.orientation===6],
 ['big endian EXIF',()=>parseImageMetadata(jpeg(false)).cameraModel==='EOS R50'],
 ['capture offset',()=>meta.date===Date.parse('2026-01-02T05:00:00Z')&&meta.dateSource==='EXIF capture (offset)'],
 ['timezone unknown',()=>captureDate('2026:01:02 12:00:00',null).dateSource.includes('unknown')],
 ['invalid date',()=>captureDate('2026:02:30 12:00:00',null)===null],
 ['dimensions',()=>meta.width===6000&&meta.height===4000],
 ['GPS private by default',()=>!('location' in meta)],
 ['GPS opt in',()=>{const l=parseImageMetadata(jpeg(),{includeLocation:true}).location;return l.latitude===-8.5&&l.longitude===115.25}],
 ['truncated metadata safe',()=>Object.keys(parseImageMetadata(jpeg().slice(0,40))).length===0],
 ['invalid TIFF pointer safe',()=>{const a=makeTiff();new DataView(a.buffer).setUint32(4,999999,true);return Object.keys(parseImageMetadata(a)).length===0}],
 ['PNG dimensions',()=>{const a=new Uint8Array(24);a.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);const d=new DataView(a.buffer);d.setUint32(16,1920);d.setUint32(20,1080);return parseImageMetadata(a).width===1920&&parseImageMetadata(a).height===1080}],
 ['GIF dimensions',()=>parseImageMetadata(new Uint8Array([71,73,70,56,57,97,0,2,0,1])).width===512],
 ['unsupported safe',()=>Object.keys(parseImageMetadata(new Uint8Array([1,2,3]))).length===0],
 ['invalid location removed',()=>!optionalMetadata({location:{latitude:91,longitude:0}}).location],
 ['bounded optional fields',()=>optionalMetadata({cameraMake:'x'.repeat(500)}).cameraMake.length===200]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
