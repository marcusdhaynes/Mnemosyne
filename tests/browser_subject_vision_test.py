from playwright.sync_api import sync_playwright, expect
with sync_playwright() as p:
    b=p.chromium.launch();ctx=b.new_context(viewport={'width':390,'height':844},service_workers='block')
    external=[]
    def route_request(route):
        if route.request.url.startswith('http://127.0.0.1:8765/'): route.continue_()
        else: external.append(route.request.url);route.abort()
    ctx.route('**/*',route_request)
    page=ctx.new_page();page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    media_id=page.evaluate("""async()=>{const {openLibrary,ingest}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const blob=await(await fetch('./test-fixtures/mobilenet-cat.jpg')).blob(),f=new File([blob],'Cat fixture.jpg',{type:'image/jpeg'}),id=await sha256(f),bitmap=await createImageBitmap(f),db=await openLibrary();await ingest(db,{id,file:f,source:{label:'Fixture',path:f.name},date:1,dateSource:'fixture',info:{kind:'photo',width:bitmap.width,height:bitmap.height}});bitmap.close();db.close();return id}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsContent').click();page.locator('#subjectOpen').click()
    expect(page.locator('#subjectStatus')).to_contain_text('1 pending')
    page.once('dialog',lambda d:d.accept());page.locator('#subjectScan').click()
    expect(page.locator('#subjectStatus')).to_contain_text('Batch finished (1 new)',timeout=120000)
    result=page.evaluate("""async id=>{const {openLibrary,get}=await import('./db.js');const {SUBJECT_PREFIX}=await import('./subject-vision.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary(),r=await get(db,'settings',SUBJECT_PREFIX+id),original=await get(db,'originals',id),photo=await get(db,'photos',id);db.close();return {labels:r.labels,original:await sha256(original)===id,tags:photo.tags}}""",media_id)
    assert any(x['category']=='cats' for x in result['labels']),result
    assert result['original'] and result['tags']==[] and not external,(result,external)
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsContent').click();page.locator('#subjectOpen').click()
    expect(page.locator('#subjectStatus')).to_contain_text('1 processed · 0 pending')
    page.get_by_role('button',name='Cats · 1',exact=True).click()
    expect(page.get_by_role('button',name='Open Cat fixture.jpg',exact=True)).to_be_visible()
    b.close();print('PASS real local MobileNet cat classification, persistent subject collection, original digest and no external requests')
