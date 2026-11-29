from playwright.sync_api import sync_playwright
import struct
def tiff():
    a=bytearray(300)
    a[:8]=b'II'+struct.pack('<HI',42,8)
    struct.pack_into('<H',a,8,4)
    for p,tag,typ,count,value in [(10,0x10f,2,6,100),(22,0x110,2,8,110),(34,0x8769,4,1,70),(46,0x112,3,1,6)]:
        struct.pack_into('<HHII',a,p,tag,typ,count,value)
    struct.pack_into('<H',a,70,2)
    struct.pack_into('<HHII',a,72,0x9003,2,20,130)
    struct.pack_into('<HHII',a,84,0x9011,2,7,160)
    a[100:106]=b'Canon\0';a[110:118]=b'EOS R50\0';a[130:150]=b'2026:01:02 12:00:00\0';a[160:167]=b'+07:00\0'
    return a
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_page()
    page.goto('http://127.0.0.1:8765');page.get_by_text('Local library ready.').wait_for()
    payload=b'\xff\xd8\xff\xe1'+struct.pack('>H',len(tiff())+8)+b'Exif\0\0'+tiff()+b'\xff\xc0\x00\x09\x08\x0f\xa0\x17\x70\x00\x00\xff\xd9'
    page.locator('#import').click();page.locator('#files').set_input_files({'name':'metadata.jpg','mimeType':'image/jpeg','buffer':payload})
    page.get_by_text('Finished: 1 new, 0 duplicates, 0 failed.',exact=False).wait_for()
    assert not page.locator('#importDialog').is_visible()
    result=page.evaluate("""async()=>{const {openLibrary,all,backupSnapshot}=await import('./db.js');const {encodeBackup,decodeBackup}=await import('./backup.js');const db=await openLibrary(),rows=await all(db,'photos'),snapshot=await backupSnapshot(db),decoded=await decodeBackup(await encodeBackup(snapshot));db.close();const p=rows[0],r=decoded.items[0].photo;return {camera:p.cameraMake,model:p.cameraModel,width:p.width,height:p.height,date:p.date,source:p.dateSource,orientation:p.orientation,private:!p.location,backup:r.cameraModel===p.cameraModel&&r.date===p.date&&r.orientation===p.orientation}}""")
    assert result=={'camera':'Canon','model':'EOS R50','width':6000,'height':4000,'date':1767330000000,'source':'EXIF capture (offset)','orientation':6,'private':True,'backup':True}
    page.locator('#navSearch').click();page.locator('#search').fill('EOS R50');page.locator('#count').get_by_text('1 item',exact=True).wait_for()
    b.close()
    print('PASS imported EXIF date, camera, dimensions, privacy, searchable metadata and backup')
