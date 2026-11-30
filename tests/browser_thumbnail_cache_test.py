from playwright.sync_api import sync_playwright, expect
import base64
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=')
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':1280,'height':900})
    page.add_init_script("""(()=>{window.thumbReads=0;const original=IDBObjectStore.prototype.get;IDBObjectStore.prototype.get=function(...args){if(this.name==='thumbs')window.thumbReads++;return original.apply(this,args)}})()""")
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.locator('#import').click();page.locator('#files').set_input_files({'name':'cache.png','mimeType':'image/png','buffer':PNG})
    page.get_by_text('Finished: 1 new, 0 duplicates, 0 failed.',exact=False).wait_for()
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
    reads=page.evaluate('window.thumbReads')
    assert reads==1,reads
    for _ in range(4):
        page.locator('[data-view=images]').click()
        page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
        page.locator('[data-view=all]').click()
        page.wait_for_function("document.querySelector('#grid img.thumb')?.naturalWidth>0")
    assert page.evaluate('window.thumbReads')==reads
    assert page.locator('#grid article').count()==1
    b.close()
    print('PASS real IndexedDB thumbnail reads coalesced and reused across eight view navigations')
