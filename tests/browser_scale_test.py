from playwright.sync_api import sync_playwright, expect
URL='http://127.0.0.1:8765'
# Browser zoom changes the available CSS viewport. DPR models display density;
# this is not a physical-device or native browser zoom-control test.
with sync_playwright() as p:
    browser=p.chromium.launch()
    for dpr in [1,1.25,2]:
        context=browser.new_context(viewport={'width':1440,'height':900},device_scale_factor=dpr)
        page=context.new_page()
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(URL);page.get_by_text('Local library ready.').wait_for()
        # Empty dashboard and populated dashboard must expose the same sections.
        def continuity(w,h):
            page.wait_for_function("""()=>document.querySelector('#peopleCards').children.length>0&&document.querySelector('#smartCards').children.length===4""")
            layout=page.evaluate("""()=>{const shown=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'},ids=['mediaFilters','peopleCards','albumCards','smartCards','duplicateCount','peopleQuick','albumQuick','smartViewAll','duplicatesQuick','import','createAlbumQuick','smartQuick'];const sections=ids.every(id=>shown(document.getElementById(id))),inspector=document.getElementById('inspector'),dock=inspector.parentElement.classList.contains('app-shell'),drawer=shown(document.getElementById('openInspector'));return {sections,dock,drawer,smart:[...document.querySelectorAll('#smartCards button')].every(shown),filters:[...document.querySelectorAll('#mediaFilters button')].every(shown)}}""")
            assert layout['sections'] and layout['smart'] and layout['filters'],(w,h,dpr,layout)
            assert layout['dock']==(w>=560),(w,h,dpr,layout)
            if w>=560:
                assert page.locator('#inspector').is_visible(),(w,h,dpr)
                assert page.locator('#inspector').evaluate("""e=>{const r=e.getBoundingClientRect(),m=document.querySelector('.library').getBoundingClientRect();return r.left>=m.right-1&&r.bottom<=innerHeight+1&&e.scrollHeight>=e.clientHeight}"""),(w,h,dpr)
            else:
                assert layout['drawer'],(w,h,dpr,layout)
                page.locator('#openInspector').click()
                expect(page.locator('#inspectorDialog')).to_be_visible()
                for selector in ['#highlightImage','#inspectPhoto','#sourceQuick','#cloudQuick','.storage-track']:
                    expect(page.locator('#inspector '+selector)).to_be_visible() if not selector.startswith('#') else expect(page.locator(selector)).to_be_visible()
                page.locator('#inspectorDialog [data-close]').click()
        for w,h in [(957,508),(766,406),(650,390),(559,390),(390,844),(320,480)]:
            page.set_viewport_size({'width':w,'height':h})
            page.locator('[data-view=all]').click()
            continuity(w,h)
        page.evaluate("""async()=>{const {openLibrary,put}=await import('./db.js');const db=await openLibrary();for(let i=0;i<45;i++)await put(db,'photos',{id:'scale-'+i,name:'Scale '+i+'.png',size:10,type:'image/png',date:i,dateSource:'fixture',sources:[],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:'photo'});db.close()}""")
        page.reload();page.get_by_text('Local library ready.').wait_for()
        for w,h in [(2560,1440),(1920,1080),(1440,900),(1152,720),(960,600),(957,508),(766,406),(720,450),(651,391),(650,390),(649,389),(640,340),(560,390),(559,390),(480,320),(390,844),(360,640),(320,480)]:
            page.set_viewport_size({'width':w,'height':h})
            page.wait_for_function("([w,h])=>innerWidth===w&&innerHeight===h",arg=[w,h])
            page.locator('[data-view=all]').click()
            # Navigation is a left rail at EVERY breakpoint. Actual text geometry,
            # not mere DOM visibility: no wrapped letters, clipped word or top row.
            layout=page.evaluate("""()=>{const rail=document.querySelector('.sidebar').getBoundingClientRect(),main=document.querySelector('.library').getBoundingClientRect(),brand=document.querySelector('.brand').getBoundingClientRect(),logo=document.querySelector('.brand img'),name=document.querySelector('.brand strong'),bounds=e=>e.getBoundingClientRect(),visible=e=>{const r=bounds(e),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'},rows=[...document.querySelectorAll('#views button')];return {side:rail.right<=main.left+1&&Math.abs(rail.top-main.top)<=1,brand:visible(logo)&&logo.complete&&logo.naturalWidth>0&&visible(name)&&bounds(name).right<=rail.right+1&&brand.top>=rail.top&&brand.bottom<=bounds(rows[0]).top+1,rows:rows.every((b,i)=>{const r=bounds(b),icon=b.querySelector('.nav-icon'),text=[...b.childNodes].find(n=>n.nodeType===3&&n.textContent.trim());if(!text)return false;const range=document.createRange();range.selectNodeContents(text);const t=range.getBoundingClientRect();return visible(b)&&visible(icon)&&range.getClientRects().length===1&&t.left>=r.left-1&&t.right<=r.right+1&&t.top>=r.top-1&&t.bottom<=r.bottom+1&&r.left>=rail.left&&r.right<=rail.right&&r.bottom<=rail.bottom+1&&(i===0||r.top>=bounds(rows[i-1]).bottom-1)}),count:rows.length}}""")
            assert layout=={'side':True,'brand':True,'rows':True,'count':9},(w,h,dpr,layout)
            assert page.locator('#views').evaluate("e=>getComputedStyle(e).gridTemplateColumns.split(' ').length===1"),(w,h,dpr)
            continuity(w,h)
            if w>=1000 and h>=620:
                # Explicit compactness budgets at desktop reference size.
                m=page.evaluate("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return {nav:r('.sidebar').width,right:r('.inspector').width,main:r('.library').width,shell:r('.app-shell').width,row:r('#views button').height,quick:r('.quick').height}}""")
                assert m['nav']<=127 and m['right']<=217 and m['main']/m['shell']>=.75,(w,h,dpr,m)
                assert m['row']<=30 and m['quick']<=34,(w,h,dpr,m)
                if w==1440 and h==900:
                    assert m['nav']<=91 and m['right']<=155 and m['row']<=22 and m['quick']<=25 and m['main']/m['shell']>=.82,m
                    print('Minimum chrome geometry:',m)
                # Verify that every visible text label fits inside its own navigation button.
                assert page.evaluate("""()=>[...document.querySelectorAll('#views button')].every(b=>{const text=[...b.childNodes].find(n=>n.nodeType===3&&n.textContent.trim());if(!text)return false;const range=document.createRange();range.selectNodeContents(text);const r=range.getBoundingClientRect(),outer=b.getBoundingClientRect();return r.right<=outer.right+1&&r.left>=outer.left-1&&r.bottom<=outer.bottom+1})"""),(w,h,dpr)
            if (w,h) in [(957,508),(766,406)]:
                compact=page.evaluate("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return {nav:r('.sidebar').width,row:r('#views button').height,search:r('.search-bar').height,quick:r('.quick').height,quickTotal:[...document.querySelectorAll('.quick')].reduce((n,e)=>n+e.getBoundingClientRect().width,0),main:r('.library').width,card:r('.dashboard-extras .glass-card').height}}""")
                assert compact['nav']<=91 and compact['row']<=23 and compact['search']<=30 and compact['quick']<=26,compact
                assert compact['quickTotal']<compact['main'] and compact['card']<=100,compact
                print('Screenshot viewport geometry:',w,h,dpr,compact)
                # All nine buttons should fit, with the final label inside the sidebar.
                assert page.evaluate("""()=>{const s=document.querySelector('.sidebar').getBoundingClientRect(),b=document.querySelector('#navSettings').getBoundingClientRect();return b.bottom<=s.bottom&&b.right<=s.right}""")
            page.locator('#viewAll').click()
            page.wait_for_function("""()=>{const g=document.querySelector('#grid'),r=g.getBoundingClientRect();return r.height>0&&g.children.length>0&&[...g.children].every(t=>{const b=t.getBoundingClientRect();return b.width>0&&b.height>0&&b.bottom<=r.bottom+1&&b.right<=r.right+1})}""")
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1 && document.documentElement.scrollHeight<=innerHeight+1'),(w,h,dpr)
            page.locator('#navSettings').click()
            dialog=page.locator('#settingsOverview')
            expect(dialog).to_be_visible()
            assert dialog.evaluate('(e)=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1}'),(w,h,dpr)
            dialog.locator('[data-close]').click()
            assert not errors,errors
        context.close()
    browser.close()
    print('PASS proportional layout: 54 CSS viewport/DPR combinations plus 18 empty dashboard checks, permanent left rail, brand and content continuity, real gallery and settings interactions')
