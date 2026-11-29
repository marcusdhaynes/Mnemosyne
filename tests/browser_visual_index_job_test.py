from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    result=page.evaluate("""async()=>{const {openLibrary,ingest,startVisualIndex,commitVisualIndex,get}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const {extractVisual}=await import('./visual-fingerprint.js');const db=await openLibrary(),ids=[];for(let i=0;i<12;i++){const c=document.createElement('canvas');c.width=64+i;c.height=64;const x=c.getContext('2d'),g=x.createLinearGradient(0,0,c.width,0);g.addColorStop(0,'#222');g.addColorStop(1,'#ddd');x.fillStyle=g;x.fillRect(0,0,c.width,c.height);const blob=await new Promise(r=>c.toBlob(r,'image/png')),file=new File([blob],'old-'+i+'.png',{type:'image/png'}),id=await sha256(file);ids.push(id);await ingest(db,{id,file,source:{label:'legacy',path:file.name},date:i+1,dateSource:'fixture',info:{kind:'photo'}})}await startVisualIndex(db,null,'old-session');const entries=[];for(const id of ids.slice(0,8))entries.push({id,meta:await extractVisual(await get(db,'originals',id))});const saved=await commitVisualIndex(db,'old-session',entries);db.close();return {indexed:saved.indexed,ids}}""")
    assert result['indexed']==8
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navDuplicates').click();page.locator('#scanVisual').get_by_text('Resume visual indexing').wait_for()
    page.once('dialog',lambda dialog:dialog.accept())
    page.locator('#scanVisual').click();page.get_by_text('Visual indexing finished.',exact=True).wait_for()
    data=page.evaluate("""async()=>{const {openLibrary,all,get,commitVisualIndex}=await import('./db.js');const {VISUAL_JOB_KEY}=await import('./visual-index-job.js');const db=await openLibrary(),rows=await all(db,'photos'),originals=await all(db,'originals'),job=await get(db,'settings',VISUAL_JOB_KEY);let fenced=false;try{await commitVisualIndex(db,'old-session',[{id:rows[0].id,meta:{visualStatus:'low-detail'}}])}catch{fenced=true}db.close();return {rows:rows.length,originals:originals.length,indexed:rows.filter(x=>x.visualFingerprint).length,newlyIndexed:job.indexed,state:job.state,fenced}}""")
    assert data=={'rows':12,'originals':12,'indexed':12,'newlyIndexed':4,'state':'finished','fenced':True}
    b.close()
    print('PASS continuous visual indexing, durable checkpoint recovery, stale session rejection and original preservation')
