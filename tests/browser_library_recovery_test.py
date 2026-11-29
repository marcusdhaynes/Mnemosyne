from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':390,'height':844},accept_downloads=True)
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();let ids=[];for(let i=0;i<3;i++){const file=new File(['original '+i],'photo'+i+'.png',{type:'image/png'}),id=await sha256(file);ids.push(id);await ingest(db,{id,file,source:{label:'fixture',path:file.name},date:i+1,dateSource:'fixture',info:{kind:'photo'}});await edit(db,id,{tags:['keep'],favorite:true,trashed:i===1})}const t=db.transaction('originals','readwrite');t.objectStore('originals').put(new Blob(['modified 0']),ids[0]);t.objectStore('originals').delete(ids[1]);await new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=no});window.fixtureIds=ids;db.close()}""")
    before=page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary(),p=await all(db,'photos');db.close();return p}""")
    page.locator('#navSettings').click();page.locator('#settingsRecovery').click()
    page.locator('#recoveryFiles').set_input_files([{'name':f'candidate{i}.png','mimeType':'image/png','buffer':f'original {i}'.encode()} for i in range(3)]+[{'name':'photo0.png','mimeType':'image/png','buffer':b'wrong content'}])
    page.locator('#recoveryStatus').get_by_text('2 exact recovery matches',exact=False).wait_for()
    page.once('dialog',lambda d:d.accept());page.locator('#applyRecovery').click()
    page.locator('#recoveryStatus').get_by_text('2 restored',exact=False).wait_for()
    page.locator('#recoveryStatus').get_by_text('Recovery finished.',exact=False).wait_for()
    after=page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const {quarantineKeys,quarantineItem,restoreCandidate}=await import('./library-recovery.js');const {integrityInventory,integrityItem,scanIntegrity}=await import('./library-integrity.js');const db=await openLibrary(),photos=await all(db,'photos'),keys=await quarantineKeys(db),old=await quarantineItem(db,keys[0]),report=await scanIntegrity({inventory:()=>integrityInventory(db),read:id=>integrityItem(db,id)}),healthy=await restoreCandidate(db,window.fixtureIds[0],new Blob(['original 0']),{allowDamaged:true});db.close();return {photos,keys,old:await old.blob.text(),report,healthy}}""")
    assert before==after['photos']
    assert len(after['keys'])==1 and after['old']=='modified 0'
    assert after['report']['state']=='clean' and after['report']['verified']==3
    assert after['healthy']['status']=='already-healthy'
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsRecovery').click();page.locator('#showQuarantine').click()
    page.locator('#recoveryStatus').get_by_text('1 retained damaged originals',exact=False).wait_for()
    with page.expect_download() as d: page.locator('#recoveryMatches button').click()
    with open(d.value.path(),'rb') as f: assert f.read()==b'modified 0'
    b.close()
    print('PASS exact original recovery, metadata preservation, healthy no-op, retained quarantine and reload')
