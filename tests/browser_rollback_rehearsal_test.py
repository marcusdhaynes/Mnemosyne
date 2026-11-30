"""Rehearse actual archived browser revisions in disposable isolated browser profiles."""
from playwright.sync_api import sync_playwright
from hashlib import sha256
import json

URL='http://127.0.0.1:8765'
BASE='/rollback-fixtures/baseline/db.js'
PRIOR='/rollback-fixtures/prior/db.js'

with sync_playwright() as p:
    browser=p.chromium.launch()
    context=browser.new_context(service_workers='block')
    page=context.new_page()
    # Blank same-origin page; avoid automatically opening the current DB.
    page.goto(URL+'/rollback-fixtures/blank.html')
    legacy=page.evaluate("""async path=>{const d=await import(path),db=await d.openLibrary(),ids=[];for(const [name,type,body] of [['memory.png','image/png','original photo'],['clip.mp4','video/mp4','original video']]){const f=new File([body],name,{type}),id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');await d.ingest(db,{id,file:f,source:{label:'Legacy',path:name},thumb:new Blob(['preview'],{type:'image/png'}),date:123,dateSource:'import'});ids.push(id)}await d.put(db,'albums',{id:'a',name:'Legacy memories'});await d.addMembership(db,ids,'a');await d.edit(db,ids[0],{tags:['person:Alex'],favorite:true});await d.put(db,'settings','preserve','legacy-fixture');const rows=await d.all(db,'photos'),version=db.version;db.close();return {ids,rows,version}}""",BASE)
    assert legacy['version']==1 and all('kind' not in x for x in legacy['rows']),legacy
    upgraded=page.evaluate("""async()=>{const d=await import('/db.js'),{JOURNAL_KEY}=await import('/catalog-journal.js'),db=await d.openLibrary(),rows=await d.all(db,'photos'),settings=await d.get(db,'settings','legacy-fixture'),journal=await d.get(db,'settings',JOURNAL_KEY),version=db.version;db.close();return {rows,settings,journal,version}}""")
    assert upgraded['version']==2 and upgraded['settings']=='preserve' and upgraded['journal']['head']
    kinds={r['name']:r['kind'] for r in upgraded['rows']}
    assert kinds=={'memory.png':'photo','clip.mp4':'video'},kinds
    # The original schema-1 build must refuse an upgraded store, rather than erase it.
    refused=page.evaluate("""async path=>{const d=await import(path);try{const db=await d.openLibrary();db.close();return false}catch(e){return e.name==='VersionError'}}""",BASE)
    assert refused
    # Rollback to the known schema-2 revision; it must see exactly the same catalog.
    prior=page.evaluate("""async path=>{const d=await import(path),db=await d.openLibrary(),rows=await d.all(db,'photos'),albums=await d.all(db,'albums'),bytes=[];for(const r of rows){const b=await d.get(db,'originals',r.id);bytes.push([r.id,await b.text()])}const setting=await d.get(db,'settings','legacy-fixture');db.close();return {rows,albums,bytes,setting}}""",PRIOR)
    assert prior['rows']==upgraded['rows'] and prior['albums']==[{'id':'a','name':'Legacy memories'}] and prior['setting']=='preserve'
    assert dict(prior['bytes'])=={legacy['ids'][0]:'original photo',legacy['ids'][1]:'original video'}
    # Archive from upgraded catalog, restore with real earlier schema-2 backup reader.
    archive=page.evaluate("""async()=>{const d=await import('/db.js'),b=await import('/backup.js'),db=await d.openLibrary(),snapshot=await d.backupSnapshot(db),file=await b.encodeBackup(snapshot);db.close();return Array.from(new Uint8Array(await file.arrayBuffer()))}""")
    fresh=browser.new_context(service_workers='block').new_page()
    fresh.goto(URL+'/rollback-fixtures/blank.html')
    restored=fresh.evaluate("""async bytes=>{const d=await import('/rollback-fixtures/prior/db.js'),b=await import('/rollback-fixtures/prior/backup.js'),db=await d.openLibrary(),snapshot=await b.decodeBackup(new Blob([new Uint8Array(bytes)]));await d.restoreEmptyLibrary(db,snapshot);const rows=await d.all(db,'photos'),albums=await d.all(db,'albums'),originals=[];for(const r of rows){const blob=await d.get(db,'originals',r.id);originals.push([r.id,await blob.text()])}db.close();return {rows,albums,originals}}""",archive)
    assert restored['albums']==prior['albums'] and dict(restored['originals'])==dict(prior['bytes'])
    assert {r['name']:r['kind'] for r in restored['rows']}==kinds
    assert next(r for r in restored['rows'] if r['name']=='memory.png')['tags']==['person:Alex']
    assert all(r['primary']=='a' and r['albums']==['a'] for r in restored['rows'])
    browser.close()
    print('PASS actual baseline schema-1 to schema-2 upgrade, unsafe downgrade refusal, same-schema rollback and verified prior-version archive restore')
