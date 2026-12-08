import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../web/owner-drive-folder.js',import.meta.url),'utf8');
const page=await readFile(new URL('../web/owner-drive-folder.html',import.meta.url),'utf8');
const scope='https://www.googleapis.com/auth/drive.file';
const origin='https://marcusdhaynes.github.io';
const exampleKey='AIza'+'A'.repeat(35);
async function harness({site=origin,key=exampleKey}={}){
 const state={fetches:0, oauth:0, requests:0, opens:0};
 const button={disabled:true,addEventListener(name,callback){assert.equal(name,'click');this.click=callback;}};
 const status={textContent:''};
 const operatorKey={hidden:true};
 const pickerKey={value:'',addEventListener(n,fn){assert.equal(n,'input');this.input=fn;},removeEventListener(n,fn){assert.equal(this.input,fn);delete this.input;}};
 class DocsView { constructor(type){assert.equal(type,'folders');}setIncludeFolders(v){assert.equal(v,true);return this;}setSelectFolderEnabled(v){assert.equal(v,true);return this;}setMode(m){assert.equal(m,'list');return this;} }
 class PickerBuilder {setAppId(id){assert.equal(id,'31217688498');return this;}setDeveloperKey(k){assert.equal(k,exampleKey);return this;}setOAuthToken(t){assert.equal(t,'synthetic-not-a-real-token');return this;}setOrigin(s){assert.equal(s,origin);return this;}addView(v){assert.ok(v instanceof DocsView);return this;}setCallback(p){state.pick=p;return this;}build(){return {setVisible(v){assert.equal(v,true);state.opens++;}};} }
 const picker={DocsView,PickerBuilder,DocsViewMode:{LIST:'list'},ViewId:{FOLDERS:'folders'},Response:{ACTION:'action',DOCUMENTS:'docs'},Document:{NAME:'name'},Action:{CANCEL:'cancel',PICKED:'picked'}};
 const oauth2={initTokenClient(o){state.oauth++;state.token=o;return {requestAccessToken(opt){assert.equal(opt.prompt,'select_account');state.requests++;}};},hasGrantedAllScopes(o,s){assert.equal(s,scope);return o.allowed;}};
 const gapi={load(name,o){assert.equal(name,'picker');o.callback();}};
 const sandbox={document:{querySelector(s){return {'#selectFolder':button,'#folderStatus':status,'#operatorKey':operatorKey,'#pickerKey':pickerKey}[s];}},location:{origin:site},window:{google:{picker,accounts:{oauth2}},gapi},fetch:async (url,opts)=>{state.fetches++;assert.equal(url,'./owner-drive-picker-config.json');assert.equal(opts.redirect,'error');return {ok:true,json:async()=>({pickerBrowserKey:key})};}};
 await vm.runInNewContext(source,sandbox);
 return {state,status,button,operatorKey,pickerKey};
}
test('owner folder picker is disabled without its restricted key and outside production origin',async()=>{
 const a=await harness({key:''});assert.match(a.status.textContent,/Waiting for the administrator/);assert.equal(a.button.disabled,true);assert.equal(a.state.oauth,0);assert.equal(a.operatorKey.hidden,false);
 const b=await harness({site:'https://wrong.example'});assert.match(b.status.textContent,/official/);assert.equal(b.state.fetches,0);
 assert.match(page,/name="robots" content="noindex,nofollow"/);
});
test('user click alone starts non-broad folder grant and never changes destination',async()=>{
 const {state,status,button}=await harness();
 assert.equal(state.requests,0);
 assert.equal(state.token.scope,scope);
 assert.equal(state.token.include_granted_scopes,false);
 button.click();assert.equal(state.requests,1);
 state.token.callback({error:'denied'});assert.equal(state.opens,0);
 button.click();
 state.token.callback({access_token:'synthetic-not-a-real-token',allowed:true});assert.equal(state.opens,1);
 state.pick({action:'picked',docs:[{name:'Otherwise named folder'}]});
 assert.match(status.textContent,/destination was not changed/);
 state.pick({action:'picked',docs:[{name:'Mnemosyne - Private Storage'}]});
 assert.match(status.textContent,/still needs to verify/);
 assert.equal(state.fetches,1);
});

test('a restricted key may be loaded into memory for this tab, without a durable secret',async()=>{
 const a=await harness({key:''});a.pickerKey.value=exampleKey;a.pickerKey.input();
 await Promise.resolve();await Promise.resolve();
 assert.equal(a.pickerKey.value,'');assert.equal(a.operatorKey.hidden,true);assert.equal(a.state.oauth,1);assert.equal(a.state.requests,0);
});
