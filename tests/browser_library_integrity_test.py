from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':390,'height':844},accept_downloads=True)
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();let ids=[];for(let i=0;i<3;i++){const file=new File(['original '+i],'photo'+i+'.png',{type:'image/png'}),id=await sha256(file);ids.push(id);await ingest(db,{id,file,source:{label:'fixture',path:file.name},date:i+1,dateSource:'fixture',info:{kind:'photo'}})}const t=db.transaction(['originals','thumbs'],'readwrite');t.objectStore('originals').put(new Blob(['modified 0']),ids[0]);t.objectStore('originals').delete(ids[1]);t.objectStore('thumbs').put(new Blob(['orphan']),'orphan');await new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=no});db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsIntegrity').click();page.locator('#startIntegrity').click()
    page.locator('#integrityStatus').get_by_text('Complete — issues found.',exact=False).wait_for()
    assert '1 verified · 3 issues' in page.locator('#integrityStatus').inner_text()
    for kind in ['digest-mismatch','missing-original','orphan-thumbnail']:
        assert kind+': 1' in page.locator('#integrityIssues').inner_text()
    with page.expect_download() as d: page.locator('#saveIntegrity').click()
    import json
    with open(d.value.path(),encoding='utf-8') as f: report=json.load(f)
    assert report['state']=='issues' and report['verified']==1 and report['issues']==3
    assert page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary(),p=await all(db,'photos'),o=await all(db,'originals'),t=await all(db,'thumbs');db.close();return p.length===3&&o.length===2&&t.length===1}""")
    b.close()
    print('PASS original integrity UI, JSON report, read-only corrupted catalog')
