from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    result=page.evaluate("""async()=>{const {openLibrary,ingest,edit,all,put}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const {analyzeStorage,maintainThumbnail,removeOrphanThumbnails}=await import('./storage-management.js');const {QUARANTINE}=await import('./library-recovery.js');const db=await openLibrary();const make=async(name,text,thumb)=>{const f=new File([text],name,{type:'image/png'}),id=await sha256(f);await ingest(db,{id,file:f,source:{label:'A',path:name},thumb,date:1,dateSource:'fixture',info:{kind:'photo'}});return id};const thumb=n=>new Blob([new Uint8Array(n)],{type:'image/png'});const a=await make('a.png','alpha',thumb(100)),bb=await make('b.png','beta',null),c=await make('c.png','gamma',thumb(90));await edit(db,a,{tags:['keep'],favorite:true,sources:[{label:'A',path:'a.png'},{label:'B',path:'alias.png'}]});await put(db,'originals',new Blob(['xxxxx']),c);await put(db,'thumbs',thumb(30),'orphan');await put(db,'settings',{blob:new Blob(['retained'])},QUARANTINE+'fixture');const before=await analyzeStorage(db),photos=await all(db,'photos'),originals=await Promise.all((await all(db,'originals')).map(x=>x.text()));const compact=await maintainThumbnail(db,a,async()=>thumb(20),{compact:true}),repair=await maintainThumbnail(db,bb,async()=>thumb(25)),corrupt=await maintainThumbnail(db,c,async()=>thumb(10),{compact:true}),orphan=await removeOrphanThumbnails(db),after=await analyzeStorage(db),same=JSON.stringify(photos)===JSON.stringify(await all(db,'photos'))&&JSON.stringify(originals)===JSON.stringify(await Promise.all((await all(db,'originals')).map(x=>x.text())));db.close();return {before,after,compact,repair,corrupt,orphan,same}}""")
    assert result['before']['originalBytes']==14 and result['before']['thumbnailBytes']==220
    assert result['before']['estimatedAvoidedBytes']==5 and result['before']['quarantineBytes']==8
    assert result['compact']=={'status':'compact','saved':80}
    assert result['repair']['status']=='regenerate' and result['corrupt']['status']=='unverified-original'
    assert result['orphan']=={'removed':1,'saved':30} and result['after']['thumbnailBytes']==135
    assert result['same'] and result['after']['originalBytes']==14 and result['after']['quarantineBytes']==8
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsStorage').click()
    page.locator('#storageStatus').get_by_text('Storage analysis ready.',exact=True).wait_for()
    assert 'Stored originals: 14 B' in page.locator('#storageDetails').inner_text()
    assert 'Thumbnail cache: 135 B' in page.locator('#storageDetails').inner_text()
    assert 'B · 1 unique media' in page.locator('#storageSources').inner_text()
    page.locator('#repairCache').click();page.locator('#storageStatus').get_by_text('Finished',exact=False).wait_for()
    b.close();print('PASS measured storage, safe compaction, missing thumbnail repair, corrupt-original guard, orphan cleanup and UI')
