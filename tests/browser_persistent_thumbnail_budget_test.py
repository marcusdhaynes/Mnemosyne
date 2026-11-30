from playwright.sync_api import sync_playwright, expect
URL='http://127.0.0.1:8765'
with sync_playwright() as p:
    browser=p.chromium.launch();page=browser.new_page(viewport={'width':1280,'height':900})
    page.goto(URL);page.get_by_text('Local library ready.').wait_for()
    media_id=page.evaluate("""async()=>{const d=await import('./db.js'),{sha256}=await import('./fingerprint.js'),{ACCESS_PREFIX}=await import('./persistent-thumbnail-budget.js');const db=await d.openLibrary(),canvas=document.createElement('canvas');canvas.width=canvas.height=64;const g=canvas.getContext('2d');g.fillStyle='red';g.fillRect(0,0,64,64);const thumb=await new Promise(r=>canvas.toBlob(r,'image/png')),file=new File([thumb],'Evicted.png',{type:'image/png'}),id=await sha256(file);await d.ingest(db,{id,file,thumb,source:{label:'Fixture',path:file.name},date:1,dateSource:'import',info:{kind:'photo',width:64,height:64}});const big=new Blob([new Uint8Array(2*1024*1024)],{type:'image/png'});for(let i=0;i<17;i++){const key='fixture-cache-'+String(i).padStart(2,'0');await d.put(db,'thumbs',big,key);await d.put(db,'settings',i+1,ACCESS_PREFIX+key)}db.close();return id}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
    page.locator('#navSettings').click();page.locator('#settingsStorage').click()
    expect(page.locator('#storageStatus')).to_have_text('Storage analysis ready.')
    expect(page.locator('#thumbnailBudget')).to_have_value('0')
    page.locator('#thumbnailBudget').select_option('32')
    page.once('dialog',lambda d:d.accept());page.locator('#saveThumbnailBudget').click()
    expect(page.locator('#storageStatus')).to_contain_text('Budget applied · 2 thumbnails evicted')
    result=page.evaluate("""async id=>{const d=await import('./db.js'),{sha256}=await import('./fingerprint.js'),{readBudget}=await import('./persistent-thumbnail-budget.js');const db=await d.openLibrary(),original=await d.get(db,'originals',id),thumb=await d.get(db,'thumbs',id),old=await d.get(db,'thumbs','fixture-cache-00'),recent=await d.get(db,'thumbs','fixture-cache-16'),all=await d.all(db,'thumbs'),budget=await readBudget(db);db.close();return {original:await sha256(original)===id,evicted:!thumb&&!old,recent:!!recent,bytes:all.reduce((n,b)=>n+b.size,0),budget}}""",media_id)
    assert result=={'original':True,'evicted':True,'recent':True,'bytes':32*1024*1024,'budget':32},result
    page.locator('#closeStorage').click()
    page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
    assert page.evaluate("""async id=>{const d=await import('./db.js'),db=await d.openLibrary(),thumb=await d.get(db,'thumbs',id);db.close();return !thumb}""",media_id)
    browser.close()
    print('PASS persistent thumbnail budget, LRU eviction, original digest preservation and memory-only regeneration across restart')
