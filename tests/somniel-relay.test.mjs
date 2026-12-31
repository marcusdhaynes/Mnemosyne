import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { webcrypto, createHash } from 'node:crypto';
const base='https://marcusdhaynes.github.io/Mnemosyne/', portal='https://marcusdhaynes.github.io/Somniel/somniel-login/account/';
const storage=()=>{const m=new Map();return{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const html=fs.readFileSync(new URL('../web/index.html',import.meta.url),'utf8');
const source=html.match(/<script>\s*(\/\* Somniel Login host adapter for Mnemosyne\.[\s\S]*?)<\/script>/)[1];
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function harness(href,tab=storage(),flags={google:true,'custom:telegram':true}){
 let url=new URL(href),assigned=null,exchanges=[],direct=[];
 const locals=storage(),elements=new Map();
 function el(id){
   if(elements.has(id))return elements.get(id);
   const e={id,dataset:{},style:{},children:[],hidden:false,disabled:false,checked:false,parentNode:null,textContent:'',listeners:{},attrs:new Map(),
   append(...children){for(const c of children){this.children.push(c);if(c&&typeof c==='object')c.parentNode=this;}},
   addEventListener(name,fn){this.listeners[name]=fn;},querySelector:sel=>el(sel),querySelectorAll:()=>[el('google'),el('telegram')],
   setAttribute(k,v){this.attrs.set(k,v);},hasAttribute(k){return this.attrs.has(k);},removeAttribute(k){this.attrs.delete(k);},
   close(){this.open=false;},showModal(){this.open=true;}};
   elements.set(id,e);return e;
 }
 el('google').dataset={providerId:'google'};el('telegram').dataset={providerId:'telegram'};
 const location={get href(){return url.href;},get origin(){return url.origin;},get pathname(){return url.pathname;},get hash(){return url.hash;},assign(v){assigned=v;}};
 const window={dispatchEvent(){}};window.top=window;
 const document={readyState:'complete',body:el('body'),createElement:tag=>el(tag+Math.random()),addEventListener(){}};
 class Identity{constructor(){this.signedIn=false;this.sessionKey='mnemosyne.session';}
   async providers(){return {...flags};}async restore(){return false;}
   async exchangeCode(code,verifier){exchanges.push({code,verifier});this.signedIn=true;}
   async getUser(){return {id:'synthetic',email:'test@example.invalid'};}
 }
 const ctx=vm.createContext({window,document,sessionStorage:tab,localStorage:locals,location,history:{replaceState(_a,_b,v){url=new URL(v,url);}},crypto:webcrypto,TextEncoder,URL,URLSearchParams,btoa,CustomEvent:class{},setTimeout});
 const modules=[
   {PROVIDERS:[{id:'google',auth:'google'},{id:'telegram',auth:'custom:telegram'}],mountSomnielLogin(root){root.setAttribute('data-somniel-login','');},showSomnielSignIn(){},showSomnielAccount(){},applyProviderAvailability(){}},
   {SomnielIdentity:Identity,SHARED_SESSION_KEY:'shared',oauthURL(...args){direct.push(args);return 'https://example.invalid/authorize';}},
   {readUsername:async()=>''}
 ];
 async function importModule(spec){const values=modules[spec.includes('panel.mjs')?0:spec.includes('identity.mjs')?1:2];const m=new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v] of Object.entries(values))this.setExport(k,v);},{context:ctx});await m.link(()=>{});await m.evaluate();return m;}
 const mod=new vm.SourceTextModule(source,{context:ctx,importModuleDynamically:importModule});await mod.link(()=>{});await mod.evaluate();
 window.MnemosyneSomniel.open();
 await window.MnemosyneSomniel.ready;await sleep(10);
 return {tab,flags,exchanges,direct,get assigned(){return assigned;},get href(){return url.href;},async start(p){await el(p).listeners.click();for(let i=0;i<100&&!assigned;i++)await sleep(5);},user:window.MnemosyneSomniel.user};
}
for (const [button,provider] of [['google','google'],['telegram','custom:telegram']]) test('exact hosted '+button+' start and one-use relay return',async()=>{
 const app=await harness(base);await app.start(button);
 const relay=new URL(app.assigned),p=new URLSearchParams(relay.hash.slice(1));
 assert.equal(relay.origin+relay.pathname,portal);assert.equal(p.get('mnemosyne_oauth'),'1');assert.equal(p.get('origin'),'https://marcusdhaynes.github.io');assert.equal(p.get('provider'),provider);
 assert.match(p.get('nonce'),/^[A-Za-z0-9_-]{32}$/);assert.match(p.get('challenge'),/^[A-Za-z0-9_-]{43}$/);
 const pending=JSON.parse(app.tab.getItem('mnemosyne.somniel.pkce.v1'));assert.equal(createHash('sha256').update(pending.verifier).digest('base64url'),p.get('challenge'));assert.deepEqual(app.direct,[]);
 const wrong=await harness(base+'?mnemosyne_oauth='+'X'.repeat(32)+'&code=fake',app.tab);assert.deepEqual(wrong.exchanges,[]);assert.equal(wrong.href,base);
 const right=await harness(base+'?mnemosyne_oauth='+pending.nonce+'&code=synthetic-code',app.tab);assert.deepEqual(right.exchanges,[{code:'synthetic-code',verifier:pending.verifier}]);assert.equal(right.user().id,'synthetic');assert.equal(right.href,base);
 const replay=await harness(base+'?mnemosyne_oauth='+pending.nonce+'&code=synthetic-code',app.tab);assert.deepEqual(replay.exchanges,[]);
});
test('duplicate code rejected, wrong origin never exchanges, disabling provider blocks initiation',async()=>{
 const app=await harness(base);await app.start('google');const pending=JSON.parse(app.tab.getItem('mnemosyne.somniel.pkce.v1'));
 const wrongSite=await harness(base+'different/?mnemosyne_oauth='+pending.nonce+'&code=synthetic-code',app.tab);assert.deepEqual(wrongSite.exchanges,[]);
 const duplicate=await harness(base+'?mnemosyne_oauth='+pending.nonce+'&code=one&code=two',app.tab);assert.deepEqual(duplicate.exchanges,[]);
 const blocked=await harness(base);blocked.flags.google=false;await blocked.start('google');assert.equal(blocked.assigned,null);assert.equal(blocked.tab.getItem('mnemosyne.somniel.pkce.v1'),null);
});
