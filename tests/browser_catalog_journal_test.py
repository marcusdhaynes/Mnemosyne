from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page()
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    result=page.evaluate("""async()=>{const {openLibrary,put,readCatalog,edit,bulkOrganize,undoBulk,purge,changeAlbum}=await import('./db.js');const db=await openLibrary();const p={id:'one',name:'One',tags:[],albums:[],primary:null,favorite:false,trashed:false,kind:'photo',sources:[],date:1,size:1};await put(db,'photos',p);const a=await readCatalog(db,null);await edit(db,'one',{tags:['new']});const c=await readCatalog(db,a.token);if(c.rows!==null||c.changes.length!==1||c.changes[0].photo.tags[0]!=='new')throw Error('edit delta');await bulkOrganize(db,['one'],{type:'favorite'},'undo');const e=await readCatalog(db,c.token);if(!e.changes[0].photo.favorite)throw Error('bulk delta');await undoBulk(db,'undo');const f=await readCatalog(db,e.token);if(f.changes[0].photo.favorite)throw Error('undo delta');await edit(db,'one',{trashed:true});await purge(db,'one');const g=await readCatalog(db,f.token);if(g.changes.length!==1||g.changes[0].photo!==null)throw Error('purge delta');await changeAlbum(db,{type:'save',id:'a',create:true,name:'Album',parentId:null});const h=await readCatalog(db,g.token);if(h.rows===null)throw Error('album invalidation');const unchanged=await readCatalog(db,h.token);db.close();return {full:a.rows.length,changed:c.changes.length,unchanged:unchanged.changes.length,version:2}}""")
    assert result=={'full':1,'changed':1,'unchanged':0,'version':2}
    b.close()
    print('PASS atomic catalog change feed, targeted refresh, bulk undo, purge and album full invalidation')
