from playwright.sync_api import sync_playwright, expect
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':1280,'height':900})
    page.add_init_script("""(()=>{window.thumbReads=0;const original=IDBObjectStore.prototype.get;IDBObjectStore.prototype.get=function(...args){if(this.name==='thumbs')window.thumbReads++;return original.apply(this,args)}})()""")
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest}=await import('./db.js'),{sha256}=await import('./fingerprint.js');const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');g.fillStyle='blue';g.fillRect(0,0,64,64);const thumb=await new Promise(r=>c.toBlob(r,'image/png')),file=new File([thumb],'cache.png',{type:'image/png'}),id=await sha256(file),db=await openLibrary();await ingest(db,{id,file,thumb,source:{label:'Fixture',path:file.name},date:1,dateSource:'import',info:{kind:'photo',width:64,height:64}});db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
    reads=page.evaluate('window.thumbReads')
    assert reads==1,reads
    for _ in range(4):
        # The desktop home dashboard intentionally hides the media filter bar.
        page.locator('#viewAll').click()
        page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
        expect(page.locator('[data-view=images]')).to_be_visible()
        page.locator('[data-view=images]').click()
        page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
        page.locator('[data-view=all]').click()
        page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
    assert page.evaluate('window.thumbReads')==reads
    assert page.locator('#grid article').count()==1
    b.close()
    print('PASS real IndexedDB thumbnail reads coalesced and reused across twelve view navigations')
