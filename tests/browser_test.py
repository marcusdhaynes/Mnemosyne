from playwright.sync_api import sync_playwright
import base64, os, subprocess, tempfile
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=')
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox']); page=b.new_page(viewport={'width':390,'height':844}); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
 # Approved dashboard: direct routes, three quick actions, mobile layout.
 assert page.locator('.quick-actions button').count()==3
 assert page.locator('#views button').count()==9
 assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 page.locator('#navPeople').click();assert page.locator('#peopleOverview').is_visible();page.locator('#peopleOverview [data-close]').click()
 page.locator('#smartQuick').click();assert page.locator('#smartOverview').is_visible();page.locator('#smartOverview [data-close]').click()
 page.locator('#navSettings').click();assert page.locator('#settingsOverview').is_visible();page.locator('#settingsOverview [data-close]').click()
 page.locator('#navSearch').click();assert page.locator('#search').evaluate('(e)=>document.activeElement===e')
 page.locator('[data-view=all]').click()
 assert page.locator('#settingsOverview').is_hidden()
 page.locator('#workspaceFit').click()
 assert page.locator('#workspaceFit').get_attribute('aria-pressed')=='true'
 def fit():
  page.wait_for_function('document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth && document.querySelector(".app-shell").getBoundingClientRect().bottom <= innerHeight+1')
  assert page.evaluate('document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth'),page.evaluate('({viewport:[innerWidth,innerHeight],document:[document.documentElement.scrollWidth,document.documentElement.scrollHeight]})')
  assert page.locator('.app-shell').evaluate('(e)=>e.getBoundingClientRect().bottom <= innerHeight+1')
 for width,height in [(390,844),(360,640),(768,1024),(1280,720),(1440,900)]:
  page.set_viewport_size({'width':width,'height':height});fit()
  page.locator('#navSettings').click();assert page.locator('#settingsOverview').evaluate('(e)=>e.scrollHeight <= e.clientHeight+1');page.locator('#settingsOverview [data-close]').click()
 page.set_viewport_size({'width':1440,'height':900})
 page.locator('.inspector').wait_for(state='visible')
 assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 page.set_viewport_size({'width':390,'height':844})

 page.locator('#import').click(); page.locator('#files').set_input_files([{'name':'first.png','mimeType':'image/png','buffer':PNG},{'name':'copy.png','mimeType':'image/png','buffer':PNG}]);page.get_by_text('Finished: 1 new, 1 duplicates, 0 failed.',exact=False).wait_for()
 assert page.locator('#grid article').count()==1
 for name in ['Amal','Amal and Marcus']:
  page.locator('#createAlbumQuick').click();page.locator('#albumName').fill(name);page.locator('#saveAlbum').click();page.locator('#albums button').filter(has_text=name).first.wait_for()
 page.get_by_role('button',name='Open first.png').click();page.locator('#membership input').nth(0).check();page.locator('#membership input').nth(1).check();page.locator('#savePhoto').click();page.locator('#albums button').nth(0).click();assert page.locator('#grid article').count()==1;page.locator('#albums button').nth(1).click();assert page.locator('#grid article').count()==1
 assert page.evaluate('''async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('iris-library-v1');q.onsuccess=()=>r(q.result);q.onerror=j});return await new Promise(r=>{const q=db.transaction('originals').objectStore('originals').count();q.onsuccess=()=>r(q.result)})}''')==1
 page.reload();page.get_by_text('Local library ready.').wait_for();page.locator('#workspaceFit').click();assert page.locator('#grid article').count()==1
 page.get_by_role('button',name='Open first.png').click();page.locator('#trashPhoto').click();page.get_by_text('Nothing here yet.').wait_for();page.locator('[data-view=trash]').click();page.get_by_role('button',name='Open first.png').click();page.locator('#trashPhoto').click();page.locator('[data-view=all]').click();page.get_by_role('button',name='Open first.png').wait_for()
 page.get_by_role('button',name='Open first.png').click();page.locator('#trashPhoto').click();page.locator('[data-view=trash]').click();page.get_by_role('button',name='Open first.png').click();page.on('dialog',lambda d:d.accept());page.locator('#purgePhoto').click();page.get_by_text('0 unique originals',exact=False).wait_for();assert not errors,errors
 with tempfile.TemporaryDirectory() as directory:
  fixture=os.path.join(directory,'clip.webm')
  subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=640x360:r=10:d=2','-c:v','libvpx-vp9','-pix_fmt','yuv420p','-an','-y',fixture],check=True)
  payload=open(fixture,'rb').read()
  page.locator('#import').click()
  page.locator('#files').set_input_files([{'name':'clip.webm','mimeType':'video/webm','buffer':payload},{'name':'copy.webm','mimeType':'video/webm','buffer':payload}])
  page.get_by_text('Finished: 1 new, 1 duplicates, 0 failed.',exact=False).wait_for()
  page.locator('[data-view=shorts]').click();page.get_by_role('button',name='Open clip.webm').wait_for()
  assert page.locator('#grid article').count()==1
  page.get_by_role('button',name='Open clip.webm').click()
  page.locator('#videoPreview').wait_for(state='visible')
  page.wait_for_function("document.getElementById('videoPreview').readyState>=1")
  assert page.locator('#videoPreview').evaluate('(v)=>v.videoWidth')==640
  assert page.locator('#photoInfo').inner_text().find('00:02')>=0
  page.locator('#detail [data-close]').click()
  page.wait_for_function("()=>{const v=document.getElementById('videoPreview');return v.paused&&!v.hasAttribute('src')&&!document.getElementById('detail').open}")
  assert page.locator('#videoPreview').evaluate("(v)=>v.paused&&!v.hasAttribute('src')")
  page.locator('[data-view=images]').click()
  assert page.locator('#grid article').count()==0
  page.reload();page.get_by_text('Local library ready.').wait_for()
  page.locator('[data-view=videos]').click();page.get_by_role('button',name='Open clip.webm').wait_for()
  assert page.locator('#grid article').count()==1
  assert not errors,errors

 # Populate a synthetic catalog only in this disposable browser context.
 page.evaluate("""async()=>{const {openLibrary,put}=await import('./db.js');const db=await openLibrary();for(let i=0;i<30;i++)await put(db,'albums',{id:'viewport-album-'+i,name:'Viewport album '+String(i).padStart(2,'0')});for(let i=0;i<45;i++)await put(db,'photos',{id:'viewport-photo-'+i,name:'Viewport photo '+i+'.png',size:12,type:'image/png',date:1700000000000+i,dateSource:'fixture',sources:[{label:'fixture',path:'photo'+i}],albums:[],primary:null,tags:[],favorite:false,trashed:false,kind:'photo'});db.close()}""")
 page.reload();page.get_by_text('Local library ready.').wait_for();page.locator('#workspaceFit').click()
 for width,height in [(390,844),(360,640),(768,1024),(1280,720),(1440,900)]:
  page.set_viewport_size({'width':width,'height':height})
  page.locator('[data-view=all]').click();page.locator('#viewAll').click()
  page.wait_for_function("""()=>{const g=document.getElementById('grid'),r=g.getBoundingClientRect();return g.children.length>0&&[...g.children].every(t=>{const b=t.getBoundingClientRect();return b.width>0&&b.height>0&&b.bottom<=r.bottom+1&&b.right<=r.right+1})}""")
  fit()
  page.locator('#navAlbums').click()
  assert page.locator('#albumsOverview').evaluate('(e)=>e.scrollHeight <= e.clientHeight+1')
  page.locator('#albumsOverview .list-pager button').last.click()
  assert page.locator('#albumOverviewList button:visible').count()>0
  page.locator('#albumsOverview [data-close]').click()
 assert not errors,errors
 print('PASS: viewport-bound media pages and album list pagination with populated catalog')
 print('PASS: photo and video duplicate import, albums, persistence, trash, restore, deletion, Shorts, metadata and preview');b.close()
