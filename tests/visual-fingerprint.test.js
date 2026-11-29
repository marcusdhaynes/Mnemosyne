import test from 'node:test';
import assert from 'node:assert/strict';
import {validFingerprint,fingerprintPixels,distance,similarPhotos,visualMetadata} from '../web/visual-fingerprint.js';

function pixels(reverse=false,shift=0,flat=false){
 const a=new Uint8Array(9*9*4);
 for(let y=0;y<9;y++)for(let x=0;x<9;x++){const i=(y*9+x)*4,v=flat?100:(reverse?220-x*20:30+x*20)+shift;a.set([v,v,v,255],i)}return a;
}
const a=fingerprintPixels(pixels()).visualFingerprint,b=fingerprintPixels(pixels(false,8)).visualFingerprint,c=fingerprintPixels(pixels(true)).visualFingerprint;
const photo=(id,f,extra={})=>({id,kind:'photo',trashed:false,visualFingerprint:f,...extra});
const checks=[
 ['128-bit hash',()=>validFingerprint(a)&&a.hash.length===32],
 ['brightness robust',()=>distance(a,b)===0],
 ['opposite gradient separated',()=>distance(a,c)===64],
 ['flat skipped',()=>fingerprintPixels(pixels(false,0,true)).visualStatus==='low-detail'],
 ['invalid hash',()=>distance(a,{...b,hash:'bad'})===Infinity],
 ['color safeguard',()=>similarPhotos(photo('a',a),[photo('b',{...a,mean:[255,255,255]})]).total===0],
 ['exact self excluded',()=>similarPhotos(photo('a',a),[photo('a',a),photo('b',b)]).total===1],
 ['trash and video excluded',()=>similarPhotos(photo('a',a),[photo('b',b,{trashed:true}),photo('c',b,{kind:'video'})]).total===0],
 ['pending counted',()=>similarPhotos(photo('a',a),[photo('b',null),photo('c',null,{visualStatus:'unavailable'})]).pending===1],
 ['strict distance',()=>similarPhotos(photo('a',a),[photo('b',b),photo('c',c)],8).matches[0].photo.id==='b'],
 ['bounded review and total',()=>{const r=similarPhotos(photo('a',a),Array.from({length:1000},(_,i)=>photo('p'+String(i).padStart(4,'0'),b)));return r.total===1000&&r.matches.length===100&&r.matches[0].photo.id==='p0000'}],
 ['backup fingerprint cloned',()=>{const x=visualMetadata({visualFingerprint:a});return x.visualFingerprint.hash===a.hash&&x.visualFingerprint.mean!==a.mean}],
 ['unsupported state retained',()=>visualMetadata({visualStatus:'unavailable'}).visualStatus==='unavailable'],
 ['invalid state stripped',()=>Object.keys(visualMetadata({visualStatus:'bad'})).length===0]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
