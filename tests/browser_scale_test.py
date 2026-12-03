from playwright.sync_api import sync_playwright, expect
URL='http://127.0.0.1:8765'
SIZES=[(2560,1440),(1920,1080),(1440,900),(957,508),(766,406),(720,450),(651,391),(650,390),(649,389),(560,390),(559,390),(480,320),(390,844),(360,640),(320,480),(844,390),(240,320),(320,240),(180,120)]
CHECK="""()=>{const ids=['heading','search','advancedOpen','headerSettings','import','createAlbumQuick','smartQuick','mediaFilters','mediaHeading','viewAll','peopleCards','albumCards','smartCards','duplicateCount','peopleQuick','albumQuick','smartViewAll','duplicatesQuick','highlightImage','highlightTitle','highlightMeta','inspectPhoto','inspectSlideshow','inspectShare','inspectFavorite','sourceQuick','cloudQuick','storage','quotaInfo','status'];const elements=ids.map(id=>document.getElementById(id)).concat([...document.querySelectorAll('.brand img,.brand strong,#views button,#mediaFilters button,#smartCards button,#peopleCards button,#albumCards button,.inspector>h2,.inspector>.source-row,.storage-track')]);const errors=[];for(const e of elements){const r=e.getBoundingClientRect(),s=getComputedStyle(e);if(s.display==='none'||s.visibility==='hidden'||r.width<=0||r.height<=0||r.left< -1||r.top< -1||r.right>innerWidth+1||r.bottom>innerHeight+1)errors.push((e.id||e.className||e.textContent)+' bounds '+JSON.stringify([r.x,r.y,r.width,r.height]));for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){const q=a.getBoundingClientRect(),style=getComputedStyle(a);if(/hidden|clip|auto|scroll/.test(style.overflowX+' '+style.overflowY)&&(r.left<q.left-1||r.right>q.right+1||r.top<q.top-1||r.bottom>q.bottom+1)){errors.push((e.id||e.className)+' clipped by '+(a.id||a.className));break}}}for(const e of document.querySelectorAll('.app-shell,.sidebar,.library,#views,#dashboardExtras,.inspector')){if(e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2)errors.push((e.id||e.className)+' overflow '+[e.scrollWidth,e.clientWidth,e.scrollHeight,e.clientHeight]);if(/auto|scroll/.test(getComputedStyle(e).overflowY))errors.push((e.id||e.className)+' scrollable')}const rail=document.querySelector('.sidebar').getBoundingClientRect(),lib=document.querySelector('.library').getBoundingClientRect(),rows=[...document.querySelectorAll('#views button')];if(rail.right>lib.left+1||Math.abs(rail.top-lib.top)>1||rows.some((b,i)=>i&&b.getBoundingClientRect().top<rows[i-1].getBoundingClientRect().bottom-1))errors.push('rail orientation');return errors}"""
with sync_playwright() as p:
    browser=p.chromium.launch()
    # Simulate the trusted native message stream in a separate disposable library.
    native=browser.new_context(viewport={'width':1440,'height':900})
    native.add_init_script("""()=>{window.__minternetMnemosyne=true;window.open=url=>{window.nativeToken=new URL(url).searchParams.get('token');return null}}""")
    n=native.new_page();n.goto(URL);n.get_by_text('Local library ready.').wait_for()
    n.locator('#import').click();n.locator('#chooseNativeFolder').click()
    assert n.evaluate("""()=>!window.__mnemosyneNativeReceive('wrong',{type:'begin'})&&window.__mnemosyneNativeReceive(window.nativeToken,{type:'begin'})""")
    assert n.evaluate("""()=>{const call=m=>window.__mnemosyneNativeReceive(window.nativeToken,m),data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',size=atob(data).length;return call({type:'ready'})&&call({type:'file',name:'native.png',path:'Photos/native.png',size,modified:1700000000000})&&call({type:'chunk',data})&&call({type:'end'})&&call({type:'finish',skipped:0})}""")
    n.get_by_text('Finished: 1 new, 0 duplicates, 0 failed.',exact=False).wait_for()
    assert n.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js'),db=await openLibrary(),rows=await all(db,'photos');db.close();return rows.length===1&&rows[0].name==='native.png'&&rows[0].sources[0].path==='Photos/native.png'}""")
    native.close()
    print('PASS simulated native import token validation, streamed media and relative catalog path')
    for dpr in [1,1.25,2]:
        context=browser.new_context(viewport={'width':1440,'height':900},device_scale_factor=dpr)
        page=context.new_page()
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(URL);page.get_by_text('Local library ready.').wait_for()
        # Protected folder rejection, picker cancellation and explicit snapshot fallback.
        page.evaluate("""()=>{window.originalPicker=window.showDirectoryPicker;window.folderInputClicks=0;window.originalFolderClick=document.getElementById('folder').click;document.getElementById('folder').click=()=>window.folderInputClicks++;window.showDirectoryPicker=async()=>{throw new DOMException('Protected folder','SecurityError')}}""")
        page.locator('#import').click()
        page.locator('#chooseFolder').click()
        expect(page.locator('#folderNotice')).to_contain_text('Protected system folders')
        expect(page.locator('#importDialog')).to_be_visible()
        assert page.evaluate('window.folderInputClicks')==0
        page.evaluate("""()=>{window.showDirectoryPicker=async()=>{throw new DOMException('No selection','AbortError')}}""")
        page.locator('#chooseFolder').click()
        expect(page.locator('#folderNotice')).to_contain_text('No folder was connected')
        assert page.evaluate('window.folderInputClicks')==0
        page.evaluate('window.showDirectoryPicker=undefined')
        page.locator('#chooseFolder').click()
        expect(page.locator('#folderNotice')).to_contain_text('not supported')
        page.locator('#chooseFolderCopy').click()
        assert page.evaluate('window.folderInputClicks')==1
        expect(page.locator('#importDialog')).to_be_visible()
        page.evaluate("""()=>{window.showDirectoryPicker=window.originalPicker;document.getElementById('folder').click=window.originalFolderClick}""")
        page.locator('#importDialog [data-close]').click()
        print('PASS protected-folder error, cancellation, unsupported API and explicit one-time import selection')

        # Compare physical-size equivalent layouts at 100% through 500%:
        # reduce CSS viewport and increase device scale together; not page pinch.
        cdp=context.new_cdp_session(page)
        for factor in [1,1.25,1.5,2,3,4,5]:
            w=round(1440/factor);h=round(900/factor)
            cdp.send('Emulation.setDeviceMetricsOverride',{'width':w,'height':h,'deviceScaleFactor':dpr*factor,'mobile':False})
            page.wait_for_function("w=>Math.abs(innerWidth-w)<=1",arg=w)
            page.evaluate('scrollTo(0,0)')
            page.wait_for_function("document.body.classList.contains('actual-zoom')")
            metrics=page.evaluate("""()=>{const s=document.querySelector('.app-shell'),b=document.querySelector('#views button'),r=b.getBoundingClientRect();return {zoom:getComputedStyle(s).zoom,transform:getComputedStyle(s).transform,physical:r.height*devicePixelRatio,row:r.height,visible:[...document.querySelectorAll('#views button,.brand img,.brand strong,#mediaFilters button,.quick-actions button,#dashboardExtras .glass-card,#smartCards button,.inspector .source-row,.inspector .action-list button:not([hidden]),#storage,#quotaInfo')].every(e=>{const x=e.getBoundingClientRect();return x.width>0&&x.height>0&&getComputedStyle(e).visibility==='visible'})}}""")
            assert metrics['zoom']=='1' and metrics['transform']=='none' and metrics['visible'],(factor,dpr,metrics)
            assert metrics['row']>=21 and metrics['physical']>=20*dpr*factor,(factor,dpr,metrics)
            print('Actual zoom equivalent:',factor,dpr,metrics)
        cdp.send('Emulation.clearDeviceMetricsOverride')
        page.set_viewport_size({'width':1440,'height':900})
        page.locator('#workspaceFit').click()
        assert page.locator('#workspaceFit').get_attribute('aria-pressed')=='true'
        def dashboard(w,h):
            page.set_viewport_size({'width':w,'height':h})
            page.locator('[data-view=all]').click()
            page.wait_for_function("""()=>document.body.classList.contains('fit-workspace')&&document.querySelector('#smartCards').children.length===4""")
            assert page.evaluate(CHECK)==[],(w,h,dpr,page.evaluate(CHECK))
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1 && document.documentElement.scrollHeight<=innerHeight+1"),(w,h,dpr)
        for w,h in SIZES: dashboard(w,h)
        page.evaluate("""async()=>{const {openLibrary,put}=await import('./db.js');const db=await openLibrary();for(let i=0;i<45;i++)await put(db,'photos',{id:'scale-'+i,name:'Scale '+i+'.png',size:10,type:'image/png',date:i,dateSource:'fixture',sources:[],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:'photo'});db.close()}""")
        page.reload();page.get_by_text('Local library ready.').wait_for();page.locator('#workspaceFit').click()
        for w,h in SIZES:
            dashboard(w,h)
            page.locator('#viewAll').click()
            page.wait_for_function("""()=>{const g=document.querySelector('#grid'),r=g.getBoundingClientRect();return r.height>0&&g.children.length>0&&[...g.children].every(t=>{const b=t.getBoundingClientRect();return b.width>0&&b.height>0&&b.bottom<=r.bottom+1&&b.right<=r.right+1})}""")
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1 && document.documentElement.scrollHeight<=innerHeight+1'),(w,h,dpr)
            page.locator('#navSettings').click()
            dialog=page.locator('#settingsOverview')
            expect(dialog).to_be_visible()
            dialog.locator('[data-close]').click()
            assert not errors,errors
        context.close()
    browser.close()
    print('PASS single-screen dashboard: 114 empty/populated viewport and DPR cases, no scroll or missing sections')
