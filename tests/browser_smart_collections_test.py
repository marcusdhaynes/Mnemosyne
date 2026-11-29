from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,put,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();for(let i=0;i<3;i++){const file=new File(['original '+i],'photo'+i+'.png',{type:'image/png'}),id=await sha256(file);await ingest(db,{id,file,source:{label:'test',path:'Travel/'+file.name},date:123,dateSource:'fixture',info:{kind:'photo'}});await edit(db,id,{tags:i===0?['trip']:[],favorite:i===0})}db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#smartViewAll').click();page.locator('#newSmart').click()
    page.locator('#smartName').fill('Travel favorites');page.locator('#smartQuery').fill('Travel');page.locator('#smartTags').fill('trip');page.locator('#smartFavorite').select_option('favorite')
    page.locator('#smartMatchCount').get_by_text('1 matching items').wait_for()
    assert page.locator('#smartEditor').evaluate('(e)=>e.scrollHeight<=e.clientHeight+1')
    page.locator('#saveSmart').click();page.get_by_text('Smart album saved.',exact=False).wait_for()
    assert page.locator('#grid article').count()==1
    page.locator('#selectMatches').click();page.locator('#bulkAlbum').click();page.locator('#bulkAction').select_option('unfavorite');page.locator('#bulkSave').click()
    page.get_by_text('1 items updated.',exact=False).wait_for()
    assert page.locator('#grid article').count()==0
    page.locator('#bulkUndo').click();page.get_by_text('Undid changes to 1 items.').wait_for()
    assert page.locator('#grid article').count()==1
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#smartViewAll').click();page.get_by_role('button',name='Open smart album Travel favorites').click()
    assert page.locator('#grid article').count()==1
    assert page.evaluate("""async()=>{const {openLibrary,backupSnapshot}=await import('./db.js');const {encodeBackup,decodeBackup}=await import('./backup.js');const db=await openLibrary();const snap=await backupSnapshot(db),restored=await decodeBackup(await encodeBackup(snap));db.close();return restored.items.length===3&&restored.smartCollections[0].name==='Travel favorites'}""")
    page.locator('#editCurrentAlbum').click();page.once('dialog',lambda x:x.accept());page.locator('#deleteSmart').click();page.get_by_text('Smart album deleted;',exact=False).wait_for()
    assert page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary();const photos=await all(db,'photos'),originals=await all(db,'originals');db.close();return photos.length===3&&originals.length===3}""")
    b.close()
    print('PASS smart album live membership, undo, reload, backup definitions and non-destructive deletion')
