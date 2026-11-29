from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();for(const [i,name] of ['Anchor.jpg','Shared.jpg','Unrelated.jpg'].entries()){const f=new File(['fixture '+i],name,{type:'image/jpeg'}),id=await sha256(f);await ingest(db,{id,file:f,source:{label:'Camera',path:name},date:Date.UTC(2025,0,i===2?10:1),dateSource:'fixture',info:{kind:'photo'}});await edit(db,id,{tags:[i===2?'person:Anna':'person:Ann']})}db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.get_by_role('button',name='Open Anchor.jpg',exact=True).click()
    page.locator('#findRelated').click();page.locator('#relatedMode').select_option('people')
    page.locator('#relatedStatus').get_by_text('1 related items',exact=False).wait_for()
    assert 'Shared.jpg' in page.locator('#relatedResults').inner_text()
    assert 'Unrelated.jpg' not in page.locator('#relatedResults').inner_text()
    page.locator('#relatedResults button').first.click()
    assert page.locator('#photoTitle').inner_text()=='Shared.jpg'
    page.locator('#findRelated').click();page.locator('#relatedClose').click()
    assert page.locator('#photoTitle').inner_text()=='Shared.jpg'
    b.close();print('PASS related media exact people, explanations, navigation and return')
