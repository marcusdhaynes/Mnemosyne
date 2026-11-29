from playwright.sync_api import sync_playwright
import time
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':1280,'height':720})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary}=await import('./db.js');const db=await openLibrary();const t=db.transaction('photos','readwrite'),s=t.objectStore('photos');for(let i=0;i<100000;i++)s.put({id:'large-'+String(i).padStart(6,'0'),name:'IMG_'+String(i).padStart(6,'0')+'.jpg',size:10,type:'image/jpeg',date:i,imported:123,dateSource:'fixture',sources:[{label:'fixture',path:'folder/'+i},{label:'copy',path:'other/'+i}],albums:[],primary:null,tags:i===54321?['unique-needle']:[],favorite:false,trashed:false,kind:'photo'});await new Promise((r,j)=>{t.oncomplete=r;t.onabort=j;t.onerror=j});db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for(timeout=90000)
    page.locator('#navSearch').click()
    t=time.monotonic();page.locator('#search').fill('unique-needle')
    page.locator('#count').get_by_text('1 item',exact=True).wait_for(timeout=15000)
    assert page.locator('#grid article').count()==1
    elapsed=(time.monotonic()-t)*1000
    page.locator('#navDuplicates').click()
    assert page.locator('#duplicateList button').count()<=10
    page.locator('#duplicatesOverview .list-pager button').last.click()
    assert page.locator('#duplicateList button').count()<=10
    assert page.locator('#duplicatesOverview').evaluate('(e)=>e.scrollHeight<=e.clientHeight+1')
    b.close()
    print('PASS 100000-record browser search and bounded duplicate DOM, search UI elapsed ms:',round(elapsed,1))
