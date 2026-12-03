import test from 'node:test';
import assert from 'node:assert/strict';
import {createBusinessDrive,segment,stamp,ROOT_NAME} from '../server/business-drive.mjs';

function setup(email='business@example.com') {
  let files=[],writes=0;
  const fetchImpl=async(url,opts)=>{
    const u=new URL(url);
    const result=(data)=>({ok:true,json:async()=>data});
    if(u.pathname.endsWith('/about')) return result({user:{emailAddress:email}});
    if(u.pathname.endsWith('/files/root-id')) return result({id:'root-id',name:ROOT_NAME,mimeType:'application/vnd.google-apps.folder',ownedByMe:true,shared:false,trashed:false});
    if(opts.method==='POST') {
      const body=JSON.parse(opts.body);
      const f={...body,id:'folder-'+(++writes),shared:false};
      files.push(f);return result(f);
    }
    const query=u.searchParams.get('q');
    const key=query.match(/value='([a-f0-9]+)'/)[1];
    const parent=query.match(/^'([^']+)' in parents/)[1];
    return result({files:files.filter(f=>f.parents[0]===parent&&f.appProperties.mnemosyneKey===key)});
  };
  const config={getAccessToken:async()=>'test-token',expectedOwner:'business@example.com',rootId:'root-id',approved:true,fetchImpl};
  return {config,drive:createBusinessDrive(config),files,writes:()=>writes};
}
const request={accountId:'account1',deviceId:'device1',deviceName:'Somniel Synchreaua',deviceModel:'iPhone 18',sessionId:'session1',startedAt:new Date('2026-12-03T14:23:00Z'),timeZone:'America/New_York',customerFolders:['Camera Roll','Family'],consent:true};
test('timestamp and safe segments',()=>{
  assert.equal(stamp(request.startedAt,request.timeZone),'202612030923');
  assert.equal(segment('a/b'),'a_b');
  assert.throws(()=>segment('..'));
});
test('provider approval required',()=>assert.throws(()=>createBusinessDrive({...setup().config,approved:false}),/approval/));
test('refuses wrong account before writes',async()=>{
  const s=setup('personal@example.com');
  await assert.rejects(s.drive.ensureBackupPath(request),/Wrong Google Drive account/);
  assert.equal(s.writes(),0);
});
test('refuses missing consent',async()=>{
  const s=setup();
  await assert.rejects(s.drive.ensureBackupPath({...request,consent:false}),/consent/);
  assert.equal(s.writes(),0);
});
test('exact hierarchy, repeat and cross-account isolation',async()=>{
  const s=setup();
  const first=await s.drive.ensureBackupPath(request);
  assert.deepEqual(s.files.map(x=>x.name),['Somniel Synchreaua [iPhone 18]','[202612030923]','Camera Roll','Family']);
  assert.deepEqual(await s.drive.ensureBackupPath(request),first);
  assert.equal(s.writes(),4);
  const other=await s.drive.ensureBackupPath({...request,accountId:'account2'});
  assert.notEqual(other.deviceFolderId,first.deviceFolderId);
  const next=await s.drive.ensureBackupPath({...request,sessionId:'session2'});
  assert.equal(next.deviceFolderId,first.deviceFolderId);
  assert.notEqual(next.sessionFolderId,first.sessionFolderId);
});
