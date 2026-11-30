from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
URL='http://127.0.0.1:8765'
password='long fixture password 2026'
with sync_playwright() as p, TemporaryDirectory() as tmp:
    b=p.chromium.launch()
    page=b.new_context(accept_downloads=True).new_page()
    page.goto(URL);page.get_by_text('Local library ready.').wait_for()
    media_id=page.evaluate("""async()=>{const d=await import('./db.js'),{sha256}=await import('./fingerprint.js'),{saveText}=await import('./document-text.js'),{JOURNAL_KEY}=await import('./catalog-journal.js');const db=await d.openLibrary(),file=new File(['private original bytes'],'Fixture.png',{type:'image/png'}),id=await sha256(file);await d.ingest(db,{id,file,source:{label:'Fixture',path:file.name},date:1,dateSource:'import',info:{kind:'photo',width:100,height:100}});const revision=(await d.get(db,'settings',JOURNAL_KEY)).head;await saveText(db,{id,revision,expected:null,text:'Receipt total 42',hidden:true});db.close();return id}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsBackup').click()
    page.locator('#backupRecognition').check();page.locator('#backupEncrypt').check()
    page.locator('#backupPassword').fill(password);page.locator('#backupConfirm').fill(password)
    with page.expect_download() as event: page.locator('#saveBackup').click()
    assert event.value.suggested_filename.endswith('.mnbenc')
    path=Path(tmp)/'private.mnbenc';event.value.save_as(str(path))
    data=path.read_bytes();assert data.startswith(b'MNBENC01') and b'Receipt total 42' not in data and b'private original bytes' not in data
    expect(page.locator('#backupPassword')).to_have_value('')
    fresh=b.new_context().new_page();fresh.goto(URL);fresh.get_by_text('Local library ready.').wait_for()
    fresh.locator('#navSettings').click();fresh.locator('#settingsBackup').click()
    fresh.locator('#backupPassword').fill('incorrect password 2026');fresh.locator('#backupFile').set_input_files(str(path))
    expect(fresh.locator('#backupStatus')).to_contain_text('authentication failed')
    assert fresh.evaluate("""async()=>{const d=await import('./db.js'),db=await d.openLibrary(),rows=await d.all(db,'photos');db.close();return rows.length}""")==0
    fresh.locator('#backupPassword').fill(password)
    fresh.once('dialog',lambda dialog:dialog.accept())
    fresh.locator('#backupFile').set_input_files(str(path))
    expect(fresh.locator('#backupStatus')).to_have_text('Restored 1 originals and 0 albums.')
    restored=fresh.evaluate("""async id=>{const d=await import('./db.js'),{sha256}=await import('./fingerprint.js'),{readText}=await import('./document-text.js');const db=await d.openLibrary(),r=await readText(db,id),original=await d.get(db,'originals',id);db.close();return {text:r.text,hidden:r.hidden,integrity:await sha256(original)===id}}""",media_id)
    assert restored=={'text':'Receipt total 42','hidden':True,'integrity':True},restored
    expect(fresh.locator('#backupPassword')).to_have_value('')
    b.close()
    print('PASS encrypted recognition archive UI, wrong password rejection, atomic restore and original digest')
