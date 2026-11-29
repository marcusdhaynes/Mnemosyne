"""Actual browser-to-browser backup, verification and atomic restore acceptance."""
from playwright.sync_api import sync_playwright
import os
import tempfile

URL='http://127.0.0.1:8765'
with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
    browser=p.chromium.launch()
    source=browser.new_context(accept_downloads=True)
    page=source.new_page()
    page.goto(URL)
    page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest,put,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();const file=new File(['original photo bytes'],'memory.png',{type:'image/png'});const id=await sha256(file);await ingest(db,{id,file,source:{label:'Fixture',path:'memory.png'},thumb:new Blob(['thumbnail'],{type:'image/webp'}),date:123,dateSource:'import',info:{kind:'photo'}});await put(db,'albums',{id:'album-a',name:'Memories'});await edit(db,id,{albums:['album-a'],primary:'album-a',tags:['person:Alex'],favorite:true,trashed:true});db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsBackup').click()
    with page.expect_download() as event:
        page.locator('#saveBackup').click()
    path=os.path.join(tmp,'library.mnbweb')
    event.value.save_as(path)
    fresh=browser.new_context()
    restored=fresh.new_page()
    restored.goto(URL);restored.get_by_text('Local library ready.').wait_for()
    restored.locator('#navSettings').click();restored.locator('#settingsBackup').click()
    restored.locator('#backupFile').set_input_files(path)
    restored.get_by_text('Restored 1 originals and 1 albums.').wait_for()
    result=restored.evaluate("""async()=>{const {openLibrary,all,get}=await import('./db.js');const db=await openLibrary();const [photo]=await all(db,'photos');const blob=await get(db,'originals',photo.id);const thumb=await get(db,'thumbs',photo.id);const albums=await all(db,'albums');db.close();return {photo,bytes:await blob.text(),thumb:await thumb.text(),albums}}""")
    assert result['bytes']=='original photo bytes' and result['thumb']=='thumbnail'
    assert result['photo']['tags']==['person:Alex'] and result['photo']['primary']=='album-a'
    assert result['photo']['favorite'] and result['photo']['trashed']
    assert result['photo']['sources']==[{'label':'Fixture','path':'memory.png'}]
    assert result['albums']==[{'id':'album-a','name':'Memories'}]
    restored.locator('#backupFile').set_input_files(path)
    restored.get_by_text('Restore failed: Restore requires an empty library',exact=False).wait_for()
    assert restored.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary();return (await all(db,'photos')).length}""")==1
    third=browser.new_context().new_page();third.goto(URL);third.get_by_text('Local library ready.').wait_for()
    third.locator('#navSettings').click();third.locator('#settingsBackup').click()
    broken=os.path.join(tmp,'broken.mnbweb')
    with open(path,'rb') as f: data=f.read()
    with open(broken,'wb') as f: f.write(data[:-1]+bytes([data[-1]^1]))
    third.locator('#backupFile').set_input_files(broken)
    third.get_by_text('Restore failed: Thumbnail checksum mismatch',exact=False).wait_for()
    assert third.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary();return (await all(db,'photos')).length}""")==0
    browser.close()
    print('PASS: fresh browser restores verified originals, thumbnails, album membership, tags, flags and aliases; nonempty and corrupt restores rejected')
