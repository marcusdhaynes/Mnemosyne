from playwright.sync_api import sync_playwright
import base64
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    images=page.evaluate("""()=>{function make(n,reverse,type){const c=document.createElement('canvas');c.width=c.height=n;const x=c.getContext('2d'),g=x.createLinearGradient(0,0,n,0);g.addColorStop(0,reverse?'#dddddd':'#222222');g.addColorStop(1,reverse?'#222222':'#dddddd');x.fillStyle=g;x.fillRect(0,0,n,n);return c.toDataURL(type,.85).split(',')[1]}return [make(96,false,'image/png'),make(192,false,'image/jpeg'),make(96,true,'image/png')]}""")
    page.locator('#import').click()
    page.locator('#files').set_input_files([{'name':name,'mimeType':mime,'buffer':base64.b64decode(data)} for name,mime,data in zip(['base.png','resized.jpg','different.png'],['image/png','image/jpeg','image/png'],images)])
    page.get_by_text('Finished: 3 new, 0 duplicates, 0 failed.',exact=False).wait_for()
    def scan():
        page.locator('#navDuplicates').click();page.locator('#openVisualGroups').click();page.locator('#runGroups').click()
        page.locator('#groupStatus').get_by_text('1 groups · 3 indexed',exact=False).wait_for()
    scan()
    assert page.locator('#groupMembers button').count()==2
    assert 'resized.jpg' in page.locator('#groupMembers button').first.inner_text()
    assert page.locator('#visualGroupsDialog').evaluate('(e)=>e.scrollHeight<=e.clientHeight+1')
    page.locator('#markGroupReviewed').click();page.locator('#markGroupReviewed').get_by_text('Mark unreviewed').wait_for()
    page.locator('#closeGroups').click();page.reload();page.get_by_text('Local library ready.').wait_for()
    scan();assert 'Reviewed' in page.locator('#groupSelect option').first.inner_text()
    page.locator('#markGroupReviewed').click();page.locator('#markGroupReviewed').get_by_text('Mark reviewed',exact=True).wait_for()
    assert page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary(),rows=await all(db,'photos'),blobs=await all(db,'originals');db.close();return rows.length===3&&blobs.length===3&&rows.every(x=>!x.trashed)}""")
    b.close()
    print('PASS visual group review, reference ordering, persistent reviewed state, compact layout and original preservation')
