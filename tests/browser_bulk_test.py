from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,put}=await import('./db.js');const db=await openLibrary();const t=db.transaction('photos','readwrite');for(let i=0;i<1000;i++)t.objectStore('photos').put({id:'bulk-'+i,name:'Bulk '+i,size:10,type:'image/png',date:123,imported:123,dateSource:'fixture',sources:[{label:'test',path:'photo'+i}],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:'photo'});await new Promise((r,j)=>{t.oncomplete=r;t.onabort=j;t.onerror=j});db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#selectMatches').click()
    page.locator('#selectedCount').get_by_text('1000 selected').wait_for()
    page.locator('#bulkAlbum').click();page.locator('#bulkAction').select_option('add-tags');page.locator('#bulkTags').fill('batch, travel')
    assert page.locator('#bulkDialog').evaluate('(e)=>e.scrollHeight<=e.clientHeight+1')
    page.locator('#bulkSave').click();page.locator('#bulkDialog').wait_for(state='hidden')
    page.get_by_text('1000 items updated.',exact=False).wait_for()
    page.reload();page.get_by_text('Local library ready.').wait_for()
    assert page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary();const rows=await all(db,'photos');db.close();return rows.length===1000&&rows.every(p=>p.tags.join(',')==='batch,travel')}""")
    page.locator('#bulkUndo').click();page.get_by_text('Undid changes to 1000 items.').wait_for()
    assert page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const db=await openLibrary();const rows=await all(db,'photos');db.close();return rows.length===1000&&rows.every(p=>!p.tags.length)}""")
    # A later edit must block the entire undo, not partially revert the batch.
    result=page.evaluate("""async()=>{const {openLibrary,all,bulkOrganize,undoBulk,edit}=await import('./db.js');const db=await openLibrary();const ids=(await all(db,'photos')).map(p=>p.id);await bulkOrganize(db,ids,{type:'favorite'},'conflict-test');await edit(db,ids[999],{tags:['later']});let rejected=false;try{await undoBulk(db,'conflict-test')}catch(e){rejected=true}const rows=await all(db,'photos');db.close();return rejected&&rows.every(p=>p.favorite)&&rows.some(p=>p.tags.includes('later'))}""")
    assert result
    b.close()
    print('PASS: mobile viewport 1000-item transaction, restart-persistent undo and atomic conflict rejection')
