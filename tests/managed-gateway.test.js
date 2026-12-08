import {test} from 'node:test';
import assert from 'node:assert/strict';
import gateway from '../infrastructure/managed-backup/gateway.js';
const hex=n=>n.repeat(64), encode=new TextEncoder(), ingress=hex('a'), sourceKey=hex('b'), asset=hex('c');
const hexDecode=v=>Uint8Array.from(v.match(/../g),n=>parseInt(n,16));
test('trusted ingress signs its own daily source binding, never caller values',async(t)=>{
 const env={MNEMOSYNE_MANAGED_INGRESS_HMAC:ingress,MNEMOSYNE_MANAGED_SOURCE_HMAC:sourceKey,MNEMOSYNE_RATE_LIMIT:{limit:async()=>({success:true})}};
 const signed=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{signed.push([url,opts]);return Response.json({offset:0,chunkBytes:4194304});});
 const headers=new Headers({'CF-Connecting-IP':'192.0.2.33','Authorization':'Bearer '+hex('d'),'X-Mnemosyne-Asset':asset,'X-Mnemosyne-Size':'14',
    'X-Mnemosyne-Ingress-Source':'forged','X-Mnemosyne-Ingress-Signature':'forged','X-Forwarded-For':'fake'});
 const req=()=>new Request('https://backup.somniel.com/mnemosyne-managed-backup/start',{method:'POST',headers});
 assert.equal((await gateway.fetch(req(),env)).status,200);
 const [,opts]=signed[0], h=opts.headers;
 assert.match(h.get('X-Mnemosyne-Ingress-Source'),/^[a-f0-9]{64}$/);
 assert.equal(h.has('CF-Connecting-IP'),false);assert.equal(h.has('X-Forwarded-For'),false);
 const k=await crypto.subtle.importKey('raw',hexDecode(ingress),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 assert.equal(await crypto.subtle.verify('HMAC',k,hexDecode(h.get('X-Mnemosyne-Ingress-Signature')),
    encode.encode([h.get('X-Mnemosyne-Ingress-Time'),h.get('X-Mnemosyne-Ingress-Source'),'start',asset].join('\n'))),true);
 assert.equal((await gateway.fetch(req(),{...env,MNEMOSYNE_RATE_LIMIT:{limit:async()=>({success:false})}})).status,429);
 assert.equal(signed.length,1);
 assert.equal((await gateway.fetch(req(),{})).status,503);
});
