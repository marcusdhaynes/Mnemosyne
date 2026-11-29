from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();for(let i=0;i<3;i++){const f=new File(['fixture '+i],'Memory '+i+'.jpg',{type:'image/jpeg'}),id=await sha256(f);await ingest(db,{id,file:f,source:{label:'Camera',path:f.name},date:Date.UTC(2024,5,i===2?2:1),dateSource:'fixture',info:{kind:'photo',location:{latitude:41.81,longitude:-71.41}}});await edit(db,id,{tags:['person:Ann','person:Sam'],favorite:true})}db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsMemories').click()
    page.locator('#memoryStatus').get_by_text('suggested collections',exact=False).wait_for()
    assert 'Recorded date cluster' in page.locator('#memorySuggestions').inner_text()
    card=page.locator('.memory-card').filter(has_text='Recorded date cluster')
    page.once('dialog',lambda d:d.accept('Summer Memories'));card.get_by_role('button',name='Save as album').click()
    page.locator('#count').get_by_text('3 items',exact=True).wait_for()
    page.get_by_text('Summer Memories',exact=True).first.wait_for()
    result=page.evaluate("""async()=>{const {openLibrary,all,readCatalog}=await import('./db.js');const {createMemoryAlbum}=await import('./memory-collections.js');const db=await openLibrary(),photos=await all(db,'photos'),originals=await all(db,'originals'),albums=await all(db,'albums');let stale=false;try{await createMemoryAlbum(db,{revision:'stale',ids:[photos[0].id],name:'No'})}catch{stale=true}const after=await all(db,'albums');db.close();return {stale,originals:originals.length,albums:after.length,ok:photos.every(x=>x.favorite&&x.tags.length===2&&x.albums.includes(albums[0].id))}}""")
    assert result=={'stale':True,'originals':3,'albums':1,'ok':True}
    b.close();print('PASS automatic memories, atomic virtual album conversion, original preservation and stale revision rejection')
