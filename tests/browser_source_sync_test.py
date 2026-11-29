from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
with TemporaryDirectory() as tmp, sync_playwright() as p:
    root=Path(tmp)/'Camera';root.mkdir()
    (root/'a.png').write_bytes(b'known original')
    (root/'b.png').write_bytes(b'brand new original')
    (root/'c.png').write_bytes(b'brand new original')
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary(),file=new File(['known original'],'old.png',{type:'image/png'}),id=await sha256(file);await ingest(db,{id,file,source:{label:'fixture',path:file.name},date:1,dateSource:'fixture',info:{kind:'photo'}});await edit(db,id,{tags:['keep'],favorite:true});db.close()}""")
    # Exercise actual IDB commits and resume without relying on timing-sensitive UI cancellation.
    result=page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const {sourceSnapshot}=await import('./source-reconciliation.js');const {startSourceSync,commitSourceFile,finishSourceSync,readSync,synchronizeSource}=await import('./source-sync.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary(),files=[{path:'a.png',file:new File(['known original'],'a.png',{type:'image/png'})},{path:'b.png',file:new File(['brand new original'],'b.png',{type:'image/png'})},{path:'c.png',file:new File(['brand new original'],'c.png',{type:'image/png'})}],entries=await Promise.all(files.map(async x=>({path:x.path,id:await sha256(x.file),size:x.file.size}))),source={id:crypto.randomUUID(),name:'Camera',root:'Camera'},plan={source,entries,files},prepare=async()=>({info:{kind:'photo'},date:2,dateSource:'fixture'});let snap=await sourceSnapshot(db),job=await startSourceSync(db,snap,source,entries);let stale=false;try{await commitSourceFile(db,job.token,0,entries[0],new File(['wrong'],'a.png'))}catch{stale=true}job=await commitSourceFile(db,job.token,0,entries[0],files[0].file);await finishSourceSync(db,job.token,'paused');const persisted=(await readSync(db)).job;db.close();const reopened=await openLibrary(),final=await synchronizeSource(reopened,await sourceSnapshot(reopened),plan,prepare),rows=await all(reopened,'photos'),originals=await all(reopened,'originals'),history=await readSync(reopened);reopened.close();return {stale,persisted,final,rows,originalCount:originals.length,history}}""")
    assert result['stale'] and result['persisted']['cursor']==1
    assert result['final']['state']=='finished' and result['final']['attempt']==2
    assert result['final']['added']==1 and result['final']['linked']==2 and result['originalCount']==2
    assert len(result['history']['history'])==1 and result['history']['job'] is None
    assert any(x['tags']==['keep'] and x['favorite'] for x in result['rows'])
    page.reload();page.get_by_text('Local library ready.').wait_for()
    (root/'d.png').write_bytes(b'new on second scan')
    page.locator('#navSettings').click();page.locator('#settingsSources').click()
    page.locator('#sourcesStatus').get_by_text('Choose a tracked source',exact=False).wait_for()
    page.locator('#sourceProfile').select_option(index=1)
    page.once('dialog',lambda d:d.accept());page.locator('#trackedSourceFolder').set_input_files(str(root))
    page.locator('#sourcesStatus').get_by_text('Preview ready',exact=False).wait_for()
    page.once('dialog',lambda d:d.accept());page.locator('#syncSourceScan').click()
    page.locator('#sourcesStatus').get_by_text('Synchronization finished',exact=False).wait_for()
    assert '1 new' in page.locator('#sourcesStatus').inner_text() and '3 unchanged' in page.locator('#sourcesStatus').inner_text()
    page.locator('#sourceSyncHistory').click();page.locator('#sourcesStatus').get_by_text('2 synchronization records',exact=False).wait_for()
    assert page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary(),p=await all(db,'photos'),o=await all(db,'originals');db.close();return p.length===3&&o.length===3}""")
    b.close();print('PASS atomic sync, changed source rejection, durable resume, exact deduplication, UI incremental import and history')
