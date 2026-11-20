/**
 * Palettes and light/dark mode. Colours live in styles.css (one source of
 * truth, contrast-tested in core/tests/ui-theme.test.mjs); this module only
 * picks, remembers and applies a palette. boot-theme.js applies the stored
 * choice before first paint so there is no flash.
 */
export const PALETTES = Object.freeze([
  {id:'aurora', name:'Aurora'}, {id:'ocean', name:'Ocean'}, {id:'rose', name:'Rose'}, {id:'sage', name:'Sage'},
  {id:'amber', name:'Amber'}, {id:'lavender', name:'Lavender'}, {id:'ice', name:'Ice'}, {id:'graphite', name:'Graphite'},
]);
export const MODES = Object.freeze(['auto', 'light', 'dark']);
export const THEME_KEY = 'mnemosyne.theme', MODE_KEY = 'mnemosyne.mode';

/** First run: Aurora, following the OS light/dark setting. */
export function resolveTheme({storedTheme=null, storedMode=null, prefersLight=false}={}){
  const theme = PALETTES.some(p => p.id === storedTheme) ? storedTheme : 'aurora';
  const choice = MODES.includes(storedMode) ? storedMode : 'auto';
  const mode = choice === 'auto' ? (prefersLight ? 'light' : 'dark') : choice;
  return {theme, choice, mode};
}

function safeGet(storage, key){ try{ return storage?.getItem(key) ?? null; }catch{ return null; } }
function safeSet(storage, key, value){ try{ storage?.setItem(key, value); }catch{} }

export function createThemeController({root=globalThis.document?.documentElement, storage=globalThis.localStorage, media=globalThis.matchMedia?.('(prefers-color-scheme: light)'), onChange=()=>{}}={}){
  let current = resolveTheme({storedTheme:safeGet(storage, THEME_KEY), storedMode:safeGet(storage, MODE_KEY), prefersLight:!!media?.matches});
  const apply = () => {
    if(root){ root.dataset.theme = current.theme; root.dataset.mode = current.mode; }
    const meta = globalThis.document?.querySelector('meta[name="theme-color"]');
    if(meta) meta.content = current.mode === 'dark' ? '#0b0d14' : '#eef2f8';
    onChange(current);
  };
  media?.addEventListener?.('change', event => {
    if(current.choice !== 'auto') return;
    current = {...current, mode:event.matches ? 'light' : 'dark'}; apply();
  });
  apply();
  return {
    get: () => current,
    setTheme(theme){ if(!PALETTES.some(p => p.id === theme)) return; safeSet(storage, THEME_KEY, theme); current = {...current, theme}; apply(); },
    setMode(choice){ if(!MODES.includes(choice)) return; safeSet(storage, MODE_KEY, choice);
      current = resolveTheme({storedTheme:current.theme, storedMode:choice, prefersLight:!!media?.matches}); apply(); },
  };
}
