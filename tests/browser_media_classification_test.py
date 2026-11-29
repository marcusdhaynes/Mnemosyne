from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();for(const [i,name] of ['Screenshot_1.png','Receipt_2.png','IMG_3.jpg'].entries()){const f=new File(['fixture '+i],name,{type:'image/png'}),id=await sha256(f);await ingest(db,{id,file:f,source:{label:'Camera',path:name},date:1,dateSource:'fixture',info:{kind:'photo',width:1920,height:1080,...(i===2?{cameraMake:'Canon'}:{})}});await edit(db,id,{tags:['keep'],favorite:true})}db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsClassification').click()
    page.locator('#classificationStatus').get_by_text('records checked',exact=False).wait_for()
    screen=page.locator('.classification-card').filter(has_text='Possible screenshots')
    page.once('dialog',lambda d:d.accept());screen.get_by_role('button',name='Apply category tags').click()
    screen.get_by_text('1 matching · 0 without category tag',exact=True).wait_for()
    doc=page.locator('.classification-card').filter(has_text='Possible documents and scans')
    def approve(d):
        d.accept('Scanned Documents') if d.type=='prompt' else d.accept()
    page.on('dialog',approve);doc.get_by_role('button',name='Tag and create album').click()
    page.locator('#classificationDialog').wait_for(state='hidden')
    page.locator('#count').get_by_text('1 item',exact=True).wait_for()
    result=page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const {applyClassification}=await import('./media-classification.js');const db=await openLibrary(),rows=await all(db,'photos'),albums=await all(db,'albums'),originals=await all(db,'originals');let stale=false;try{await applyClassification(db,{revision:'stale',category:'photos',ids:[rows[0].id],albumName:'Never'})}catch{stale=true}db.close();return {stale,originals:originals.length,albums:albums.length,screen:rows.some(x=>x.name.startsWith('Screenshot')&&x.tags.includes('category:screenshots')),doc:rows.some(x=>x.name.startsWith('Receipt')&&x.tags.includes('category:documents')&&x.albums.includes(albums[0].id)),preserved:rows.every(x=>x.favorite&&x.tags.includes('keep'))}}""")
    assert result=={'stale':True,'originals':3,'albums':1,'screen':True,'doc':True,'preserved':True}
    b.close();print('PASS explainable classification, approved tagging and virtual album, stale guard and original preservation')
