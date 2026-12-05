from playwright.sync_api import sync_playwright, expect
from pathlib import Path
from tempfile import TemporaryDirectory
import json
URL='http://127.0.0.1:8765'
SIZES=[(2560,1440),(1920,1080),(1440,900),(1001,508),(1000,508),(957,508),(820,450),(800,450),(799,450),(766,406),(681,391),(680,390),(651,391),(560,390),(481,390),(480,390),(390,844),(360,640),(320,480),(288,180),(240,320),(180,120)]
CHECK="""()=>{const ids=['heading','search','advancedOpen','headerSettings','import','createAlbumQuick','smartQuick','mediaFilters','mediaHeading','viewAll','peopleCards','albumCards','smartCards','duplicateCount','peopleQuick','albumQuick','smartViewAll','duplicatesQuick','highlightImage','highlightTitle','highlightMeta','inspectPhoto','inspectSlideshow','inspectShare','inspectFavorite','sourceQuick','cloudQuick','storage','quotaInfo','status'];const elements=ids.map(id=>document.getElementById(id)).concat([...document.querySelectorAll('.brand img,.brand strong,#views button,#mediaFilters button,#smartCards button,#peopleCards button,#albumCards button,.inspector-group h2,.inspector .source-row,.storage-track')]);const errors=[];for(const e of elements){const r=e.getBoundingClientRect(),s=getComputedStyle(e);if(s.display==='none'||s.visibility==='hidden'||r.width<=0||r.height<=0||r.left< -1||r.right>innerWidth+1)errors.push((e.id||e.className||e.textContent)+' bounds '+JSON.stringify([r.x,r.y,r.width,r.height]));for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){const q=a.getBoundingClientRect(),style=getComputedStyle(a);if(/hidden|clip/.test(style.overflowX+' '+style.overflowY)&&(r.left<q.left-1||r.right>q.right+1||r.top<q.top-1||r.bottom>q.bottom+1)){errors.push((e.id||e.className)+' clipped by '+(a.id||a.className));break}}}const shell=document.querySelector('.app-shell');if(getComputedStyle(shell).zoom!=='1'||getComputedStyle(shell).transform!=='none')errors.push('zoom compensated');return errors}"""
with sync_playwright() as p:
    browser=p.chromium.launch()
    # Verify the responsive layout BEFORE app.js executes. A slow library
    # initialization must not swap an old fixed-size shell onto the page.
    startup=browser.new_context(viewport={'width':957,'height':508},service_workers='block')
    startup_page=startup.new_page()
    startup_page.route('**/app.js',lambda route:route.abort())
    startup_page.goto(URL)
    for width,height,columns in [(1440,900,3),(957,508,2),(288,180,2),(180,120,1)]:
        startup_page.set_viewport_size({'width':width,'height':height})
        assert startup_page.locator('body').evaluate("e=>e.classList.contains('responsive-workspace')")
        assert startup_page.locator('.app-shell').evaluate("e=>getComputedStyle(e).gridTemplateColumns.split(' ').length")==columns
        assert startup_page.locator('.app-shell').evaluate("e=>getComputedStyle(e).zoom==='1'&&getComputedStyle(e).transform==='none'")
    startup.close()
    print('PASS adaptive layout active before app initialization at four viewport widths')
    # Simulate the trusted native message stream in a separate disposable library.
    native=browser.new_context(viewport={'width':1440,'height':900})
    native.add_init_script("""(()=>{window.__minternetMnemosyne=true;window.__minternetMnemosyneWholeDrive=true;window.open=url=>{const request=new URL(url);window.nativeToken=request.searchParams.get('token');window.nativeScope=request.searchParams.get('scope');return null}})()""")
    n=native.new_page();n.goto(URL);n.get_by_text('Local library ready.').wait_for()
    assert n.evaluate('window.__minternetMnemosyne===true')
    n.locator('#import').click()
    assert n.locator('#importDialog').count()==0
    n.wait_for_function('typeof window.nativeToken === "string"')
    assert n.evaluate('window.nativeScope')=='drives'
    assert n.evaluate("""()=>!window.__mnemosyneNativeReceive('wrong',{type:'begin'})&&window.__mnemosyneNativeReceive(window.nativeToken,{type:'begin'})""")
    assert n.evaluate("""()=>{const call=m=>window.__mnemosyneNativeReceive(window.nativeToken,m),data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',size=atob(data).length;return call({type:'ready'})&&call({type:'file',name:'native.png',path:'drive-C/Photos/native.png',size,modified:1700000000000})&&call({type:'chunk',data})&&call({type:'end'})&&call({type:'finish',skipped:0})}""")
    n.get_by_text('Finished: 1 new, 0 duplicates, 0 failed.',exact=False).wait_for()
    assert n.evaluate("""async()=>{const {openLibrary,all}=await import('./db.js'),db=await openLibrary(),rows=await all(db,'photos');db.close();return rows.length===1&&rows[0].name==='native.png'&&rows[0].sources[0].path==='drive-C/Photos/native.png'&&rows[0].sources[0].label==='Minternet local drives'}""")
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
        expect(page.locator('#status')).to_contain_text('Protected system folders')
        assert page.locator('#importDialog').count()==0
        assert page.evaluate('window.folderInputClicks')==0
        page.evaluate("""()=>{window.showDirectoryPicker=async()=>{throw new DOMException('No selection','AbortError')}}""")
        page.locator('#navImports').click()
        expect(page.locator('#status')).to_contain_text('No folder was connected')
        assert page.evaluate('window.folderInputClicks')==0
        page.evaluate('window.showDirectoryPicker=undefined')
        page.locator('#import').click()
        assert page.evaluate('window.folderInputClicks')==1
        assert page.locator('dialog[open]').count()==0
        # Manual folder options remain available only from Settings.
        page.locator('#navSettings').click()
        page.locator('#importSettings summary').click()
        page.locator('#chooseFolder').click()
        expect(page.locator('#folderNotice')).to_contain_text('not supported')
        page.locator('#chooseFolderCopy').click()
        assert page.evaluate('window.folderInputClicks')==2
        expect(page.locator('#settingsOverview')).to_be_visible()
        page.evaluate("""()=>{window.showDirectoryPicker=window.originalPicker;document.getElementById('folder').click=window.originalFolderClick}""")
        page.locator('#settingsOverview [data-close]').click()
        print('PASS direct import without modal; protected folder, cancellation, fallback and manual settings')

        def dashboard(w,h):
            page.set_viewport_size({'width':w,'height':h})
            page.locator('[data-view=all]').click()
            page.evaluate('scrollTo(0,0)')
            page.wait_for_function("""()=>document.body.classList.contains('responsive-workspace')&&document.querySelector('#smartCards').children.length===4""")
            assert page.evaluate(CHECK)==[],(w,h,dpr,page.evaluate(CHECK))
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),(w,h,dpr)
            layout=page.evaluate("""()=>{const s=document.querySelector('.app-shell'),i=document.querySelector('#inspector'),g=document.querySelector('#dashboardExtras');return {columns:getComputedStyle(s).gridTemplateColumns.split(' ').length,inspector:getComputedStyle(i).display,cards:getComputedStyle(g).gridTemplateColumns.split(' ').filter(x=>parseFloat(x)>0).length}}""")
            assert layout['columns']==(3 if w>1000 else 2 if w>240 else 1),(w,h,layout)
            # Cards respond to actual library width, not global window size.
            available=page.locator('#dashboardExtras').evaluate('e=>e.clientWidth')
            assert layout['cards']==(1 if available<=440 else min(4,max(1,(available+8)//218))),(w,h,available,layout)
            if 240<w<=680:
                assert page.locator('#views button').first.evaluate("e=>getComputedStyle(e).flexDirection")=='column'
            else:
                assert page.locator('#views button').first.evaluate("e=>getComputedStyle(e).flexDirection")=='row'
            print('Responsive layout:',w,h,dpr,layout)
        cdp=context.new_cdp_session(page)
        physical=[]
        for factor in [1,1.25,1.5,2,3,4,5]:
            w=round(1440/factor);h=round(900/factor)
            cdp.send('Emulation.setDeviceMetricsOverride',{'width':w,'height':h,'deviceScaleFactor':dpr*factor,'mobile':False})
            page.wait_for_function("w=>Math.abs(innerWidth-w)<=1",arg=w)
            page.evaluate('scrollTo(0,0)')
            metric=page.evaluate("""()=>{const s=document.querySelector('.app-shell'),r=document.querySelector('#views button').getBoundingClientRect();return {zoom:getComputedStyle(s).zoom,transform:getComputedStyle(s).transform,physical:r.height*devicePixelRatio}}""")
            assert metric['zoom']=='1' and metric['transform']=='none'
            assert metric['physical']>=25*dpr*factor,(factor,metric)
            physical.append(metric['physical'])
        assert physical[-1]>physical[0]*4,(dpr,physical)
        cdp.send('Emulation.clearDeviceMetricsOverride')
        for w,h in SIZES: dashboard(w,h)
        page.evaluate("""async()=>{const {openLibrary,put}=await import('./db.js');const db=await openLibrary();for(let i=0;i<45;i++)await put(db,'photos',{id:'scale-'+i,name:'Scale '+i+'.png',size:10,type:'image/png',date:i,dateSource:'fixture',sources:[],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:'photo'});db.close()}""")
        page.reload();page.get_by_text('Local library ready.').wait_for()
        for w,h in SIZES:
            dashboard(w,h)
            # Populated dashboard must expose bulk controls, including the
            # initial unselected state and persistent Undo without a selection.
            expect(page.locator('#selectMatches')).to_be_visible()
            expect(page.locator('#selectPage')).to_be_visible()
            page.locator('#viewAll').click()
            page.wait_for_function("""()=>{const g=document.querySelector('#grid'),r=g.getBoundingClientRect();return r.height>0&&g.children.length>0&&[...g.children].every(t=>{const b=t.getBoundingClientRect();return b.width>0&&b.height>0&&b.bottom<=r.bottom+1&&b.right<=r.right+1})}""")
            page.locator('#navSettings').click()
            dialog=page.locator('#settingsOverview')
            expect(dialog).to_be_visible()
            dialog.locator('[data-close]').click()
            assert not errors,errors
        context.close()
    browser.close()
    # Actual native Chromium tab zoom, independent of CSS and viewport emulation.
    with TemporaryDirectory(prefix='mnemosyne-real-zoom-') as tmp:
        ext=Path(tmp)/'extension'
        ext.mkdir()
        (ext/'manifest.json').write_text(json.dumps({'manifest_version':3,'name':'Mnemosyne zoom acceptance','version':'1.0','permissions':['tabs'],'background':{'service_worker':'worker.js'}}))
        (ext/'worker.js').write_text('chrome.runtime.onInstalled.addListener(()=>{});')
        ctx=p.chromium.launch_persistent_context(str(Path(tmp)/'profile'),channel='chromium',headless=True,viewport={'width':1440,'height':900},args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
        worker=next((w for w in ctx.service_workers if w.url.startswith('chrome-extension://')),None)
        if worker is None:
            worker=ctx.wait_for_event('serviceworker',predicate=lambda w:w.url.startswith('chrome-extension://'))
        page=ctx.new_page()
        page.goto(URL)
        page.get_by_text('Local library ready.').wait_for()
        tab=worker.evaluate("""async()=>{const tabs=await chrome.tabs.query({});const tab=tabs.find(t=>t.url?.startsWith('http://127.0.0.1:8765'));if(!tab)throw Error('Missing test tab');await chrome.tabs.setZoomSettings(tab.id,{mode:'automatic',scope:'per-tab'});return tab.id}""")
        widths=[];physical=[];panes=[]
        baseline_dpr=page.evaluate('devicePixelRatio')
        for factor in [1,1.25,1.5,2,3,4,5,1]:
            reported=worker.evaluate("""async ([tab,factor])=>{await chrome.tabs.setZoom(tab,factor);return chrome.tabs.getZoom(tab)}""",[tab,factor])
            assert abs(reported-factor)<.02,(factor,reported)
            page.wait_for_function("""expected=>Math.abs(devicePixelRatio-expected)<.08""",arg=baseline_dpr*factor)
            page.evaluate("""()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))""")
            metric=page.evaluate("""()=>{const shell=document.querySelector('.app-shell'),row=document.querySelector('#views button').getBoundingClientRect();return {width:innerWidth,dpr:devicePixelRatio,physical:row.height*devicePixelRatio,columns:getComputedStyle(shell).gridTemplateColumns.split(' ').length,zoom:getComputedStyle(shell).zoom,transform:getComputedStyle(shell).transform,legacy:['compact-screen','fit-workspace','actual-zoom','portrait-workspace'].some(c=>document.body.classList.contains(c))}}""")
            assert metric['zoom']=='1' and metric['transform']=='none' and not metric['legacy'],metric
            assert metric['columns']==(3 if metric['width']>1000 else 2 if metric['width']>240 else 1),metric
            widths.append(metric['width']);physical.append(metric['physical']);panes.append(metric['columns'])
            print('Actual Chromium tab zoom:',factor,metric)
        assert widths[6]<widths[0]/4 and physical[6]>physical[0]*4 and panes[6]<panes[0],(widths,physical,panes)
        assert abs(widths[-1]-widths[0])<=2 and panes[-1]==panes[0]
        ctx.close()
    print('PASS native Chromium tab zoom 100–500% and back, after initialization')
    print('PASS responsive reflow, 132 empty/populated viewport/DPR combinations and 21 simulated magnification cases')
