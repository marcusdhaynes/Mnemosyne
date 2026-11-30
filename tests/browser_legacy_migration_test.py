from playwright.sync_api import sync_playwright, expect
URL='http://127.0.0.1:8765'
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page()
    page.goto(URL);page.get_by_text('Local library ready.').wait_for()
    page.locator('#navSettings').click();page.locator('#settingsBackup').click()
    page.get_by_text('Recover an older Mnemosyne library',exact=True).click()
    page.locator('#legacyPreview').click()
    expect(page.locator('#legacyReport')).to_contain_text('No pre-replacement library found')
    before=page.evaluate("""async()=>{const d=await import('/rollback-fixtures/pre-replacement/db.js'),{sha256}=await import('/fingerprint.js');const original=new Blob(['legacy original'],{type:'image/png'}),hash=await sha256(original),photo={id:'a',name:'old.png',kind:'image',size:original.size,type:'image/png',takenAt:1,importedAt:2,hash,favorite:true,deletedAt:null,folder:'folder',tags:['legacy'],people:['Alex'],albumIds:['album']};await d.put('albums',{id:'album',name:'Family',createdAt:1});await d.savePhoto(photo,original,null);await d.savePhoto({...photo,id:'b',name:'copy.png',favorite:false,deletedAt:3},original,null);return await d.all('photos')}""")
    page.locator('#legacyPreview').click()
    expect(page.locator('#legacyReport')).to_contain_text('2 old records → 1 unique originals')
    page.once('dialog',lambda d:d.accept());page.locator('#legacyMigrate').click()
    expect(page.locator('#legacyReport')).to_have_text('Legacy library restored. Original legacy database preserved.')
    result=page.evaluate("""async()=>{const legacy=await import('/rollback-fixtures/pre-replacement/db.js'),d=await import('/db.js'),{sha256}=await import('/fingerprint.js');const db=await d.openLibrary(),rows=await d.all(db,'photos'),albums=await d.all(db,'albums'),r=rows[0],original=await d.get(db,'originals',r.id);db.close();return {legacy:await legacy.all('photos'),rows,albums,integrity:await sha256(original)===r.id}}""")
    assert result['legacy']==before and len(result['rows'])==1 and result['integrity']
    assert result['rows'][0]['tags']==['legacy','person:Alex'] and result['rows'][0]['albums']==['album'] and not result['rows'][0]['trashed']
    assert len(result['rows'][0]['sources'])==2
    page.locator('#legacyPreview').click();expect(page.locator('#legacyReport')).to_contain_text('2 old records')
    page.once('dialog',lambda d:d.accept());page.locator('#legacyMigrate').click()
    expect(page.locator('#legacyReport')).to_contain_text('Restore requires an empty library')
    b.close()
    print('PASS actual pre-replacement database recovery, exact deduplication, original preservation and nonempty refusal')
