import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PALETTES,resolveTheme,createThemeController} from '../../web/ui/theme.js';

const css=await readFile(new URL('../../web/styles.css',import.meta.url),'utf8');
const boot=await readFile(new URL('../../web/boot-theme.js',import.meta.url),'utf8');
const blocks=[...css.matchAll(/(^|\n)(:root|\[data-[^{]+)\{([^}]*)\}/g)].map(m=>({sel:m[2].trim(),vars:Object.fromEntries([...m[3].matchAll(/--([\w-]+):([^;]+);?/g)].map(v=>[v[1],v[2].trim()]))}));
function tokens(theme,mode){
  const out={};
  for(const b of blocks){
    const s=b.sel;
    const ok=s===':root'||s===`[data-mode=${mode}]`||s===`[data-theme=${theme}]`||s===`[data-mode=${mode}][data-theme=${theme}]`;
    if(ok)Object.assign(out,b.vars);
  }
  return out;
}
function rgba(value){
  value=value.trim();
  let m=value.match(/^#([0-9a-f]{3,8})$/i);
  if(m){let h=m[1];if(h.length<=4)h=[...h].map(c=>c+c).join('');const n=[0,2,4,6].map(i=>parseInt(h.slice(i,i+2)||'ff',16));return [n[0],n[1],n[2],n[3]/255];}
  m=value.match(/^rgba?\(([^)]+)\)$/);if(m){const p=m[1].split(',').map(Number);return [p[0],p[1],p[2],p[3]??1];}
  throw new Error('Unparsed colour '+value);
}
const over=(top,bottom)=>{const a=top[3];return [0,1,2].map(i=>top[i]*a+bottom[i]*(1-a)).concat(1);};
const lum=c=>{const [r,g,b]=c.slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4;});return .2126*r+.7152*g+.0722*b;};
const contrast=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05);};

test('at least 8 palettes, each defined in light and dark',()=>{
  assert.ok(PALETTES.length>=8);
  for(const {id} of PALETTES){
    assert.ok(boot.includes(`'${id}'`),`boot-theme knows ${id}`);
    for(const mode of ['light','dark']){const t=tokens(id,mode);for(const k of ['bg','ink','ink2','a1','a2','a3','accent-ink','glass','on-accent'])assert.ok(t[k],`${id}/${mode} defines --${k}`);}
  }
});

test('text is WCAG AA readable in every palette and mode, even over the brightest ambient light',()=>{
  const report=[],failures=[];
  for(const {id} of PALETTES)for(const mode of ['light','dark']){
    const t=tokens(id,mode),bg=rgba(t.bg),blob=Number(t.blob);
    // Worst cases: text straight on the background where an accent field peaks,
    // and text on a glass panel above that same spot.
    const surfaces=[bg,...['a1','a2','a3'].map(a=>over([...rgba(t[a]).slice(0,3),blob],bg))];
    const glassed=surfaces.map(s=>over(rgba(t.glass),s));
    for(const s of [...surfaces,...glassed]){
      for(const [name,min] of [['ink',7],['ink2',4.5],['accent-ink',4.5]]){
        const c=contrast(rgba(t[name]),s);report.push(c);
        if(c<min)failures.push(`${id}/${mode} --${name} ${c.toFixed(2)} < ${min}`);
      }
    }
    for(const a of ['a1','a2','a3']){const c=contrast(rgba(t['on-accent']),rgba(t[a]));if(c<4.5)failures.push(`${id}/${mode} on-accent over --${a} ${c.toFixed(2)}`);}
  }
  assert.deepEqual([...new Set(failures)],[]);assert.ok(report.length>100);
});

test('first run follows the OS setting; a stored choice wins and persists',()=>{
  assert.deepEqual(resolveTheme({prefersLight:true}),{theme:'aurora',choice:'auto',mode:'light'});
  assert.deepEqual(resolveTheme({prefersLight:false}),{theme:'aurora',choice:'auto',mode:'dark'});
  assert.deepEqual(resolveTheme({storedTheme:'rose',storedMode:'light',prefersLight:false}),{theme:'rose',choice:'light',mode:'light'});
  assert.equal(resolveTheme({storedTheme:'nope'}).theme,'aurora');
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
  const root={dataset:{}};let listener;const media={matches:true,addEventListener:(e,f)=>{listener=f;}};
  const ctl=createThemeController({root,storage,media});
  assert.deepEqual(root.dataset,{theme:'aurora',mode:'light'});
  listener({matches:false});assert.equal(root.dataset.mode,'dark','auto tracks the OS live');
  ctl.setTheme('sage');ctl.setMode('light');
  assert.equal(store.get('mnemosyne.theme'),'sage');assert.equal(store.get('mnemosyne.mode'),'light');
  listener({matches:false});assert.equal(root.dataset.mode,'light','explicit choice ignores the OS');
});

test('reduced motion is respected',()=>{
  assert.match(css,/prefers-reduced-motion:reduce\)\{[^}]*animation:none!important/);
});
