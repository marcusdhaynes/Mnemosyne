from playwright.sync_api import sync_playwright
import base64, os
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=')
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox']); page=b.new_page(viewport={'width':390,'height':844}); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
 page.locator('#import').click(); page.locator('#files').set_input_files([{'name':'first.png','mimeType':'image/png','buffer':PNG},{'name':'copy.png','mimeType':'image/png','buffer':PNG}]);page.get_by_text('Finished: 1 new, 1 duplicates, 0 failed.',exact=False).wait_for()
 assert page.locator('#grid article').count()==1
 for name in ['Amal','Amal and Marcus']:
  page.locator('#newAlbum').click();page.locator('#albumName').fill(name);page.locator('#saveAlbum').click();page.locator('#albums button').filter(has_text=name).first.wait_for()
 page.get_by_role('button',name='Open first.png').click();page.locator('#membership input').nth(0).check();page.locator('#membership input').nth(1).check();page.locator('#savePhoto').click();page.locator('#albums button').nth(0).click();assert page.locator('#grid article').count()==1;page.locator('#albums button').nth(1).click();assert page.locator('#grid article').count()==1
 assert page.evaluate('''async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('iris-library-v1');q.onsuccess=()=>r(q.result);q.onerror=j});return await new Promise(r=>{const q=db.transaction('originals').objectStore('originals').count();q.onsuccess=()=>r(q.result)})}''')==1
 page.reload();page.get_by_text('Local library ready.').wait_for();assert page.locator('#grid article').count()==1
 page.get_by_role('button',name='Open first.png').click();page.locator('#trashPhoto').click();page.get_by_text('Nothing here yet.').wait_for();page.locator('[data-view=trash]').click();page.get_by_role('button',name='Open first.png').click();page.locator('#trashPhoto').click();page.locator('[data-view=all]').click();page.get_by_role('button',name='Open first.png').wait_for()
 page.get_by_role('button',name='Open first.png').click();page.locator('#trashPhoto').click();page.locator('[data-view=trash]').click();page.get_by_role('button',name='Open first.png').click();page.on('dialog',lambda d:d.accept());page.locator('#purgePhoto').click();page.get_by_text('0 unique originals',exact=False).wait_for();assert not errors,errors
 print('PASS: duplicate import, multi-album references, one original, persistence, trash, restore, deletion');b.close()
