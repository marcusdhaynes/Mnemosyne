// Private media is stored separately from the public catalog. No plaintext
// metadata, thumbnails, passwords or keys are written to persistent storage.
export const VAULT_KEY='private-media-vault-v1',ITERATIONS=600000,MAX_FILE=8*1024*1024,MAX_CIPHER=32*1024*1024,MAX_ITEMS=500,MAX_BACKUP=45*1024*1024;
const hex=(a)=>Array.from(a,x=>x.toString(16).padStart(2,'0')).join('');
const unhex=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16));
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const idOk=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
const hexOk=(s,n)=>typeof s==='string'&&s.length===n*2&&/^[a-f0-9]+$/.test(s);
const encode=a=>{let str='';for(let i=0;i<a.length;i+=8192)str+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(str)};
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
function cipherSize(s){
 if(typeof s!=='string'||!s.length||s.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))throw Error('Invalid encrypted data');
 return s.length/4*3-(s.endsWith('==')?2:s.endsWith('=')?1:0);
}
const exactKeys=(v,keys)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function validateVault(v){
 if(!exactKeys(v,['version','iterations','id','salt','check','items'])||v.version!==1||v.iterations!==ITERATIONS||!idOk(v.id)||!hexOk(v.salt,16)||!exactKeys(v.check,['iv','data'])||!hexOk(v.check.iv,12)||!Array.isArray(v.items)||v.items.length>MAX_ITEMS)throw Error('Invalid vault header');
 if(cipherSize(v.check.data)!==32)throw Error('Invalid vault verifier');
 const ids=new Set(),ivs=new Set([v.check.iv]);let total=0;
 for(const x of v.items){
  if(!exactKeys(x,['id','iv','data'])||!idOk(x.id)||ids.has(x.id)||!hexOk(x.iv,12)||ivs.has(x.iv))throw Error('Invalid or duplicate encrypted entry');
  const n=cipherSize(x.data);
  if(n<20||n>MAX_FILE+8192+20)throw Error('Invalid encrypted entry size');
  total+=n;if(total>MAX_CIPHER)throw Error('Vault capacity exceeded');
  ids.add(x.id);ivs.add(x.iv);
 }
 return {items:v.items.length,cipherBytes:total};
}
async function derive(password,salt){
 if(typeof password!=='string'||password.length<12||password.length>1024)throw Error('Use a password of 12–1,024 characters');
 const bytes=new TextEncoder().encode(password);
 try{
  const material=await crypto.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveKey']);
  return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations:ITERATIONS},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 }finally{bytes.fill(0)}
}
const aad=(vaultId,id)=>new TextEncoder().encode('Mnemosyne private vault v1:'+vaultId+':'+id);
async function seal(key,vaultId,id,bytes){
 const iv=random(12),encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(vaultId,id),tagLength:128},key,bytes);
 return {iv:hex(iv),data:encode(new Uint8Array(encrypted))};
}
async function open(key,vaultId,id,record){
 return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unhex(record.iv),additionalData:aad(vaultId,id),tagLength:128},key,decode(record.data)));
}
export async function createVault(password){
 const id=hex(random(16)),salt=hex(random(16)),key=await derive(password,salt);
 const check=await seal(key,id,'check',new TextEncoder().encode('MNEMOSYNE-VAULT!'));
 const vault={version:1,iterations:ITERATIONS,id,salt,check,items:[]};validateVault(vault);return {vault,key};
}
export async function unlockVault(vault,password){
 validateVault(vault);const key=await derive(password,vault.salt);
 let bytes;
 try{bytes=await open(key,vault.id,'check',vault.check);if(new TextDecoder().decode(bytes)!=='MNEMOSYNE-VAULT!')throw Error('Invalid verifier')}
 catch{throw Error('Incorrect password or damaged vault')}finally{bytes?.fill(0)}
 return key;
}
export async function encryptMedia(vault,key,file){
 validateVault(vault);
 if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_FILE||typeof file.name!=='string'||!file.name||file.name.length>1024||typeof file.type!=='string'||file.type.length>255)throw Error('Select a media file up to 8 MiB');
 if(!/^(image|video)\//i.test(file.type))throw Error('Only image and video media are supported');
 const meta=new TextEncoder().encode(JSON.stringify({name:file.name,type:file.type,size:file.size}));
 if(meta.length>8192)throw Error('File metadata too large');
 const bytes=new Uint8Array(4+meta.length+file.size);new DataView(bytes.buffer).setUint32(0,meta.length);bytes.set(meta,4);
 const original=new Uint8Array(await file.arrayBuffer());bytes.set(original,4+meta.length);original.fill(0);
 const id=hex(random(16));
 try{const item={id,...await seal(key,vault.id,id,bytes)};validateVault({...vault,items:[...vault.items,item]});return item}finally{bytes.fill(0)}
}
function mediaHeader(bytes){
 if(bytes.length<5)throw Error('Invalid encrypted media');
 const n=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0);
 if(n<2||n>8192||n>bytes.length-4)throw Error('Invalid encrypted metadata');
 const meta=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(4,4+n)));
 if(!meta||typeof meta.name!=='string'||!meta.name||meta.name.length>1024||typeof meta.type!=='string'||meta.type.length>255||!/^(image|video)\//i.test(meta.type)||!Number.isSafeInteger(meta.size)||meta.size<1||meta.size>MAX_FILE||meta.size!==bytes.length-4-n)throw Error('Invalid media metadata');
 return {meta,offset:4+n};
}
export async function mediaInfo(vault,key,item){
 const bytes=await open(key,vault.id,item.id,item);
 try{return mediaHeader(bytes).meta}finally{bytes.fill(0)}
}
export async function decryptMedia(vault,key,item){
 const bytes=await open(key,vault.id,item.id,item);
 try{const {meta,offset}=mediaHeader(bytes);return {meta,blob:new Blob([bytes.subarray(offset)],{type:meta.type})}}finally{bytes.fill(0)}
}
export function serializeVault(vault){validateVault(vault);return JSON.stringify(vault)}
export async function readVaultBackup(file){
 if(!file||file.size>MAX_BACKUP)throw Error('Vault backup exceeds 45 MiB');
 const v=JSON.parse(await file.text());validateVault(v);return v;
}
export async function verifyVault(vault,key){
 validateVault(vault);for(const item of vault.items)await mediaInfo(vault,key,item);
}
