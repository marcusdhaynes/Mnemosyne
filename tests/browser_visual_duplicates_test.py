from playwright.sync_api import sync_playwright
import base64
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':1280,'height':900})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    images=page.evaluate("""()=>{function make(n,reverse,type){const c=document.createElement('canvas');c.width=c.height=n;const x=c.getContext('2d'),g=x.createLinearGradient(0,0,n,0);g.addColorStop(0,reverse?'#dddddd':'#222222');g.addColorStop(1,reverse?'#222222':'#dddddd');x.fillStyle=g;x.fillRect(0,0,n,n);return c.toDataURL(type,.85).split(',')[1]}return [make(96,false,'image/png'),make(192,false,'image/jpeg'),make(96,true,'image/png')]}""")
    page.locator('#import').click()
    page.locator('#files').set_input_files([{'name':name,'mimeType':mime,'buffer':base64.b64decode(data)} for name,mime,data in zip(['base.png','resized.jpg','different.png'],['image/png','image/jpeg','image/png'],images)])
    page.get_by_text('Finished: 3 new, 0 duplicates, 0 failed.',exact=False).wait_for()
    result=page.evaluate("""async()=>{const {openLibrary,all,backupSnapshot}=await import('./db.js');const {similarPhotos}=await import('./visual-fingerprint.js');const {encodeBackup,decodeBackup}=await import('./backup.js');const db=await openLibrary(),rows=await all(db,'photos'),anchor=rows.find(x=>x.name==='base.png'),r=similarPhotos(anchor,rows),restored=await decodeBackup(await encodeBackup(await backupSnapshot(db)));db.close();return {count:rows.length,match:r.matches.map(x=>x.photo.name),originals:restored.items.length,retained:restored.items.every(x=>x.photo.visualFingerprint)}}""")
    assert result=={'count':3,'match':['resized.jpg'],'originals':3,'retained':True}
    page.get_by_role('button',name='Open base.png').click()
    page.locator('#findSimilar').click()
    page.locator('#similarSummary').get_by_text('1 possible matches',exact=False).wait_for()
    page.locator('#similarList').get_by_role('button',name='resized.jpg',exact=False).click()
    page.locator('#photoTitle').get_by_text('resized.jpg',exact=True).wait_for()
    b.close()
    print('PASS visual matching resized and recompressed photo, distinct image rejection, review and backup preservation')
