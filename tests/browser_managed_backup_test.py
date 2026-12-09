"""Click the real Import Photos entry with synthetic bytes and a fake managed transport."""
import base64
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
png=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU1sAAAAASUVORK5CYII=")
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True)
    page=browser.new_page()
    page.add_init_script("Object.defineProperty(window,'showDirectoryPicker',{value:undefined,configurable:true});")
    projected=[]
    def route(request_route):
        req=request_route.request
        h=req.headers
        cors={"access-control-allow-origin":"http://127.0.0.1:8765","access-control-allow-methods":"POST,OPTIONS",
              "access-control-allow-headers":"authorization,content-type,x-mnemosyne-asset,x-mnemosyne-size"}
        if req.method=="OPTIONS":
            request_route.fulfill(status=204,headers=cors);return
        projected.append((h.get("x-mnemosyne-asset"),h.get("x-mnemosyne-size")))
        request_route.fulfill(status=503,headers=cors,content_type="application/json",body='{"error":"provider denied"}')
    page.route("**/mnemosyne-managed-backup/**",route)
    page.goto("http://127.0.0.1:8765/")
    trigger=page.locator("#import")
    expect(trigger).to_be_visible()
    expect(page.locator("#managedBackupDisclosure")).to_contain_text("automatically backs up")
    assert not projected, "ordinary page load attempted enrollment"
    with page.expect_file_chooser() as opened:
        trigger.click()
    tests=Path("managed-fixtures/managed-source")
    tests.mkdir(parents=True,exist_ok=True)
    (tests/"managed-fixture.png").write_bytes(png)
    opened.value.set_files(str(tests.resolve()))
    expect(page.get_by_role("button",name="Open managed-fixture.png",exact=True)).to_be_visible(timeout=30000)
    page.wait_for_function("document.querySelector('[role=status]') !== null")
    expect(page.locator("#managedBackupDisclosure + #import + [role=status]")).to_contain_text("1 waiting",timeout=30000)
    for _ in range(80):
        if projected:break
        page.wait_for_timeout(100)
    assert projected and projected[0][1]==str(len(png)), "provider denial was not exercised"
    page.reload()
    expect(page.get_by_role("button",name="Open managed-fixture.png",exact=True)).to_be_visible(timeout=30000)
    browser.close()
