from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':390,'height':844},accept_downloads=True)
    password='fixture private password'
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    def open_vault():
        page.locator('#navSettings').click();page.locator('#settingsVault').click()
    open_vault();page.locator('#vaultPassword').fill(password);page.locator('#vaultConfirm').fill(password);page.locator('#vaultUnlock').click()
    page.locator('#vaultUnlocked').wait_for()
    page.locator('#vaultFiles').set_input_files({'name':'private.png','mimeType':'image/png','buffer':b'private fixture bytes'})
    page.get_by_role('button',name='Download private private.png').wait_for()
    assert page.evaluate("""async()=>{const {openLibrary,all,get}=await import('./db.js');const {VAULT_KEY}=await import('./private-vault.js');const db=await openLibrary(),r=await get(db,'settings',VAULT_KEY),rows=await all(db,'photos'),blobs=await all(db,'originals');db.close();return rows.length===0&&blobs.length===0&&r.vault.items.length===1&&!JSON.stringify(r).includes('private.png')&&!JSON.stringify(r).includes('private fixture bytes')}""")
    with page.expect_download() as download:
        page.locator('#vaultExport').click()
    archive=download.value.path()
    page.locator('#vaultLock').click();page.locator('#vaultLocked').wait_for()
    assert page.get_by_role('button',name='Download private private.png').count()==0
    page.locator('#vaultPassword').fill('wrong password example');page.locator('#vaultUnlock').click();page.get_by_text('Incorrect password or damaged vault').wait_for()
    page.locator('#vaultPassword').fill(password);page.locator('#vaultUnlock').click();page.get_by_role('button',name='Download private private.png').wait_for()
    page.reload();page.get_by_text('Local library ready.').wait_for();open_vault();page.locator('#vaultLocked').wait_for()
    page.locator('#vaultPassword').fill(password);page.locator('#vaultUnlock').click();page.get_by_role('button',name='Download private private.png').wait_for()
    other=b.new_context(viewport={'width':390,'height':844}).new_page()
    other.goto('http://127.0.0.1:8765');other.get_by_text('Local library ready.').wait_for()
    other.locator('#navSettings').click();other.locator('#settingsVault').click();other.locator('#vaultPassword').fill(password);other.locator('#vaultBackupFile').set_input_files(str(archive))
    other.get_by_role('button',name='Download private private.png').wait_for()
    other.once('dialog',lambda d:d.accept())
    with other.expect_download() as restored:
        other.get_by_role('button',name='Download private private.png').click()
    assert restored.value.path().read_bytes()==b'private fixture bytes'
    b.close()
    print('PASS encrypted private vault, lock, wrong password rejection, public isolation, restart and authenticated backup recovery')
