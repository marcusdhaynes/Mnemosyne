from playwright.sync_api import sync_playwright, expect
with sync_playwright() as p:
    b=p.chromium.launch()
    context=b.new_context(viewport={'width':390,'height':844},service_workers='block')
    external=[]
    def route_request(route):
        if route.request.url.startswith('http://127.0.0.1:8765/'):
            route.continue_()
        else:
            external.append(route.request.url);route.abort()
    context.route('**/*',route_request)
    page=context.new_page();page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    media_id=page.evaluate("""async()=>{const {openLibrary,ingest}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const c=document.createElement('canvas');c.width=1000;c.height=400;const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,1000,400);ctx.fillStyle='black';ctx.font='60px sans-serif';ctx.fillText('RECEIPT',50,100);ctx.fillText('TOTAL 42.00',50,220);const f=new File([await new Promise(r=>c.toBlob(r,'image/png'))],'OCR fixture.png',{type:'image/png'}),id=await sha256(f),db=await openLibrary();await ingest(db,{id,file:f,source:{label:'Fixture',path:f.name},date:1,dateSource:'fixture',info:{kind:'photo',width:1000,height:400}});db.close();return id}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsText').click()
    expect(page.locator('#ocrStatus')).to_contain_text('1 pending')
    page.once('dialog',lambda d:d.accept());page.locator('#ocrScan').click()
    expect(page.locator('#ocrStatus')).to_contain_text('Batch finished (1 new)',timeout=120000)
    page.locator('#textQuery').fill('receipt');page.locator('#textPreview').click();expect(page.locator('#textSearchStatus')).to_contain_text('1 matching images')
    result=page.evaluate("""async id=>{const {openLibrary,get}=await import('./db.js');const {readText}=await import('./document-text.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary(),r=await readText(db,id),original=await get(db,'originals',id);db.close();return {text:r.text,kind:r.kind,source:r.source,unchanged:await sha256(original)===id}}""",media_id)
    assert 'RECEIPT' in result['text'].upper() and '42.00' in result['text'],result
    assert result['kind']=='receipt' and result['source']=='ocr-eng-v1' and result['unchanged'],result
    assert not external,external
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsText').click();expect(page.locator('#ocrStatus')).to_contain_text('1 recorded · 0 pending')
    b.close();print('PASS actual local English WASM OCR, text retrieval, original digest, restart and no external requests')
