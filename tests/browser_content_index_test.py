from playwright.sync_api import sync_playwright, expect
import time
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();for(const [i,color] of ['white','black'].entries()){const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,128,128);const f=new File([await new Promise(r=>c.toBlob(r,'image/png'))],color+'.png',{type:'image/png'}),id=await sha256(f);await ingest(db,{id,file:f,source:{label:'Fixture',path:f.name},date:i+1,dateSource:'fixture',info:{kind:'photo',width:128,height:128}})}db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsContent').click()
    expect(page.locator('#contentIndexStatus')).to_contain_text('2 pending')
    expect(page.locator('#contentAuto')).not_to_be_checked()
    page.locator('#contentAuto').check()
    page.locator('#contentClose').click()
    deadline=time.monotonic()+30
    while True:
        snapshot=page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const {contentInventory,planContent}=await import('./content-index.js');const db=await openLibrary(),rows=await all(db,'photos'),m=await contentInventory(db);db.close();return {keys:[...m.keys()],ids:rows.map(x=>x.id),counts:planContent(rows,m).counts}}""")
        if snapshot['counts']['analyzed']==2: break
        assert time.monotonic()<deadline,snapshot
        page.wait_for_timeout(250)
    assert set(snapshot['keys'])==set(snapshot['ids']),snapshot
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsContent').click()
    expect(page.locator('#contentAuto')).to_be_checked()
    page.locator('#contentIndexRefresh').click()
    expect(page.locator('#contentIndexStatus')).to_contain_text('2 analyzed · 0 pending')
    page.locator('#contentAuto').uncheck()
    page.locator('#contentBrowseLabel').select_option('bright');page.locator('#contentBrowse').click()
    expect(page.locator('#count')).to_have_text('1 item')
    expect(page.get_by_role('button',name='Open white.png',exact=True)).to_be_visible()
    r=page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const {readAuto}=await import('./content-index.js');const db=await openLibrary(),rows=await all(db,'photos'),o=await all(db,'originals'),enabled=await readAuto(db);db.close();return {unchanged:rows.every(x=>x.tags.length===0)&&o.length===2,enabled}}""")
    assert r=={'unchanged':True,'enabled':False}
    b.close();print('PASS persistent opt-in foreground indexing, cache restart, category browsing and original preservation')
