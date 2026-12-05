from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page()
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    result=page.evaluate("""async()=>{const {openLibrary,startImport,commitImportBatch,finishImport,all,get,readCatalog}=await import('./db.js');const {IMPORT_KEY}=await import('./import-session.js');const {sha256}=await import('./fingerprint.js');let db=await openLibrary();const items=[];for(let i=0;i<9;i++){const file=new File(['unique '+i],'photo'+i+'.png',{type:'image/png'});items.push({id:await sha256(file),file,source:{label:'Selected media',path:file.name},date:1,dateSource:'fixture',info:{kind:'photo'}})}await startImport(db,null,{token:'old',label:'Selected media',resume:false,now:1});await commitImportBatch(db,'old',items.slice(0,8));db.close();db=await openLibrary();const old=await get(db,'settings',IMPORT_KEY);if(old.added!==8||old.state!=='running')throw Error('durable checkpoint');await startImport(db,'old',{token:'resume',label:'Selected media',resume:true,now:2});let stale=false;try{await commitImportBatch(db,'old',[items[8]])}catch(e){stale=true}if(!stale||(await all(db,'photos')).length!==8)throw Error('stale writer');await commitImportBatch(db,'resume',items.slice(0,8));await commitImportBatch(db,'resume',[items[8]]);const done=await finishImport(db,'resume','finished');const rows=await all(db,'photos'),blobs=await all(db,'originals');db.close();return {added:done.added,duplicates:done.duplicates,previousAdded:done.previousAdded,attempt:done.attempt,photos:rows.length,originals:blobs.length,aliases:rows.every(x=>x.sources.length===1)}}""")
    assert result=={'added':1,'duplicates':8,'previousAdded':8,'attempt':2,'photos':9,'originals':9,'aliases':True}
    # Exercise the real UI with an isolated synthetic Drive transport, never a real account.
    backup=b.new_page()
    backup.add_init_script("""(()=>{
      const network=window.fetch.bind(window);
      window.driveCalls=0;window.driveUploads=0;let pending=null;
      window.fetch=async(url,options={})=>{
        const u=new URL(String(url),location.href);
        if(!u.pathname.endsWith('/mnemosyne-owner-backup'))return network(url,options);
        const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
        if(!options.method||options.method==='GET')return json({configured:true});
        window.driveCalls++;
        if(options.method==='POST'){const body=JSON.parse(options.body);if(body.action==='status')return json({connected:true,account:'test-account'});if(body.action==='begin'){pending=body;return json({session:'fixture',chunk:262144})}}
        if(options.method==='PUT'&&pending){const data=await options.body.arrayBuffer(),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');if(hash!==pending.id)throw Error('Unexpected bytes');return json({receipt:{driveId:'fixture_'+(++window.driveUploads),verifiedAt:Date.now()}});}
        throw Error('Unexpected synthetic owner storage request');
      };
    })()""")
    backup.goto('http://127.0.0.1:8765');backup.get_by_text('Local library ready.').wait_for()
    backup.locator('#files').set_input_files([{'name':'memory.png','mimeType':'image/png','buffer':__import__('base64').b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==')},{'name':'voice.opus','mimeType':'audio/opus','buffer':b'synthetic voice recording'}])
    backup.get_by_text('audio files queued for backup',exact=False).wait_for()
    assert backup.evaluate('window.driveCalls')==0
    backup.locator('#driveTicker').click()
    backup.locator('#driveOwnerSettings summary').click()
    backup.locator('#driveDeviceKey').fill('a'*43)
    backup.locator('#driveConnect').click()
    backup.get_by_text('Centralized owner storage · connected',exact=True).wait_for()
    assert backup.evaluate('window.driveUploads')==0
    backup.locator('#driveEnable').click()
    backup.get_by_text('2 verified · 0 pending / failed').wait_for()
    assert backup.locator('#driveReceiptRows a').count()==2
    assert backup.evaluate('window.driveUploads')==2
    backup.locator('#driveDebug').uncheck()
    assert backup.locator('#driveTicker').is_hidden()
    backup.close()
    b.close()
    print('PASS durable import checkpoint, resumed rehash deduplication and stale writer rejection')
