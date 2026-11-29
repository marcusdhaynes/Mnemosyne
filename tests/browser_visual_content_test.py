from playwright.sync_api import sync_playwright, expect
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    media_id=page.evaluate("""async()=>{const {openLibrary,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,128,128);const blob=await new Promise(r=>c.toBlob(r,'image/png')),f=new File([blob],'Fixture.png',{type:'image/png'}),id=await sha256(f),db=await openLibrary();await ingest(db,{id,file:f,source:{label:'Fixture',path:f.name},date:1,dateSource:'fixture',info:{kind:'photo',width:128,height:128}});await edit(db,id,{tags:['keep'],favorite:true});db.close();return id}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsContent').click();page.locator('#contentScan').click()
    expect(page.locator('#contentStatus')).to_contain_text('1 new')
    expect(page.locator('#contentResults')).to_contain_text('Bright composition')
    row=page.locator('#contentResults p').filter(has_text='Fixture.png — Bright composition')
    page.once('dialog',lambda d:d.accept());row.get_by_role('button',name='Apply visual tag').click()
    expect(page.locator('#contentStatus')).to_have_text('Visual tag added.')
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsContent').click();page.locator('#contentScan').click()
    expect(page.locator('#contentStatus')).to_contain_text('0 new · 1 cached')
    r=page.evaluate("""async id=>{const {openLibrary,get,all}=await import('./db.js');const {readContent,applyContentLabel}=await import('./visual-content.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary(),row=await get(db,'photos',id),original=await get(db,'originals',id),content=await readContent(db,id);let stale=false;try{await applyContentLabel(db,id,'smooth','stale')}catch{stale=true}const ok=await sha256(original)===id&&row.favorite&&row.tags.includes('keep')&&row.tags.includes('visual:bright')&&content.labels.some(x=>x.id==='bright');db.close();return {ok,stale}}""",media_id)
    assert r=={'ok':True,'stale':True}
    b.close();print('PASS local pixel analysis, original digest, approved visual label and restart cache')
