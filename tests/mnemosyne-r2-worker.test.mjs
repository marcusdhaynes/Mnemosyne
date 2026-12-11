import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import worker,{MnemosyneR2Ledger,LIMITS} from '../infrastructure/mnemosyne-r2/worker.mjs';

const sha=(x)=>createHash('sha256').update(x).digest('hex');
const payload=Uint8Array.of(10,33,61), asset=sha(payload), owner='a'.repeat(64),other='c'.repeat(64),source='b'.repeat(64);
const on='reviewed-free-standard-v1';
function setup(){
 const db=new DatabaseSync(':memory:'), seen=new Map();
 const sql={exec(q,...args){if(/^SELECT/i.test(q))return {toArray:()=>db.prepare(q).all(...args)};if(!args.length){db.exec(q);return {toArray:()=>[]};}return db.prepare(q).run(...args);}};
 const ctx={storage:{sql,transactionSync(fn){db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}}};
 let puts=0,lookups=0,corrupt=false;
 const bucket={
  async put(k,bytes,o){puts++;assert.equal(o.onlyIf.get('If-None-Match'),'*');assert.equal(o.sha256,sha(bytes));assert.equal(o.storageClass,'Standard');
   if(!seen.has(k))seen.set(k,{size:bytes.length,checksums:{sha256:Uint8Array.from(Buffer.from(o.sha256,'hex')).buffer},storageClass:'Standard',customMetadata:o.customMetadata});},
  async head(k){lookups++;const v=seen.get(k);return corrupt?{...v,checksums:{}}:v;},
 };
 const env={MNEMOSYNE_R2_ENABLED:on,MNEMOSYNE_R2:bucket,MNEMOSYNE_R2_SOURCE_HMAC:'f'.repeat(64),
  MNEMOSYNE_RATE_LIMIT:{limit:async()=>({success:true})}};
 const init=()=>new MnemosyneR2Ledger(ctx,env);
 const ledger=init();
 env.MNEMOSYNE_LEDGER={getByName:()=>({fetch:(u,opts)=>ledger.fetch(new Request(u,opts))})};
 return {ledger,env,init,counts:()=>[puts,lookups],corrupt:()=>{corrupt=true;},exec:q=>db.exec(q),db,seen};
}
const incoming=(bytes=payload,extra={},secret=owner)=>new Request('https://mnemosyne-backup.fixture.workers.dev/mnemosyne-managed-backup/upload',{
 method:'POST',headers:{Authorization:'Bearer '+secret,'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/octet-stream',
 'X-Mnemosyne-Asset':asset,'X-Mnemosyne-Size':String(payload.length),...extra},body:bytes
});
test('R2 is off by default; wrong contents, absent edge source, and wrong origin never use R2',async()=>{
 const f=setup();
 assert.equal((await worker.fetch(incoming(),{...f.env,MNEMOSYNE_R2_ENABLED:'false'})).status,503);
 assert.equal((await worker.fetch(incoming(undefined,{Origin:'https://other.example'}),f.env)).status,404);
 assert.equal((await worker.fetch(incoming(undefined,{'CF-Connecting-IP':'','X-Forwarded-For':'192.0.2.9'}),f.env)).status,400);
 assert.equal((await worker.fetch(incoming(Uint8Array.of(9,9,9)),f.env)).status,400);
 assert.deepEqual(f.counts(),[0,0]);
});
test('verified SHA/size from a separate HEAD; stable across retry and isolated by installation',async()=>{
 const f=setup();
 const first=await (await worker.fetch(incoming(),f.env)).json();
 assert.equal(first.verified,true);assert.equal(first.sha256,asset);assert.equal(first.bytes,3);
 assert.deepEqual(await (await worker.fetch(incoming(),f.env)).json(),first);
 const separate=await (await worker.fetch(incoming(undefined,{},other),f.env)).json();
 assert.notEqual(separate.receipt,first.receipt);
 assert.deepEqual(f.counts(),[3,3]);assert.equal(f.seen.size,2);
 assert.equal(f.db.prepare('SELECT bytes FROM retained').get().bytes,6);
 f.corrupt();assert.equal((await worker.fetch(incoming(),f.env)).status,503);
 assert.deepEqual(f.counts(),[4,4]);assert.equal(f.db.prepare('SELECT bytes FROM retained').get().bytes,6);
});
test('bytes, daily and month caps fail closed before any R2 operation across durable re-instantiation',async()=>{
 const f=setup();
 f.exec('INSERT INTO retained VALUES(1,'+LIMITS.capacity+')');
 assert.equal((await worker.fetch(incoming(),f.env)).status,429);
 assert.deepEqual(f.counts(),[0,0]);
 f.exec('DELETE FROM retained; INSERT INTO usage_month VALUES(\''+new Date().toISOString().slice(0,7)+'\','+LIMITS.classA+',0)');
 assert.equal((await worker.fetch(incoming(),f.env)).status,429);
 f.exec('DELETE FROM usage_month; INSERT INTO usage_day VALUES(\''+new Date().toISOString().slice(0,10)+'\','+LIMITS.day+')');
 assert.equal((await worker.fetch(incoming(),f.env)).status,429);
 assert.deepEqual(f.counts(),[0,0]);
 assert.equal(f.init().reserve({device:owner,asset,source,size:3,now:Date.now()}),null);
});
test('UTC boundary charges both months before provider work',()=>{
 const f=setup(),when=Date.UTC(2026,11,1,0,0,25);
 assert.ok(f.ledger.reserve({device:owner,asset,source,size:3,now:when}));
 assert.deepEqual(f.db.prepare('SELECT month,a,b FROM usage_month ORDER BY month').all().map(r=>[r.month,r.a,r.b]),[['2026-11',1,1],['2026-12',1,1]]);
});
