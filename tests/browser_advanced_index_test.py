from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch();page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    perf=page.evaluate("""async()=>{const {AdvancedIndex}=await import('./advanced-index.js'),{compileFilter}=await import('./advanced-search.js');const rows=Array.from({length:100000},(_,i)=>({id:String(i),name:'Media '+i,kind:i%3?'photo':'video',date:i,size:i*1024,width:1920,height:1080,tags:['bucket'+i%1000,'person:Name'+i%20],albums:[],sources:[{label:'Camera',path:'DCIM/'+i}],favorite:i%11===0,trashed:i%31===0})),albums=new Map(),index=new AdvancedIndex();let start=performance.now();index.ensure(rows,albums);const buildMs=performance.now()-start,filter={tags:'bucket45',favorite:'yes'};start=performance.now();const got=index.result(rows,albums,filter),queryMs=performance.now()-start,candidates=index.stats.candidates;const exact=rows.filter(compileFilter(filter).bind(null)).length;return {buildMs,queryMs,candidates,indexed:index.ready,actual:got.length,exact}}""")
    print('100k advanced index benchmark:',perf)
    assert perf['indexed'] and perf['candidates']<=100 and perf['actual']==perf['exact']
    page.evaluate("""async()=>{const {openLibrary,ingest,edit}=await import('./db.js');const {sha256}=await import('./fingerprint.js');const db=await openLibrary();const f=new File(['fixture'],'Summer.jpg',{type:'image/jpeg'}),id=await sha256(f);await ingest(db,{id,file:f,source:{label:'Camera',path:'DCIM/a.jpg'},date:1,dateSource:'fixture',info:{kind:'photo',width:1920,height:1080}});await edit(db,id,{tags:['travel','person:Ann'],favorite:true});db.close()}""")
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#advancedOpen').click();page.locator('#advTags').fill('travel')
    page.locator('#advancedStatus').get_by_text('1 matching media items',exact=True).wait_for()
    assert '1 photos' in page.locator('#advancedFacets').inner_text()
    page.locator('#advancedApply').click();page.locator('#count').get_by_text('1 item',exact=True).wait_for()
    page.reload();page.get_by_text('Local library ready.').wait_for()
    page.locator('#advancedOpen').click();page.locator('#advancedRecent').select_option(index=1)
    assert page.locator('#advTags').input_value()=='travel'
    page.locator('#advancedClearRecent').click();page.locator('#advancedStatus').get_by_text('Recent searches cleared',exact=True).wait_for()
    assert page.locator('#advancedRecent option').count()==1
    b.close();print('PASS indexed search 100k exact parity, facets, recent search persistence and clear')
