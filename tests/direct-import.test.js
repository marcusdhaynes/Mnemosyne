import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');

test('legacy import options dialog is absent; manual controls live in settings',()=>{
  assert.doesNotMatch(html,/<dialog\b[^>]*id="importDialog"/);
  const settings=html.match(/<dialog id="settingsOverview">([\s\S]*?)<\/dialog>/)?.[1];
  assert.ok(settings);
  for(const id of ['importSettings','chooseFiles','chooseFolder','chooseFolderCopy','chooseNativeFolder','resumeImport','cancelImport','importLocation','importSessionStatus','folderNotice']){
    assert.ok(settings.includes('id="'+id+'"'),id+' must remain available in settings');
  }
});
test('primary and sidebar import actions route directly to scanning',()=>{
  assert.ok(app.includes("for(const id of ['import','emptyImport'])$(id).onclick=()=>void importDevicePhotos()"));
  assert.ok(app.includes("$('navImports').onclick=()=>void importDevicePhotos()"));
  assert.doesNotMatch(app,/present\(['"]importDialog['"]\)/);
  assert.doesNotMatch(app,/openImportOptions/);
  assert.ok(app.includes('await rescan(false,true)'));
});

test('native primary import requests entire local drives before any folder selection',()=>{
  const direct=app.slice(app.indexOf('async function importDevicePhotos()'),app.indexOf("for(const id of ['import','emptyImport'])"));
  assert.ok(direct.indexOf('requestNativeFolder(false,true)')<direct.indexOf('if(folderHandle)'));
  assert.ok(app.includes("scope='+(automatic?'drives':'folder')"));
  assert.ok(app.includes('window.__minternetMnemosyneWholeDrive!==true'));
  assert.ok(app.includes('s.automatic?NATIVE_DRIVES_LABEL:NATIVE_LABEL'));
});
