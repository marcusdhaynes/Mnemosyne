from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':390,'height':844})
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    result=page.evaluate("""async()=>{const {buildIndexedGroups,groupPage}=await import('./indexed-visual-groups.js');let x=123456789;const hashes=Array.from({length:1000},()=>Array.from({length:4},()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0).toString(16).padStart(8,'0')}).join(''));const rows=Array.from({length:100000},(_,i)=>({id:'p'+String(i).padStart(6,'0'),kind:'photo',trashed:false,width:100,height:100,visualFingerprint:{version:1,hash:hashes[Math.floor(i/100)],mean:[90,100,110],contrast:100}}));const start=performance.now(),work=buildIndexedGroups(rows,16);let state,slices=0;do{let count=0;const t=performance.now();do{state=work.next()}while(!state.done&&++count<256&&performance.now()-t<8);slices++;if(!state.done)await new Promise(r=>setTimeout(r,0))}while(!state.done);const r=state.value;return {indexed:r.indexed,groups:r.groups.length,all100:r.groups.every(g=>g.length===100),work:r.work,comparisons:r.comparisons,page:groupPage(r.groups,950).items.length,elapsed:performance.now()-start,slices}}""")
    assert result['indexed']==100000 and result['groups']==1000 and result['all100'] and result['comparisons']==0 and result['page']==50 and result['work']<=8000000
    print('PASS 100000-fingerprint indexed grouping:',result)
    b.close()
