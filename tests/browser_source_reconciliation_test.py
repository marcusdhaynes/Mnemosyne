from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
with TemporaryDirectory() as tmp, sync_playwright() as p:
    root=Path(tmp)/'Camera';root.mkdir()
    (root/'first.png').write_bytes(b'known original')
    (root/'changed.png').write_bytes(b'old content')
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    page.evaluate("""async()=>{const {openLibrary,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary(),file=new File(['known original'],'first.png',{type:'image/png'}),id=await sha256(file);await ingest(db,{id,file,source:{label:'fixture',path:file.name},date:1,dateSource:'fixture',info:{kind:'photo'}});await edit(db,id,{tags:['keep'],favorite:true});db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    def open_sources():
        page.locator('#navSettings').click();page.locator('#settingsSources').click()
        page.locator('#sourcesStatus').get_by_text('Choose a tracked source',exact=False).wait_for()
    open_sources();page.locator('#sourceName').fill('Camera drive')
    page.locator('#trackedSourceFolder').set_input_files(str(root))
    page.locator('#sourcesStatus').get_by_text('Preview ready',exact=False).wait_for()
    assert 'Already cataloged files: 1' in page.locator('#sourceResults').inner_text()
    page.locator('#linkSourceScan').click();page.locator('#sourcesStatus').get_by_text('Inventory saved',exact=False).wait_for()
    page.reload();page.get_by_text('Local library ready.').wait_for()
    (root/'first.png').rename(root/'renamed.png');(root/'changed.png').write_bytes(b'new content');(root/'new.png').write_bytes(b'new file')
    open_sources();page.locator('#sourceProfile').select_option(index=1)
    page.once('dialog',lambda d:d.accept());page.locator('#trackedSourceFolder').set_input_files(str(root))
    page.locator('#sourcesStatus').get_by_text('Preview ready',exact=False).wait_for()
    text=page.locator('#sourceResults').inner_text()
    assert 'Possible moves / renames: 1' in text and 'Changed content at same path: 1' in text and 'first.png → renamed.png' in text
    page.locator('#linkSourceScan').click();page.locator('#sourcesStatus').get_by_text('Inventory saved',exact=False).wait_for()
    assert page.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js');const {sourceSnapshot}=await import('./source-reconciliation.js');const db=await openLibrary(),p=await all(db,'photos'),o=await all(db,'originals'),s=await sourceSnapshot(db);db.close();return p.length===1&&o.length===1&&p[0].tags.join()==='keep'&&p[0].favorite&&p[0].sources.some(x=>x.path==='first.png')&&p[0].sources.some(x=>x.path==='renamed.png')&&s.record.sources[0].entries.length===3}""")
    b.close();print('PASS source inventory persistence, exact move, modified file, no duplicate originals, metadata preservation')
