from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page()
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    results=page.evaluate("""async()=>{const {IndexedLibraryView}=await import('./indexed-library.js');const rows=Array.from({length:100000},(_,i)=>({id:String(i),name:'record-'+i,date:i})),albums=new Map(),jobs=[];let calls=0;const idx=new IndexedLibraryView(()=>true,p=>{calls++;return p.name},{schedule:fn=>jobs.push(fn),clock:()=>performance.now()});const start=performance.now(),first=idx.page(rows,albums,'all','','new',0),firstMs=performance.now()-start;const coldCalls=calls,early=idx.page(rows,albums,'all','record-54321','new').total;let slices=0,maxSlice=0;while(jobs.length){const t=performance.now();jobs.shift()();maxSlice=Math.max(maxSlice,performance.now()-t);slices++;if(slices>10000)throw Error('too many slices');await new Promise(r=>setTimeout(r,0))}const warm=idx.page(rows,albums,'all','record-54322','new');return {total:first.total,coldCalls,early,ready:idx.ready,slices,maxSlice,firstMs,warm:warm.total,candidates:idx.stats.candidates}}""")
    assert results['total']==100000 and results['coldCalls']==0 and results['early']==1 and results['ready'] and results['warm']==1 and results['candidates']<1000
    print('PASS deferred 100000-record browser index, exact early search and warmup slices:',results)
    b.close()
