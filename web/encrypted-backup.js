// Versioned local-only encrypted wrapper around a complete MNBWEB01 archive.
// Fixed 1 MiB authenticated chunks, random per-archive salt and nonce prefix.
// Header and chunk ordinal are bound to every GCM tag.
export const ENCRYPTED_MAGIC='MNBENC01',CHUNK=1024*1024,HEADER=40,ITERATIONS=600000,MAX_PLAIN=512*1024*1024;
const TAG=16,encoder=new TextEncoder(),decoder=new TextDecoder();
const fail=()=>{throw Error('Invalid encrypted backup or unsupported format')};
const chunkCount=n=>Math.ceil(n/CHUNK);
export const MAX_ENCRYPTED=HEADER+MAX_PLAIN+TAG*chunkCount(MAX_PLAIN);
function passwordBytes(password){if(typeof password!=='string'||[...password].length<12||password.length>1024)throw Error('Use a password of 12–1024 characters');return encoder.encode(password)}
async function keyFor(password,salt){
 const bytes=passwordBytes(password);
 try{const material=await crypto.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveKey']);return await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}finally{bytes.fill(0)}
}
function parameters(header,index){
 const iv=new Uint8Array(12);iv.set(header.subarray(24,32));new DataView(iv.buffer).setUint32(8,index);
 const additionalData=new Uint8Array(HEADER+4);additionalData.set(header);new DataView(additionalData.buffer).setUint32(HEADER,index);
 return {name:'AES-GCM',iv,additionalData,tagLength:128};
}
function checkBlob(blob){if(!(blob instanceof Blob))fail()}
export async function isEncryptedBackup(blob){checkBlob(blob);return decoder.decode(await blob.slice(0,8).arrayBuffer())===ENCRYPTED_MAGIC}
export async function encryptBackup(blob,password,progress=()=>{}){
 checkBlob(blob);if(blob.size<76||blob.size>MAX_PLAIN)fail();
 if(decoder.decode(await blob.slice(0,8).arrayBuffer())!=='MNBWEB01')throw Error('Expected a verified-format Mnemosyne archive');
 const header=new Uint8Array(HEADER);header.set(encoder.encode(ENCRYPTED_MAGIC));crypto.getRandomValues(header.subarray(8,32));
 const view=new DataView(header.buffer);view.setUint32(32,blob.size);view.setUint32(36,ITERATIONS);
 const key=await keyFor(password,header.subarray(8,24)),parts=[header],total=chunkCount(blob.size);
 for(let i=0;i<total;i++){
  const bytes=new Uint8Array(await blob.slice(i*CHUNK,(i+1)*CHUNK).arrayBuffer());
  try{parts.push(await crypto.subtle.encrypt(parameters(header,i),key,bytes))}finally{bytes.fill(0)}
  progress(i+1,total);
 }
 return new Blob(parts,{type:'application/octet-stream'});
}
export async function decryptBackup(blob,password,progress=()=>{}){
 checkBlob(blob);if(blob.size<HEADER+76+TAG||blob.size>MAX_ENCRYPTED)fail();
 const header=new Uint8Array(await blob.slice(0,HEADER).arrayBuffer()),view=new DataView(header.buffer);
 const length=view.getUint32(32),total=chunkCount(length);
 if(decoder.decode(header.subarray(0,8))!==ENCRYPTED_MAGIC||view.getUint32(36)!==ITERATIONS||length<76||length>MAX_PLAIN||blob.size!==HEADER+length+TAG*total)fail();
 const key=await keyFor(password,header.subarray(8,24)),parts=[];
 let offset=HEADER;
 for(let i=0;i<total;i++){
  const size=Math.min(CHUNK,length-i*CHUNK)+TAG,cipher=await blob.slice(offset,offset+size).arrayBuffer();offset+=size;
  let plain;try{plain=await crypto.subtle.decrypt(parameters(header,i),key,cipher)}catch{throw Error('Wrong password or encrypted backup authentication failed')}
  parts.push(new Blob([plain]));new Uint8Array(plain).fill(0);progress(i+1,total);
 }
 const result=new Blob(parts,{type:'application/octet-stream'});
 if(decoder.decode(await result.slice(0,8).arrayBuffer())!=='MNBWEB01')fail();
 return result;
}
