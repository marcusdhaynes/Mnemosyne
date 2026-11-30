from playwright.sync_api import sync_playwright, expect
from tempfile import TemporaryDirectory
from pathlib import Path

URL='http://127.0.0.1:8765'
with sync_playwright() as p, TemporaryDirectory() as temp:
    b=p.chromium.launch()
    source=b.new_context(accept_downloads=True)
    page=source.new_page();page.goto(URL);page.get_by_text('Local library ready.').wait_for()
    id=page.evaluate("""async()=>{const d=await import('./db.js'),{sha256}=await import('./fingerprint.js'),{saveText}=await import('./document-text.js'),{saveFaces}=await import('./face-regions.js'),{commitSubjects}=await import('./subject-vision.js'),{JOURNAL_KEY}=await import('./catalog-journal.js');const db=await d.openLibrary(),file=new File(['original'],'Fixture.png',{type:'image/png'}),id=await sha256(file);await d.ingest(db,{id,file,source:{label:'Fixture',path:file.name},date:1,dateSource:'import',info:{kind:'photo',width:100,height:100}});const revision=(await d.get(db,'settings',JOURNAL_KEY)).head;await saveText(db,{id,revision,expected:null,text:'Receipt total 42',hidden:true});await saveFaces(db,{id,revision,expected:null,regions:[{id:'face1',name:'Alex',source:'manual',box:{x:.1,y:.1,width:.3,height:.3}}]});await commitSubjects(db,{id,revision,reset:null,labels:[{index:281,label:'tabby, tabby cat',category:'cats',confidence:.7}]});db.close();return id}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsBackup').click()
    expect(page.locator('#backupRecognition')).not_to_be_checked()
    page.locator('#backupRecognition').check()
    with page.expect_download() as dl: page.locator('#saveBackup').click()
    archive=str(Path(temp)/'recognition.mnbweb');dl.value.save_as(archive)
    fresh=b.new_context().new_page();fresh.goto(URL);fresh.get_by_text('Local library ready.').wait_for()
    fresh.locator('#navSettings').click();fresh.locator('#settingsBackup').click()
    fresh.once('dialog',lambda d:d.dismiss());fresh.locator('#backupFile').set_input_files(archive)
    expect(fresh.locator('#backupStatus')).to_have_text('Restore cancelled; library unchanged.')
    fresh.once('dialog',lambda d:d.accept());fresh.locator('#backupFile').set_input_files(archive)
    expect(fresh.locator('#backupStatus')).to_have_text('Restored 1 originals and 0 albums.')
    result=fresh.evaluate("""async id=>{const d=await import('./db.js'),{readText,findText}=await import('./document-text.js'),{readFaces}=await import('./face-regions.js'),{subjectInventory}=await import('./subject-vision.js'),{INDEX_PREFIX}=await import('./document-signatures.js'),{sha256}=await import('./fingerprint.js');const db=await d.openLibrary(),rows=await d.all(db,'photos'),text=await readText(db,id),faces=await readFaces(db,id),subjects=(await subjectInventory(db)).records.get(id),search=await findText(db,rows,{query:'receipt'}),sig=await d.get(db,'settings',INDEX_PREFIX+id),original=await d.get(db,'originals',id);db.close();return {text:text.text,hidden:text.hidden,name:faces.regions[0].name,subject:subjects.labels[0].category,excluded:search.ids.size===0&&!sig,original:await sha256(original)===id}}""",id)
    assert result=={'text':'Receipt total 42','hidden':True,'name':'Alex','subject':'cats','excluded':True,'original':True},result
    b.close()
    print('PASS opt-in private recognition archive, cancellation, verified original, hidden OCR exclusion, face and subject restoration')
