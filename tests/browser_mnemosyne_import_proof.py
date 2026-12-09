"""Network-free actual Import UI -> loopback relay -> exact proof handler -> fake provider."""
import base64
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
app = "http://127.0.0.1:8765"
fixture = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=")
server = subprocess.Popen(["node","tests/mnemosyne-import-proof.test.js","--serve-browser-fixture"],stdout=subprocess.PIPE,text=True)
try:
    assert server.stdout.readline().strip() == "FIXTURE_READY"
    with tempfile.TemporaryDirectory() as p, sync_playwright() as pw:
        f = Path(p)/"ImportProof.png"
        f.write_bytes(fixture)
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page()
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(app+"/") else route.abort())
        page.add_init_script("Object.defineProperty(window,'showDirectoryPicker',{value:undefined,configurable:true});")
        page.goto(app+"/")
        expect(page.locator("#managedBackupDisclosure")).to_be_visible()
        with page.expect_file_chooser() as chooser:
            page.locator("#import").click()
        chooser.value.set_files(p)
        expect(page.get_by_role("button", name="Open ImportProof.png", exact=True)).to_be_visible(timeout=30000)
        expect(page.locator("#managedBackupDisclosure + #import + [role=status]")).to_contain_text("1 verified",timeout=30000)
        page.reload()
        expect(page.get_by_role("button", name="Open ImportProof.png", exact=True)).to_be_visible(timeout=30000)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
