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
        page.evaluate("""async()=>{const {openLibrary,put}=await import('./db.js');const db=await openLibrary();for(let i=0;i<45;i++)await put(db,'photos',{id:'scale-'+i,name:'Scale '+i+'.png',size:10,type:'image/png',date:i,dateSource:'fixture',sources:[],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:'photo'});db.close()}""")
        page.reload();page.get_by_text('Local library ready.').wait_for()
        for w,h in [(2560,1440),(1920,1080),(1440,900),(1152,720),(960,600),(720,450),(480,320),(390,844),(360,640),(320,480)]:
            page.set_viewport_size({'width':w,'height':h})
            page.locator('[data-view=all]').click()
            if w>=1000 and h>=620:
                # Explicit compactness budgets at desktop reference size.
                m=page.evaluate("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return {nav:r('.sidebar').width,right:r('.inspector').width,main:r('.library').width,shell:r('.app-shell').width,row:r('#views button').height,quick:r('.quick').height}}""")
                assert m['nav']<=127 and m['right']<=217 and m['main']/m['shell']>=.75,(w,h,dpr,m)
                assert m['row']<=32 and m['quick']<=38,(w,h,dpr,m)
                if w==1440 and h==900:
                    assert m['nav']<=91 and m['right']<=155 and m['row']<=23 and m['quick']<=27 and m['main']/m['shell']>=.82,m
                    print('Minimum chrome geometry:',m)
                # Verify that every visible text label fits inside its own navigation button.
                assert page.evaluate("""()=>[...document.querySelectorAll('#views button')].every(b=>{const text=[...b.childNodes].find(n=>n.nodeType===3&&n.textContent.trim());if(!text)return false;const range=document.createRange();range.selectNodeContents(text);const r=range.getBoundingClientRect(),outer=b.getBoundingClientRect();return r.right<=outer.right+1&&r.left>=outer.left-1&&r.bottom<=outer.bottom+1})"""),(w,h,dpr)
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
    print('PASS proportional layout: 30 CSS viewport/DPR combinations, real gallery and settings interactions')
