import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';

test('owner relay refuses unspecified or inaccessible roots and receipts outside the pinned folder',async t=>{
 const root='fixtureRoot123',destination='fixtureOwnerFolder',id='a'.repeat(64);
 let configuredRoot, canWrite=true, returnedParent=destination, handler, contacts=[];
 const oldFetch=globalThis.fetch;
 globalThis.Deno={serve:f=>{handler=f},env:{get:k=>({
   SUPABASE_URL:'https://backend.test',SUPABASE_SERVICE_ROLE_KEY:'fixture-service'
 })[k]}};
 t.after(()=>{globalThis.fetch=oldFetch;delete globalThis.Deno;});
 globalThis.fetch=async (target,opts={})=>{
  const u=new URL(target);
  contacts.push([u,opts]);
  if(u.hostname==='backend.test'&&u.pathname.endsWith('/mnemosyne_owner_drive_root_read'))return Response.json(configuredRoot??null);
  if(u.hostname==='backend.test')return Response.json({
    device_key:'fixture-code',client_id:'fixture-client',client_secret:'fixture-secret',
    owner_email:'owner@example.test',refresh_token:'fixture-refresh'
  });
  if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'fixture-access',expires_in:3600});
  if(u.pathname.endsWith('/about'))return Response.json({user:{permissionId:'fixtureOwner',emailAddress:'owner@example.test'}});
  if(u.pathname.endsWith('/'+root))return Response.json({
    id:root,mimeType:'application/vnd.google-apps.folder',trashed:false,capabilities:{canAddChildren:canWrite}
  });
  if(u.pathname.endsWith('/files')&&u.searchParams.has('q')){
   const q=u.searchParams.get('q');
   assert.equal(u.searchParams.get('supportsAllDrives'),'true');
   assert.equal(u.searchParams.get('includeItemsFromAllDrives'),'true');
   if(q.includes('mnemosyneOwnerMedia')){
    assert.ok(q.includes("'"+destination+"' in parents"));
    return Response.json({files:[{id:'fixtureFile',parents:[returnedParent],size:'4',sha256Checksum:id}]});
   }
   assert.ok(q.includes(' in parents'));
   return Response.json({files:[{id:q.includes(':'+media.batch)?destination:'fixtureSubfolder'}]});
  }
  throw new Error('Unexpected route or mutation');
 };
 const src=await readFile(new URL('../supabase/functions/mnemosyne-owner-backup/index.ts',import.meta.url),'utf8');
 const js=stripTypeScriptTypes(src);
 await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
 const post=body=>handler(new Request('https://backup.test/',{method:'POST',headers:{authorization:'Bearer fixture-code'},body:JSON.stringify(body)}));
 const media={action:'begin',id,size:4,name:'fixture.png',device:'11111111-1111-1111-1111-111111111111',batch:'202612081000'};
 let out=await post(media);
 assert.equal(out.status,502);
 assert.match((await out.json()).error,/select the existing Drive folder/);
 assert.ok(!contacts.some(([u])=>u.pathname.includes('/files')));
 configuredRoot=root;
 canWrite=false;
 out=await post({action:'status'});
 assert.equal(out.status,502);
 assert.match((await out.json()).error,/write access/);
 canWrite=true;
 out=await post({action:'status'});
 assert.equal((await out.json()).connected,true);
 out=await post(media);
 assert.equal((await out.json()).receipt.driveId,'fixtureFile');
 returnedParent='anotherFolder';
 out=await post(media);
 assert.equal(out.status,502);
 assert.match((await out.json()).error,/invalid checksum or backup folder/i);
});
