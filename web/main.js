/**
 * Mnemosyne web UI: Add → instant preview → alternate organizations + manual
 * changes (Deltos four-way swipe and fan) → Commit, with Undo everywhere.
 * Always-visible controls: ＋ Add · Search (filter chips) · view switcher ·
 * Organize/Commit · palette & settings. Everything else lives in chips,
 * gestures, keyboard shortcuts or an overflow menu.
 */
import * as db from './db.js';
import {mediaKind,formattedDate,monthKey,monthLabel,formatBytes,visibleItems,duplicateSets} from './organizer.js';
import {digestFile,createThumbnail,capturedAt} from './media.js';
import {proposeOrganization,applyAutomatic,applyReviewLabels,dismissReviewLabels,reviewSummary} from './intelligence.js';
import {expandImports} from './archives.js';
import {resolveMedia} from './formats/index.js';
import {SOURCES} from './sources.js';
import {applyAlbumPlan,undoAlbumPlan} from './commit.js';
import {DEFAULT_EDITS,normalizedEdits,photoFilter,renderEditedBlob} from './editor.js';
import {detectLocalFaces,faceDetectorAvailable,makeFaceReview} from './recognition.js';
import {createThemeController,PALETTES} from './ui/theme.js';
import {createHistory,historyKey} from './ui/history.js';
import {attachGestures} from './ui/fan.js';
import {rankSuggestions} from './ui/gesture.js';
import {SCHEMES,UNDECIDED,buildPreview,tilesOf,companionsOf,commitPlan,groupsContaining} from './ui/preview.js';

const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const USER_REVIEW = 'Needs a look';
const VIEWS = [{id:'all', label:'All'}, ...SCHEMES.map(s => ({id:s.id, label:s.label}))];
const SCOPES = [
  ['favorites','Favorites','♥'],['videos','Videos','▷'],['shorts','Shorts','▶'],['screenshots','Screenshots','▣'],
  ['recent','Recently added','◷'],['review',USER_REVIEW,'◌'],['duplicates','Duplicates','⧉'],['trash','Trash','♲'],
];
const SORTS = [['newest','Newest first'],['oldest','Oldest first'],['name','By name']];
const TILE_SIZES = [118, 172, 236];
const GROUP_PREVIEW = 8, GROUP_EXPANDED = 120;

const state = {
  photos:[], albums:[], view:'all', scope:null, albumId:null, query:'', sort:'newest', tileSize:1,
  filtered:[], navList:[], rendered:0, renderGen:0, thumbUrls:new Map(), observer:null,
  openPhoto:null, viewerUrl:null, slideshow:null, importing:false,
  proposals:null, overrides:Object.fromEntries(SCHEMES.map(s => [s.id, new Map()])), expanded:new Set(),
  recent:[], justImported:false, preview:null,
};
const history = createHistory({onChange:s => {
  $('#undo-btn').disabled = !s.canUndo; $('#redo-btn').disabled = !s.canRedo;
  $('#undo-btn').title = s.undoLabel ? `Undo ${s.undoLabel} (Ctrl/⌘+Z)` : 'Undo (Ctrl/⌘+Z)';
  $('#redo-btn').title = s.redoLabel ? `Redo ${s.redoLabel} (Shift+Ctrl/⌘+Z)` : 'Redo (Shift+Ctrl/⌘+Z)';
  $('#undo-bar').classList.toggle('on', s.canUndo || s.canRedo);
}});
const theme = createThemeController({onChange:() => { if($('.popover.theme')) renderThemePopover($('.popover.theme')); }});

/* ── Small UI services ─────────────────────────────────── */
let toastTimer;
function toast(message, actionLabel, action){
  const host = $('#toast'); host.replaceChildren(Object.assign(document.createElement('span'), {textContent:message}));
  if(actionLabel){ const b = document.createElement('button'); b.textContent = actionLabel; b.onclick = () => { host.classList.remove('show'); action?.(); }; host.append(b); }
  host.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => host.classList.remove('show'), 4800);
}
function setBusy(visible, message='', percent=0){
  let el = $('#progress');
  if(!el && visible){ el = document.createElement('div'); el.id = 'progress'; el.className = 'progress glass solid'; el.setAttribute('role', 'status'); el.innerHTML = '<div id="progress-label"></div><div class="bar"><i id="progress-meter"></i></div>'; document.body.append(el); }
  if(!el) return; el.hidden = !visible;
  if(visible){ $('#progress-label').textContent = message; $('#progress-meter').style.width = percent + '%'; }
}
function closeLayers(){
  $('#layer-root').replaceChildren();
  if(state.slideshow){ clearInterval(state.slideshow); state.slideshow = null; }
  if(state.viewerUrl){ URL.revokeObjectURL(state.viewerUrl); state.viewerUrl = null; }
  state.openPhoto = null;
}
function closePopovers(){ $$('.popover').forEach(p => p.remove()); }
function sheet(html, {narrow=false, label='Dialog'}={}){
  closePopovers();
  const root = $('#layer-root');
  const keep = $('.viewer', root);   // a sheet opened from the viewer stacks above it
  const wrap = document.createElement('div'); wrap.className = 'scrim';
  wrap.innerHTML = `<section class="sheet glass solid${narrow ? ' narrow' : ''}" role="dialog" aria-modal="true" aria-label="${esc(label)}"><button class="icon-btn close" data-close aria-label="Close">×</button>${html}</section>`;
  if(!keep) root.replaceChildren();
  root.append(wrap);
  const close = () => wrap.remove();
  $('[data-close]', wrap).onclick = close;
  wrap.addEventListener('pointerdown', e => { if(e.target === wrap) close(); });
  setTimeout(() => $('input:not([type=checkbox]),button.primary', wrap)?.focus(), 30);
  return {el:wrap, close};
}
function popover(anchor, html, cls=''){
  closePopovers();
  const el = document.createElement('div'); el.className = `popover glass solid ${cls}`; el.setAttribute('role', 'dialog'); el.innerHTML = html;
  document.body.append(el);
  const r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.right - w)) + 'px';
  el.style.top = (r.bottom + h + 10 > innerHeight ? Math.max(12, r.top - h - 10) : r.bottom + 10) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', function off(e){ if(!el.contains(e.target) && e.target !== anchor){ el.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
  return el;
}
function ask(title, {label='Name', placeholder='', value='', submit='Save'}={}){
  return new Promise(resolve => {
    const s = sheet(`<h2>${esc(title)}</h2><form><input class="field" maxlength="80" aria-label="${esc(label)}" placeholder="${esc(placeholder)}" value="${esc(value)}" required autocomplete="off"/><div class="actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary" type="submit">${esc(submit)}</button></div></form>`, {narrow:true, label:title});
    let done = false; const finish = v => { if(done) return; done = true; s.close(); resolve(v); };
    $('form', s.el).onsubmit = e => { e.preventDefault(); const v = $('input', s.el).value.trim(); if(v) finish(v); };
    $('[data-cancel]', s.el).onclick = () => finish(null);
    $('[data-close]', s.el).onclick = () => finish(null);
    new MutationObserver((_, o) => { if(!s.el.isConnected){ o.disconnect(); finish(null); } }).observe($('#layer-root'), {childList:true});
  });
}

/* ── Data helpers ──────────────────────────────────────── */
const photoById = id => state.photos.find(p => p.id === id);
function replacePhotos(copies){ const byId = new Map(copies.map(p => [p.id, p])); state.photos = state.photos.map(p => byId.get(p.id) || p); }
async function savePhotos(list){ if(list.length) await db.putPhotoBatch(list); }
function trimThumbCache(){ if(state.thumbUrls.size < 2400) return; for(const [id, url] of [...state.thumbUrls].slice(0, 800)){ URL.revokeObjectURL(url); state.thumbUrls.delete(id); } }

/* ── Rendering ─────────────────────────────────────────── */
function renderViews(){
  $('#views').innerHTML = VIEWS.map(v => `<button role="tab" data-view="${v.id}" aria-selected="${state.view === v.id}">${v.label}</button>`).join('');
}
function renderTokens(){
  const host = $('#search-tokens'); const tokens = [];
  if(state.scope){ const s = SCOPES.find(x => x[0] === state.scope); tokens.push([s ? s[1] : state.scope, 'scope']); }
  if(state.albumId){ tokens.push([state.albums.find(a => a.id === state.albumId)?.name || 'Album', 'album']); }
  if(state.sort !== 'newest') tokens.push([SORTS.find(s => s[0] === state.sort)[1], 'sort']);
  host.innerHTML = tokens.map(([label, key]) => `<span class="token">${esc(label)}<button type="button" data-clear="${key}" aria-label="Remove ${esc(label)} filter">×</button></span>`).join('');
}
function renderChips(){
  const active = state.photos.filter(p => !p.deletedAt);
  const counts = {favorites:active.filter(p => p.favorite).length, review:reviewSummary(active).media, duplicates:duplicateSets(active).reduce((n, a) => n + a.length, 0), trash:state.photos.filter(p => p.deletedAt).length};
  const chip = (id, label, icon, pressed, kind) => `<button class="chip" data-chip="${kind}:${esc(id)}" aria-pressed="${pressed}"><span aria-hidden="true">${icon}</span>${esc(label)}${counts[id] ? ` <small>${counts[id].toLocaleString()}</small>` : ''}</button>`;
  $('#chips').innerHTML = `<h4>Show</h4><div class="chip-row">${SCOPES.map(([id, label, icon]) => chip(id, label, icon, state.scope === id, 'scope')).join('')}</div>`
    + (state.albums.length ? `<h4>Albums</h4><div class="chip-row">${state.albums.map(a => chip(a.id, a.name, '▤', state.albumId === a.id, 'album')).join('')}</div>` : '')
    + `<h4>Sort</h4><div class="chip-row">${SORTS.map(([id, label]) => chip(id, label, '↕', state.sort === id, 'sort')).join('')}</div>`;
}
function currentSet(){
  const view = state.albumId ? 'album' : state.scope || 'library';
  let list = visibleItems(state.photos, {view, albumId:state.albumId, query:state.query, sort:state.sort});
  if(state.scope === 'recent') list = list.slice().sort((a, b) => b.importedAt - a.importedAt);
  return list;
}
function renderMainPill(){
  const pill = $('#main-pill'), any = state.photos.some(p => !p.deletedAt);
  pill.hidden = !any || state.scope === 'trash';
  if(pill.hidden) return;
  if(state.view === 'all'){ pill.dataset.state = 'organize'; pill.innerHTML = '<span aria-hidden="true">✦</span> Organize'; pill.setAttribute('aria-label', 'Organize: preview albums'); return; }
  const {plan, albums} = commitPlan(state.preview, {albums:state.albums, photos:state.photos, newId:() => 'x'});
  const photos = new Set(plan.ops.map(o => o.item_id)).size;
  if(plan.ops.length){ pill.dataset.state = 'commit'; pill.innerHTML = `Commit <span class="count">${albums}</span> album${albums === 1 ? '' : 's'}`; pill.setAttribute('aria-label', `Commit ${albums} albums with ${photos} photos`); }
  else { pill.dataset.state = 'done'; pill.innerHTML = '<span aria-hidden="true">✓</span> All organized'; pill.setAttribute('aria-label', 'Everything shown is already in albums'); }
}
function render({keepScroll=false}={}){
  const scroll = $('#scroll'), top = scroll.scrollTop;
  state.renderGen++;
  if(state.observer){ state.observer.disconnect(); state.observer = null; }
  document.documentElement.style.setProperty('--tile', TILE_SIZES[state.tileSize] + 'px');
  renderViews(); renderTokens(); renderChips();
  const page = $('#page');
  const hasPhotos = state.photos.some(p => !p.deletedAt);
  if(!hasPhotos && !state.scope){ state.preview = null; renderWelcome(page); renderMainPill(); return; }
  state.filtered = currentSet();
  if(state.view === 'all' || state.scope === 'trash') renderGrid(page); else renderPreview(page);
  renderMainPill();
  if(keepScroll) scroll.scrollTop = top; else scroll.scrollTop = 0;
}

function sourceCards(){
  return `<div class="sources">${SOURCES.map(s => {
    const ready = s.availability === 'ready';
    const short = {device:'Photos and videos from this computer', folder:'Folders, phones, cameras and SD cards plugged in as drives', zip:'Takeout, Instagram, Facebook, Snapchat or TikTok exports', nas:'External disks and network drives'}[s.id] || s.detail.split('. ')[0] + '.';
    const initials = s.name.split(/[\s/&]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('');
    return `<button class="source" data-source="${s.id}" ${ready ? '' : `disabled aria-disabled="true"`} title="${esc(s.detail)}"><span class="ic" aria-hidden="true">${esc(initials)}</span><b>${esc(s.name)}</b><small>${esc(short)}</small>${ready ? '' : `<span class="tag">${s.availability === 'native' ? 'Desktop app' : 'Needs setup'}</span>`}</button>`;
  }).join('')}</div>`;
}
function renderWelcome(page){
  page.innerHTML = `<section class="welcome"><h1>Where are your photos?</h1><p class="sub">Pick a place. Mnemosyne previews the organization instantly, and nothing moves until you commit.</p>${sourceCards()}<p class="drop-hint">Or drop photos, folders and export ZIPs anywhere on this window.</p></section>`;
  bindSources(page);
}
function bindSources(root, after=() => {}){
  $$('[data-source]', root).forEach(el => el.onclick = () => {
    after(); const id = el.dataset.source;
    if(id === 'folder' || id === 'nas') $('#folder-input').click(); else if(id === 'zip') $('#archive-input').click(); else $('#file-input').click();
  });
}

function heading(title, sub, extra=''){ return `<div class="page-head"><div><h1>${title}</h1><p class="sub">${sub}</p></div>${extra}</div>`; }
function libraryLine(){
  const active = state.photos.filter(p => !p.deletedAt), review = reviewSummary(active).media;
  return `<b>${tilesOf(state.photos).length.toLocaleString()}</b> items · <b>${state.albums.length}</b> album${state.albums.length === 1 ? '' : 's'}${review ? ` · <b>${review}</b> need a look` : ''}`;
}
function renderGrid(page){
  const scopeLabel = state.scope ? SCOPES.find(s => s[0] === state.scope)?.[1] : null;
  const title = state.albumId ? esc(state.albums.find(a => a.id === state.albumId)?.name || 'Album') : scopeLabel ? esc(scopeLabel) : state.query ? `“${esc(state.query)}”` : 'Your library';
  const sub = state.scope === 'trash' ? 'Items here can be restored from the viewer’s ⋯ menu, or with Undo.' : state.filtered.length ? `${libraryLine()} · Drag a photo right for albums, left for ${USER_REVIEW}, up to favorite, down to Trash.` : 'Nothing matches yet.';
  page.innerHTML = heading(title, sub) + '<div class="grid" id="grid"></div>';
  state.navList = state.filtered; state.rendered = 0;
  appendPage();
}
function tileHTML(item, badge){
  return `<div class="tile" role="button" tabindex="0" data-id="${esc(item.id)}" aria-label="${esc(item.name)}${item.favorite ? ', favorite' : ''}">`
    + `<span class="ph" aria-hidden="true">${item.kind === 'video' ? '▷' : '◈'}</span>`
    + (badge ? `<span class="badge ${badge.kind}">${esc(badge.label)}</span>` : '')
    + (item.favorite ? '<span class="fav-mark" aria-hidden="true">♥</span>' : '')
    + '<span class="stamp" aria-hidden="true"></span></div>';
}
async function hydrate(root, items){
  const gen = state.renderGen;
  const missing = items.filter(i => !state.thumbUrls.has(i.id));
  if(missing.length){
    const media = await db.mediaBatch(missing.map(i => i.id)).catch(() => []);
    missing.forEach((item, i) => { const t = media[i]?.thumbnail; if(t) state.thumbUrls.set(item.id, URL.createObjectURL(t)); });
    trimThumbCache();
  }
  if(gen !== state.renderGen) return;
  for(const item of items){
    const url = state.thumbUrls.get(item.id); if(!url) continue;
    for(const tile of root.querySelectorAll(`.tile[data-id="${CSS.escape(item.id)}"]`)){
      if(tile.querySelector('img')) continue;
      const img = new Image(); img.src = url; img.alt = ''; img.decoding = 'async'; img.loading = 'lazy'; img.draggable = false;
      tile.querySelector('.ph')?.replaceWith(img);
    }
  }
}
function appendPage(){
  const grid = $('#grid'); if(!grid) return;
  const start = state.rendered, end = Math.min(start + 96, state.filtered.length); if(start >= end) return;
  const tiles = new Map(tilesOf(state.filtered.slice(start, end), {library:state.photos}).map(t => [t.item.id, t]));
  let html = '', last = start ? monthKey(state.filtered[start - 1].takenAt) : null;
  const byDate = state.sort !== 'name' && state.scope !== 'recent';
  for(let i = start; i < end; i++){
    const item = state.filtered[i], t = tiles.get(item.id) || {item, badge:null};
    if(byDate){ const m = monthKey(item.takenAt); if(m !== last){ html += `<div class="month">${monthLabel(m)}</div>`; last = m; } }
    html += tileHTML(item, t.badge);
  }
  grid.insertAdjacentHTML('beforeend', html);
  state.rendered = end;
  hydrate(grid, state.filtered.slice(start, end));
  if(end < state.filtered.length){
    const sentinel = document.createElement('div'); sentinel.style.cssText = 'grid-column:1/-1;height:1px'; grid.append(sentinel);
    state.observer = new IntersectionObserver(es => { if(es[0]?.isIntersecting){ state.observer.disconnect(); sentinel.remove(); appendPage(); } }, {root:$('#scroll'), rootMargin:'600px'});
    state.observer.observe(sentinel);
  }
}

function renderPreview(page){
  const scheme = state.view;
  state.preview = buildPreview({photos:state.filtered, library:state.photos, scheme, proposals:state.proposals, overrides:state.overrides[scheme]});
  const p = state.preview;
  const title = state.justImported ? 'Here’s your library, organized' : `Organized by ${p.label}`;
  const sub = `${libraryLine()} · Drag a photo right for album suggestions, left for ${USER_REVIEW}, up to favorite, down to Trash.`;
  const note = p.source === 'engine'
    ? `<span class="source-note"><i></i>Sorting engine · ${Math.round(p.completeness * 100)}% analyzed${p.missing ? ` · ${p.missing} not imported here` : ''}</span>`
    : `<span class="source-note"><i></i>Quick sort from dates, places and file types</span>`;
  page.innerHTML = heading(title, sub, note) + `<div class="bar" aria-hidden="true"><i style="width:0"></i></div><div class="groups" id="groups"></div>`;
  requestAnimationFrame(() => { const bar = $('.bar i', page); if(bar) bar.style.width = Math.round((p.source === 'engine' ? p.completeness : 1) * 100) + '%'; });
  const host = $('#groups'); const nav = []; const visible = [];
  if(!p.groups.some(g => g.items.length)){ host.innerHTML = '<div class="group glass empty-note">Nothing to organize in this view.</div>'; }
  for(const g of p.groups){
    if(!g.items.length && g.dashed && p.groups.length > 1) continue;
    const open = state.expanded.has(g.id), limit = open ? GROUP_EXPANDED : GROUP_PREVIEW;
    const shown = g.items.length > limit ? g.items.slice(0, limit - 1) : g.items;
    const extra = g.items.length - shown.length;
    shown.forEach(t => { nav.push(t.item); visible.push(t.item); });
    const conf = g.dashed ? (reviewSummary(g.items.map(t => t.item)).suggestions ? `<button class="chip conf" data-review-studio>Review</button>` : '')
      : g.confidence < 1 ? `<span class="conf">${Math.round(g.confidence * 100)}% sure</span>` : '';
    const el = document.createElement('section');
    el.className = `group glass${g.dashed ? ' undecided' : ''}`; el.dataset.group = g.title;
    el.innerHTML = `<div class="group-hd"><b title="${esc(g.title)}">${esc(g.title)}</b><span>${g.items.length.toLocaleString()}</span>${conf}</div>`
      + `<div class="grid">${shown.map(t => tileHTML(t.item, t.badge)).join('')}${extra > 0 ? `<button class="more" data-expand="${esc(g.id)}" aria-label="Show ${extra} more">+${extra.toLocaleString()}</button>` : open && g.items.length > GROUP_PREVIEW ? `<button class="more" data-collapse="${esc(g.id)}" aria-label="Show fewer">−</button>` : ''}</div>`;
    if(!g.items.length) el.querySelector('.grid').insertAdjacentHTML('beforeend', '<p class="sub" style="grid-column:1/-1;font-size:12.5px">Swipe a photo left to put it here.</p>');
    host.append(el);
  }
  state.navList = nav;
  hydrate(host, visible);
}

/* ── Gestures: the Deltos mapping applied to photos ────── */
function groupTitlesFor(item){ return state.view === 'all' || !state.preview ? [] : groupsContaining(state.preview, item.id); }
function suggestionsFor(item){
  let groups = state.preview?.groups;
  if(!groups){ const scheme = state.proposals?.event || state.proposals?.smart ? 'event' : 'event'; groups = buildPreview({photos:state.photos, scheme, proposals:state.proposals}).groups; }
  const inAlbums = state.albums.filter(a => (item.albumIds || []).includes(a.id)).map(a => a.name);
  return rankSuggestions({item, groups, albums:state.albums, recent:state.recent, exclude:[...groupTitlesFor(item), ...(state.view === 'all' ? inAlbums : [])]});
}
function remember(name){ state.recent = [name, ...state.recent.filter(n => n !== name)].slice(0, 6); }

async function setFavorite(item, value){ item.favorite = value; await db.put('photos', item); }
async function gestureFavorite(item){
  const before = !!item.favorite;
  await history.run({label:'Favorite', apply:() => setFavorite(item, !before).then(() => render({keepScroll:true})), revert:() => setFavorite(item, before).then(() => render({keepScroll:true}))});
  toast(before ? 'Removed from Favorites' : 'Added to Favorites', 'Undo', undo);
}
async function setTrashed(list, stamp){ for(const p of list) p.deletedAt = stamp; await savePhotos(list); }
async function gestureTrash(item, el){
  const list = companionsOf(state.photos, item), stamp = Date.now();
  if(el){ el.classList.add('leaving'); el.style.transform = 'translate3d(0,60px,0) scale(.9)'; await new Promise(r => setTimeout(r, 200)); }
  await history.run({label:'Trash', apply:() => setTrashed(list, stamp).then(() => render({keepScroll:true})), revert:() => setTrashed(list, null).then(() => render({keepScroll:true}))});
  toast('Moved to Trash', 'Undo', undo);
}
async function setUserReview(item, on){
  const rest = (item.reviewSuggestions || []).filter(s => s.label !== USER_REVIEW);
  item.reviewSuggestions = on ? [...rest, {label:USER_REVIEW, reason:'Sent here by you', origin:'user', confidence:null}] : rest;
  await db.put('photos', item);
}
async function gestureReview(item){
  const scheme = state.view, overrides = state.overrides[scheme], had = (item.reviewSuggestions || []).some(s => s.label === USER_REVIEW);
  const prev = overrides?.get(item.id);
  const apply = async () => { await setUserReview(item, true); if(overrides) overrides.set(item.id, UNDECIDED); render({keepScroll:true}); };
  const revert = async () => { await setUserReview(item, had); if(overrides){ if(prev === undefined) overrides.delete(item.id); else overrides.set(item.id, prev); } render({keepScroll:true}); };
  await history.run({label:USER_REVIEW, apply, revert});
  toast(`Sent to ${USER_REVIEW}`, 'Undo', undo);
}
async function ensureAlbum(name){
  let album = state.albums.find(a => a.name.toLowerCase() === name.toLowerCase());
  if(!album){ album = {id:crypto.randomUUID(), name, createdAt:Date.now()}; await db.put('albums', album); state.albums.push(album); return {album, created:true}; }
  return {album, created:false};
}
async function gesturePick(item, hit){
  const name = hit.isNew ? await ask('New album', {label:'Album name', placeholder:'e.g. Lisbon with Amal', submit:'Create & add'}) : hit.name;
  if(!name) return;
  remember(name);
  const hadReview = (item.reviewSuggestions || []).some(s => s.label === USER_REVIEW);
  if(state.view !== 'all'){
    // Preview: a manual change to this organization; nothing is saved until Commit.
    const overrides = state.overrides[state.view], prev = overrides.get(item.id);
    await history.run({label:`Move to ${name}`,
      apply:async () => { overrides.set(item.id, name); if(hadReview) await setUserReview(item, false); render({keepScroll:true}); },
      revert:async () => { if(prev === undefined) overrides.delete(item.id); else overrides.set(item.id, prev); if(hadReview) await setUserReview(item, true); render({keepScroll:true}); }});
    toast(`Moved to ${name}`, 'Undo', undo);
    return;
  }
  const list = companionsOf(state.photos, item);
  let made = null;
  await history.run({label:`Add to ${name}`,
    apply:async () => { const {album, created} = await ensureAlbum(name); if(created) made = album; for(const p of list) p.albumIds = [...new Set([...(p.albumIds || []), album.id])]; if(hadReview) item.reviewSuggestions = (item.reviewSuggestions || []).filter(s => s.label !== USER_REVIEW); await savePhotos(list); render({keepScroll:true}); },
    revert:async () => { const album = state.albums.find(a => a.name.toLowerCase() === name.toLowerCase()); if(album) for(const p of list) p.albumIds = (p.albumIds || []).filter(id => id !== album.id); if(hadReview) await setUserReview(item, true); await savePhotos(list); if(made){ await db.remove('albums', made.id); state.albums = state.albums.filter(a => a.id !== made.id); made = null; } render({keepScroll:true}); }});
  toast(`Added to ${name}`, 'Undo', undo);
}
function onDirection(item, dir, el){
  if(!item) return;
  if(dir === 'up') return gestureFavorite(item);
  if(dir === 'down') return item.deletedAt ? toast('Already in Trash. Restore it from the ⋯ menu.') : gestureTrash(item, el);
  if(dir === 'left') return gestureReview(item);
}
async function undo(){ try{ const e = await history.undo(); if(e) toast(`Undid ${e.label}`); }catch(error){ console.error(error); toast('Could not undo that change.'); } }
async function redo(){ try{ const e = await history.redo(); if(e) toast(`Redid ${e.label}`); }catch(error){ console.error(error); toast('Could not redo that change.'); } }

/* ── Organize / Commit ─────────────────────────────────── */
function organize(){
  const scheme = state.proposals ? (SCHEMES.find(s => s.engine.some(k => state.proposals[k]))?.id || 'event') : 'event';
  state.view = scheme; render();
}
async function commit(){
  const preview = state.preview; if(!preview) return;
  const {plan, created} = commitPlan(preview, {albums:state.albums, photos:state.photos});
  if(!plan.ops.length){ toast('Everything here is already in albums.'); return; }
  const touched = new Set(plan.ops.map(o => o.item_id));
  let journal = null;
  const apply = async () => {
    for(const a of created) if(!state.albums.some(x => x.id === a.id)){ const album = {...a, createdAt:Date.now()}; await db.put('albums', album); state.albums.push(album); }
    const result = applyAlbumPlan(plan, {photos:state.photos, albums:state.albums});
    journal = result.journal;
    const changed = result.catalog.photos.filter(p => touched.has(p.id));
    replacePhotos(changed); await savePhotos(changed); render({keepScroll:true});
  };
  const revert = async () => {
    const result = undoAlbumPlan(journal, {photos:state.photos, albums:state.albums});
    const changed = result.catalog.photos.filter(p => touched.has(p.id));
    replacePhotos(changed); await savePhotos(changed);
    for(const a of created){ await db.remove('albums', a.id); state.albums = state.albums.filter(x => x.id !== a.id); }
    render({keepScroll:true});
  };
  const albums = new Set(plan.ops.map(o => o.album_id)).size;
  await history.run({label:'Commit', apply, revert});
  state.justImported = false;
  toast(`${albums} album${albums === 1 ? '' : 's'} saved · ${touched.size.toLocaleString()} items · originals untouched`, 'Undo', undo);
  renderMainPill();
}

/* ── Import (the format/source logic is Spin's and Anky's) ── */
async function importFiles(inputFiles){
  if(state.importing) return;
  const selected = [...inputFiles]; if(!selected.length) return;
  state.importing = true; let added = 0, skipped = 0, failed = 0;
  const known = new Set(state.photos.filter(p => p.hash && !p.deletedAt).map(p => p.hash));
  setBusy(true, 'Preparing import…', 0);
  try{
    const expanded = await expandImports(selected, {onProgress:(i, total) => { if(i % 64 === 0) setBusy(true, `Unpacking export: ${i.toLocaleString()}/${total.toLocaleString()}…`, 5); }});
    const accepted = expanded.files; if(!accepted.length){ toast('No supported photos or videos in this selection.'); return; }
    setBusy(true, 'Pairing Live Photos, bursts and export dates…', 5);
    const formatOf = new Map();
    try{ for(const item of await resolveMedia([...accepted, ...expanded.sidecars])) for(const f of item.files) if(f.role !== 'sidecar') formatOf.set(f.path, {item, role:f.role}); }
    catch(error){ console.error('Media format grouping failed; importing files individually', error); }
    for(let offset = 0; offset < accepted.length; offset += 16){
      const batch = [];
      for(let i = offset; i < Math.min(offset + 16, accepted.length); i++){
        const file = accepted[i];
        try{
          const hash = await digestFile(file);
          if(hash && known.has(hash)){ skipped++; continue; }
          const preview = await createThumbnail(file), stamp = Date.now();
          const sourcePath = file.virtualPath || file.webkitRelativePath || ''; const format = formatOf.get(sourcePath || file.name);
          const fi = format?.item, primary = format?.role === 'primary';
          const photo = {id:crypto.randomUUID(), name:file.name, kind:mediaKind(file), size:file.size, type:file.type || 'application/octet-stream', folder:sourcePath.split('/').slice(0, -1).join('/'),
            takenAt:fi?.takenAt ?? await capturedAt(file), takenAtSource:fi?.takenAtSource ?? null, mediaGroupId:fi?.id ?? null, mediaRole:format?.role ?? null, formatKind:fi?.kind ?? null, formatTags:fi?.tags ?? [],
            motionVideo:primary ? fi.motionVideo : null, burstId:fi?.burstId ?? null, pairedVideoPath:primary ? fi.pairedVideoPath ?? null : null, coverPath:primary ? fi.coverPath ?? null : null, gps:fi?.gps ?? null,
            importedAt:stamp, hash, phash:preview.phash, width:preview.width, height:preview.height, duration:preview.duration, favorite:false, deletedAt:null, tags:[], people:[], albumIds:[], edits:{...DEFAULT_EDITS}};
          batch.push({photo:applyAutomatic(photo, proposeOrganization(photo)), original:file, thumbnail:preview.thumbnail});
          if(hash) known.add(hash);
        }catch(error){ failed++; console.error('Could not inspect', file.name, error); }
      }
      if(batch.length){
        try{ await db.savePhotoBatch(batch); state.photos.push(...batch.map(x => x.photo)); added += batch.length; }
        catch(error){ failed += batch.length; console.error('Import storage transaction', error); toast('Browser storage may be full. Originals on your device remain untouched.'); break; }
      }
      const completed = Math.min(offset + 16, accepted.length);
      setBusy(true, `Importing ${completed.toLocaleString()} of ${accepted.length.toLocaleString()}`, Math.round(completed / accepted.length * 100));
      await new Promise(r => setTimeout(r, 0));
    }
    if(expanded.reports?.length) console.info('Social export results', expanded.reports);
  }catch(error){ failed++; console.error('Archive import', error); toast(error.message || 'The archive could not be read. Extract it and import the folder.'); }
  finally{ state.importing = false; setBusy(false); for(const id of ['#file-input', '#folder-input', '#archive-input']) $(id).value = ''; }
  // The preview opens by itself: Add → preview → commit.
  if(added){ state.justImported = true; state.scope = null; state.albumId = null; state.query = ''; $('#search-input').value = ''; organize(); } else render();
  toast(`${added.toLocaleString()} added${skipped ? ` · ${skipped.toLocaleString()} exact copies skipped` : ''}${failed ? ` · ${failed} failed` : ''}`);
}

/* ── Viewer: Close, ‹, ›, Favorite, ⋯ ───────────────────── */
async function mediaFor(id){ return db.get('media', id); }
async function openViewer(id, keepSlideshow=false){
  const item = photoById(id); if(!item) return;
  const media = await mediaFor(id); if(!media) return;
  const timer = keepSlideshow ? state.slideshow : null; if(keepSlideshow) state.slideshow = null;
  closeLayers(); closePopovers(); state.slideshow = timer; state.openPhoto = id;
  const url = URL.createObjectURL(media.original); state.viewerUrl = url;
  const root = $('#layer-root');
  root.innerHTML = `<div class="viewer" role="dialog" aria-modal="true" aria-label="Photo viewer">
    <div class="viewer-stage" id="viewer-stage">
      <div class="viewer-tools glass solid">
        <button class="icon-btn" id="v-fav" aria-pressed="${!!item.favorite}" aria-label="${item.favorite ? 'Remove from favorites' : 'Favorite'}" title="Favorite (F)">${item.favorite ? '♥' : '♡'}</button>
        <button class="icon-btn" id="v-more" aria-haspopup="menu" aria-label="More actions" title="More">⋯</button>
        <button class="icon-btn" id="v-close" aria-label="Close viewer" title="Close (Esc)">×</button>
      </div>
      <button class="icon-btn nav-btn prev glass" id="v-prev" aria-label="Previous photo">‹</button>
      <div class="viewer-media" id="viewer-media" data-id="${esc(id)}" style="display:grid;place-items:center;width:100%;height:100%;min-height:0"></div>
      <button class="icon-btn nav-btn next glass" id="v-next" aria-label="Next photo">›</button>
    </div>
    <div class="viewer-caption glass solid"><b>${esc(item.name)}</b><span>${formattedDate(item.takenAt)}</span><span>${formatBytes(item.size)}</span>${item.width && item.height ? `<span>${item.width} × ${item.height}</span>` : ''}${item.deletedAt ? '<span>In Trash</span>' : ''}<span class="tags">${[...(item.people || []), ...(item.tags || [])].slice(0, 4).map(t => `<span>${esc(t)}</span>`).join('')}</span></div>
  </div>`;
  const stage = $('#viewer-media', root);
  if(item.kind === 'video' && item.type.startsWith('video/')){ const v = document.createElement('video'); v.src = url; v.controls = true; stage.append(v); }
  else if(item.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(item.name)){
    const img = new Image(); img.src = url; img.alt = item.name; img.draggable = false; img.style.filter = photoFilter(item.edits); img.style.transform = `rotate(${normalizedEdits(item.edits).rotation}deg)`;
    img.onerror = () => stage.replaceChildren(Object.assign(document.createElement('div'), {className:'ph', textContent:'◈'})); stage.append(img);
  }else stage.innerHTML = '<div class="ph">◈</div>';
  $('#v-close').onclick = closeLayers;
  $('#v-prev').onclick = () => moveViewer(-1); $('#v-next').onclick = () => moveViewer(1);
  $('#v-fav').onclick = async () => { await gestureFavorite(item); openViewer(id); };
  $('#v-more').onclick = e => viewerMenu(e.currentTarget, item, url);
}
function moveViewer(delta){
  const list = state.navList.length ? state.navList : state.filtered; const i = list.findIndex(p => p.id === state.openPhoto);
  if(i < 0 || !list.length){ closeLayers(); return; }
  openViewer(list[(i + delta + list.length) % list.length].id);
}
function viewerMenu(anchor, item, url){
  const image = item.kind === 'image';
  const rows = [['album','▤','Add to album…'],['tag','#','Add tag…'],image && ['person','◉','Name a person…'],image && ['faces','◎','Find faces'],image && ['edit','◈','Edit…'],['export','↓','Export original'],['slideshow','▷','Slideshow'],[item.deletedAt ? 'restore' : 'trash', item.deletedAt ? '↶' : '♲', item.deletedAt ? 'Restore' : 'Move to Trash']].filter(Boolean);
  const pop = popover(anchor, `<div class="menu" role="menu">${rows.map(([id, icon, label]) => `<button role="menuitem" data-act="${id}" class="${id === 'trash' ? 'danger' : ''}"><span aria-hidden="true">${icon}</span>${label}</button>`).join('')}</div>`, 'menu-pop');
  pop.style.zIndex = 75;
  $$('[data-act]', pop).forEach(b => b.onclick = async () => {
    pop.remove(); const act = b.dataset.act;
    if(act === 'album') openAssignAlbum(item.id);
    else if(act === 'tag') addTag(item.id);
    else if(act === 'person') namePerson(item.id);
    else if(act === 'faces') scanPhotoFaces(item.id);
    else if(act === 'edit') openEditStudio(item.id);
    else if(act === 'export'){ const a = document.createElement('a'); a.href = url; a.download = item.name; a.click(); }
    else if(act === 'slideshow') startSlideshow();
    else if(act === 'trash'){ await gestureTrash(item); moveViewer(1); }
    else if(act === 'restore'){ const list = companionsOf(state.photos, item); await history.run({label:'Restore', apply:() => setTrashed(list, null).then(() => render({keepScroll:true})), revert:() => setTrashed(list, Date.now()).then(() => render({keepScroll:true}))}); toast('Restored', 'Undo', undo); closeLayers(); }
  });
  $('button', pop)?.focus();
}
function startSlideshow(){
  const images = (state.navList.length ? state.navList : state.filtered).filter(p => p.kind === 'image');
  if(!images.length){ toast('No photos to show.'); return; }
  let index = Math.max(0, images.findIndex(p => p.id === state.openPhoto));
  openViewer(images[index].id).then(() => { state.slideshow = setInterval(() => { if(!state.openPhoto) return clearInterval(state.slideshow); index = (index + 1) % images.length; openViewer(images[index].id, true); }, 4500); });
}

/* ── Secondary actions (reachable from ⋯, chips and the palette menu) ── */
async function openAssignAlbum(id){
  const photo = photoById(id); if(!photo) return;
  const s = sheet(`<h2>Albums</h2><p>Choose where this belongs. A photo can live in more than one album.</p><div class="rows">${state.albums.map(a => `<label class="row"><input type="checkbox" data-album="${a.id}" ${(photo.albumIds || []).includes(a.id) ? 'checked' : ''}/><span class="grow">${esc(a.name)}</span></label>`).join('') || '<p class="sub">No albums yet.</p>'}</div><div class="actions"><button class="btn" id="al-new">New album…</button><button class="btn primary" id="al-save">Save</button></div>`, {narrow:true, label:'Albums'});
  $('#al-new', s.el).onclick = async () => { const name = await ask('New album', {label:'Album name', submit:'Create'}); if(name){ await ensureAlbum(name); openAssignAlbum(id); } };
  $('#al-save', s.el).onclick = async () => {
    const before = [...(photo.albumIds || [])], after = $$('input[data-album]:checked', s.el).map(x => x.dataset.album); s.close();
    await history.run({label:'Albums', apply:async () => { photo.albumIds = after; await db.put('photos', photo); render({keepScroll:true}); }, revert:async () => { photo.albumIds = before; await db.put('photos', photo); render({keepScroll:true}); }});
    toast('Albums updated', 'Undo', undo);
  };
}
async function addTag(id){
  const photo = photoById(id); if(!photo) return;
  const value = await ask('Add a tag', {label:'Tag', placeholder:'e.g. Tuscany, 2026, Amal', submit:'Add tag'}); if(!value) return;
  const before = [...(photo.tags || [])];
  await history.run({label:'Tag', apply:async () => { photo.tags = [...new Set([...before, value])]; await db.put('photos', photo); render({keepScroll:true}); }, revert:async () => { photo.tags = before; await db.put('photos', photo); render({keepScroll:true}); }});
  toast('Tag added', 'Undo', undo);
}
async function namePerson(id){
  const photo = photoById(id); if(!photo) return;
  const person = await ask('Who is in this photo?', {label:'Person name', placeholder:'A name you choose', submit:'Save'}); if(!person) return;
  const before = [...(photo.people || [])];
  await history.run({label:'Person', apply:async () => { photo.people = [...new Set([...before, person])]; await db.put('photos', photo); render({keepScroll:true}); }, revert:async () => { photo.people = before; await db.put('photos', photo); render({keepScroll:true}); }});
  toast('Name saved on this device only', 'Undo', undo);
}
async function scanPhotoFaces(id){
  const photo = photoById(id); if(!photo || photo.kind !== 'image') return;
  if(!faceDetectorAvailable()){ toast('Face finding is not available in this browser yet.'); return; }
  const media = await db.get('media', id); if(!media?.original) return;
  setBusy(true, 'Finding faces on this device…', 40);
  let detection; try{ detection = await detectLocalFaces(media.original); }finally{ setBusy(false); }
  if(detection.status !== 'detected'){ toast('Face finding is unavailable for this format.'); return; }
  Object.assign(photo, makeFaceReview(photo, detection.faces)); await db.put('photos', photo); render({keepScroll:true});
  toast(detection.faces.length ? `${detection.faces.length} possible face(s) sent to ${USER_REVIEW}` : 'No faces found.');
}
async function openEditStudio(id){
  const photo = photoById(id); if(!photo || photo.kind !== 'image') return;
  const media = await db.get('media', id); if(!media?.original) return;
  const initial = normalizedEdits(photo.edits);
  const s = sheet(`<h2>Edit</h2><p>Saved as instructions. Your original is never modified.</p><div class="edit-canvas"><img id="edit-preview" alt="Preview of ${esc(photo.name)}"/></div><div class="edit-controls">${[['brightness','Brightness',20,200],['contrast','Contrast',20,200],['saturation','Color',0,250]].map(([k, l, min, max]) => `<label class="edit-control"><span>${l}<output data-display="${k}">${initial[k]}%</output></span><input type="range" data-edit="${k}" min="${min}" max="${max}" value="${initial[k]}"/></label>`).join('')}</div><div class="actions"><button class="btn" id="ed-rotate">↻ Rotate</button><button class="btn" id="ed-reset">Reset</button><button class="btn" id="ed-export">Export copy</button><button class="btn primary" id="ed-save">Save</button></div>`, {label:'Edit photo'});
  const url = URL.createObjectURL(media.original), preview = $('#edit-preview', s.el); preview.src = url;
  let edits = {...initial};
  const apply = () => { preview.style.filter = photoFilter(edits); preview.style.transform = `rotate(${edits.rotation}deg)`; $$('[data-display]', s.el).forEach(x => { x.textContent = edits[x.dataset.display] + '%'; }); };
  $$('[data-edit]', s.el).forEach(el => el.oninput = () => { edits[el.dataset.edit] = Number(el.value); apply(); });
  $('#ed-rotate', s.el).onclick = () => { edits.rotation = (edits.rotation + 90) % 360; apply(); };
  $('#ed-reset', s.el).onclick = () => { edits = {...DEFAULT_EDITS}; $$('[data-edit]', s.el).forEach(el => { el.value = edits[el.dataset.edit]; }); apply(); };
  $('#ed-save', s.el).onclick = async () => { const before = photo.edits, after = {...edits}; s.close(); URL.revokeObjectURL(url);
    await history.run({label:'Edit', apply:async () => { photo.edits = after; await db.put('photos', photo); }, revert:async () => { photo.edits = before; await db.put('photos', photo); }}); openViewer(id); toast('Edit saved. The original is untouched.', 'Undo', undo); };
  $('#ed-export', s.el).onclick = async () => { try{ const blob = await renderEditedBlob(media.original, edits); const href = URL.createObjectURL(blob), a = document.createElement('a'); a.href = href; a.download = photo.name.replace(/\.[^.]+$/, '') + '-edit.jpg'; a.click(); setTimeout(() => URL.revokeObjectURL(href), 15000); toast('Edited copy exported.'); }catch(error){ console.error(error); toast('Export is unavailable for this format.'); } };
  apply();
}
function openReviewStudio(){
  const candidates = state.photos.filter(p => !p.deletedAt && p.reviewSuggestions?.length);
  const groups = new Map(); for(const photo of candidates) for(const sug of photo.reviewSuggestions){ const g = groups.get(sug.label) || {label:sug.label, items:[], why:sug.reason}; g.items.push(photo); groups.set(sug.label, g); }
  const rows = [...groups.values()].sort((a, b) => b.items.length - a.items.length);
  const s = sheet(`<h2>${USER_REVIEW}</h2><p>Uncertain suggestions wait here. Nothing is applied unless you approve it.</p><div class="rows">${rows.slice(0, 60).map(g => `<div class="row"><div class="grow"><b>${esc(g.label)}</b><small>${g.items.length.toLocaleString()} items · ${esc(g.why || '')}</small></div><button class="btn" data-approve="${esc(g.label)}">Approve</button><button class="btn" data-dismiss="${esc(g.label)}">Dismiss</button></div>`).join('') || '<p class="sub">Everything is reviewed.</p>'}</div>`, {label:USER_REVIEW});
  $$('[data-approve],[data-dismiss]', s.el).forEach(b => b.onclick = async () => {
    const label = b.dataset.approve || b.dataset.dismiss, approve = !!b.dataset.approve;
    const targets = candidates.filter(p => p.reviewSuggestions?.some(x => x.label === label));
    const before = targets.map(p => ({...p}));
    await history.run({label:approve ? 'Approve' : 'Dismiss',
      apply:async () => { const next = targets.map(p => approve ? applyReviewLabels(p, [label]) : dismissReviewLabels(p, [label])); replacePhotos(next); await savePhotos(next); render({keepScroll:true}); },
      revert:async () => { replacePhotos(before); await savePhotos(before); render({keepScroll:true}); }});
    openReviewStudio(); toast(`${label}: ${approve ? 'applied' : 'dismissed'} for ${targets.length} items`, 'Undo', undo);
  });
}
function openSettings(){
  const total = state.photos.reduce((n, p) => n + (p.size || 0), 0);
  sheet(`<h2>Library & privacy</h2><p>Your library stays on this device. Nothing is uploaded without your permission.</p><div class="rows">
    <div class="row"><div class="grow"><b>Offline library</b><small>Originals are stored in this app’s local database</small></div><span>Active</span></div>
    <div class="row"><div class="grow"><b>Stored media</b><small>Available space depends on your device</small></div><span>${formatBytes(total)}</span></div>
    <div class="row"><div class="grow"><b>Automatic suggestions</b><small>Dates, places, file types and sources; uncertain guesses wait in ${USER_REVIEW}</small></div><span>On</span></div>
    <div class="row"><div class="grow"><b>Cloud sync</b><small>Needs a dedicated, opt-in sync service</small></div><span>Off</span></div></div>
    <div class="note">Shortcuts: ⌘/Ctrl+K search · ⌘/Ctrl+Z undo · Shift+⌘/Ctrl+Z redo · ⌘/Ctrl +/− tile size · ← ↑ ↓ on a photo: ${USER_REVIEW}, Favorite, Trash · F favorite in the viewer.</div>`, {narrow:true, label:'Library and privacy'});
}
function exportCatalog(){
  const manifest = JSON.stringify({format:'mnemosyne-catalog-v1', exportedAt:new Date().toISOString(), photos:state.photos, albums:state.albums}, null, 2);
  const url = URL.createObjectURL(new Blob([manifest], {type:'application/json'})), a = document.createElement('a');
  a.href = url; a.download = `mnemosyne-catalog-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('Catalog exported.');
}
function openSources(){
  const s = sheet(`<h2>Add photos</h2><p>Pick a place. The preview opens as soon as it’s read, and nothing moves until you commit.</p>${sourceCards()}<div class="note">Accounts that need sign-in (Google, iCloud, OneDrive, Dropbox) are not connected in this build. Use their official export or a synced folder for now.</div>`, {label:'Add photos'});
  bindSources(s.el, s.close);
}
function renderThemePopover(pop){
  const t = theme.get();
  pop.innerHTML = `<h4>Palette</h4><div class="swatches" role="radiogroup" aria-label="Palette">${PALETTES.map(p => `<button class="swatch" role="radio" data-theme-id="${p.id}" aria-checked="${t.theme === p.id}" aria-label="${p.name}" title="${p.name}" style="background:${swatchGradient(p.id)}"></button>`).join('')}</div>
    <div class="modes" role="radiogroup" aria-label="Appearance">${[['auto','Auto'],['light','Light'],['dark','Dark']].map(([id, l]) => `<button role="radio" data-mode-id="${id}" aria-checked="${t.choice === id}">${l}</button>`).join('')}</div>
    <div class="menu"><button data-menu="review"><span aria-hidden="true">◌</span>${USER_REVIEW}…</button><button data-menu="settings"><span aria-hidden="true">⚙</span>Library & privacy…</button><button data-menu="export"><span aria-hidden="true">↓</span>Export catalog</button></div>`;
  $$('[data-theme-id]', pop).forEach(b => b.onclick = () => theme.setTheme(b.dataset.themeId));
  $$('[data-mode-id]', pop).forEach(b => b.onclick = () => theme.setMode(b.dataset.modeId));
  $$('[data-menu]', pop).forEach(b => b.onclick = () => { pop.remove(); ({review:openReviewStudio, settings:openSettings, export:exportCatalog})[b.dataset.menu](); });
}
const SWATCH = {aurora:['#7cf3d0','#7aa8ff','#c79bff'], ocean:['#5ee7f7','#3a8dff','#6d6bff'], rose:['#ffb3c7','#ff7aa2','#d78bff'], sage:['#c8f0b4','#7fd1a8','#5fb3a8'], amber:['#ffe08a','#ffb36b','#ff8a7a'], lavender:['#e3d1ff','#b69cff','#8f8bff'], ice:['#e6f6ff','#a9dcff','#8fb7ff'], graphite:['#e8e8ee','#a7acb8','#7d8494']};
function swatchGradient(id){ const c = SWATCH[id]; return `linear-gradient(135deg,${c[0]},${c[1]} 55%,${c[2]})`; }

/* ── Engine proposals (Angen's engine; not bundled yet) ── */
async function loadProposals(){
  const found = {};
  const add = p => { if(p && Array.isArray(p.groups) && p.scheme) found[p.scheme] = p; };
  try{ const extra = globalThis.MNEMOSYNE_PROPOSALS; if(Array.isArray(extra)) extra.forEach(add); else if(extra) Object.values(extra).forEach(add); }catch{}
  const invoke = globalThis.__TAURI__?.core?.invoke;
  if(invoke) for(const scheme of ['person', 'event', 'date', 'place', 'type']){ try{ add(await invoke('get_proposal', {scheme})); }catch{ break; } }
  const param = new URLSearchParams(location.search).get('proposal');
  if(param && /^\.?\/?[\w./-]+\.json$/.test(param) && !param.includes('..')){ try{ const r = await fetch(param); if(r.ok){ const j = await r.json(); (Array.isArray(j) ? j : [j]).forEach(add); } }catch{} }
  state.proposals = Object.keys(found).length ? found : null;
}

/* ── Events ────────────────────────────────────────────── */
function initEvents(){
  $('#add-btn').onclick = openSources;
  $('#theme-btn').onclick = e => { if($('.popover.theme')){ closePopovers(); return; } renderThemePopover(popover(e.currentTarget, '', 'theme')); };
  for(const id of ['#file-input', '#folder-input', '#archive-input']) $(id).onchange = e => importFiles(e.target.files);
  $('#views').onclick = e => { const b = e.target.closest('[data-view]'); if(!b) return; state.view = b.dataset.view; state.justImported = false; if(state.scope === 'trash') state.scope = null; render(); };
  $('#views').onkeydown = e => { if(!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; const i = VIEWS.findIndex(v => v.id === state.view); state.view = VIEWS[(i + (e.key === 'ArrowRight' ? 1 : VIEWS.length - 1)) % VIEWS.length].id; render(); $(`[data-view="${state.view}"]`)?.focus(); };
  $('#main-pill').onclick = () => state.view === 'all' ? organize() : commit();
  $('#undo-btn').onclick = undo; $('#redo-btn').onclick = redo;
  const search = $('#search'), input = $('#search-input');
  input.onfocus = () => search.classList.add('open');
  input.oninput = () => { state.query = input.value.trim(); render({keepScroll:false}); };
  input.onkeydown = e => { if(e.key === 'Escape'){ input.blur(); search.classList.remove('open'); } if(e.key === 'Enter'){ search.classList.remove('open'); } if(e.key === 'Backspace' && !input.value){ if(state.albumId) state.albumId = null; else if(state.scope) state.scope = null; else if(state.sort !== 'newest') state.sort = 'newest'; else return; render(); } };
  document.addEventListener('pointerdown', e => { if(!search.contains(e.target)) search.classList.remove('open'); });
  $('#chips').onclick = e => {
    const b = e.target.closest('[data-chip]'); if(!b) return; const [kind, id] = b.dataset.chip.split(/:(.*)/);
    if(kind === 'scope'){ state.scope = state.scope === id ? null : id; state.albumId = null; }
    if(kind === 'album'){ state.albumId = state.albumId === id ? null : id; state.scope = null; }
    if(kind === 'sort') state.sort = id;
    render(); input.focus();
  };
  $('#search-tokens').onclick = e => { const k = e.target.closest('[data-clear]')?.dataset.clear; if(!k) return; if(k === 'scope') state.scope = null; if(k === 'album') state.albumId = null; if(k === 'sort') state.sort = 'newest'; render(); };
  const page = $('#page');
  page.addEventListener('click', e => {
    const more = e.target.closest('[data-expand],[data-collapse]');
    if(more){ const id = more.dataset.expand || more.dataset.collapse; if(more.dataset.expand) state.expanded.add(id); else state.expanded.delete(id); render({keepScroll:true}); return; }
    if(e.target.closest('[data-review-studio]')) openReviewStudio();
  });
  const handlers = {
    itemOf:el => photoById(el.dataset.id),
    onTap:item => item && openViewer(item.id),
    onDirection,
    suggestionsFor,
    onPick:(item, hit) => item && gesturePick(item, hit),
    caption:() => state.view === 'all' ? 'Add to album' : 'Move to group',
  };
  attachGestures(page, '.tile[data-id]', handlers);
  // The same four-way gesture works on the photo in the viewer.
  attachGestures($('#layer-root'), '.viewer-media[data-id]', {...handlers,
    onTap:() => {},
    onDirection:async (item, dir) => { if(dir === 'down'){ await gestureTrash(item); moveViewer(1); } else { await onDirection(item, dir); openViewer(item.id); } },
    onPick:async (item, hit) => { await gesturePick(item, hit); },
  });
  document.addEventListener('keydown', e => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if(e.key === 'Escape'){
      if($('.popover')) closePopovers(); else if($('.scrim')) $('.scrim:last-of-type')?.remove(); else if($('#layer-root').childElementCount) closeLayers();
      return;
    }
    const h = historyKey(e); if(h && !typing){ e.preventDefault(); h === 'undo' ? undo() : redo(); return; }
    if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){ e.preventDefault(); input.focus(); input.select(); return; }
    if((e.ctrlKey || e.metaKey) && ['=', '+', '-'].includes(e.key)){ e.preventDefault(); state.tileSize = Math.max(0, Math.min(2, state.tileSize + (e.key === '-' ? -1 : 1))); document.documentElement.style.setProperty('--tile', TILE_SIZES[state.tileSize] + 'px'); return; }
    if(typing || !state.openPhoto || $('.scrim')) return;
    if(e.key === 'ArrowLeft') moveViewer(-1);
    if(e.key === 'ArrowRight') moveViewer(1);
    if(e.key.toLowerCase() === 'f'){ e.preventDefault(); const item = photoById(state.openPhoto); if(item) gestureFavorite(item).then(() => openViewer(item.id)); }
    if(e.key === 'Delete' || e.key === 'Backspace'){ const item = photoById(state.openPhoto); if(item && !item.deletedAt) gestureTrash(item).then(() => moveViewer(1)); }
  });
  $('#scroll').addEventListener('wheel', e => { if(!e.ctrlKey) return; e.preventDefault(); const next = Math.max(0, Math.min(2, state.tileSize + (e.deltaY < 0 ? 1 : -1))); if(next !== state.tileSize){ state.tileSize = next; document.documentElement.style.setProperty('--tile', TILE_SIZES[next] + 'px'); } }, {passive:false});
  let depth = 0;
  document.addEventListener('dragenter', e => { if(!e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); depth++; $('#drop-layer').hidden = false; });
  document.addEventListener('dragover', e => { if(e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if(!depth) $('#drop-layer').hidden = true; });
  document.addEventListener('drop', e => { e.preventDefault(); depth = 0; $('#drop-layer').hidden = true; if(e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files); });
  window.addEventListener('beforeunload', () => { for(const url of state.thumbUrls.values()) URL.revokeObjectURL(url); });
}

(async () => {
  initEvents();
  try{
    [state.photos, state.albums] = await Promise.all([db.all('photos'), db.all('albums')]);
    await loadProposals();
    const view = new URLSearchParams(location.search).get('view');
    if(VIEWS.some(v => v.id === view)) state.view = view;
    render();
  }catch(error){ console.error('Mnemosyne startup', error); render(); toast('Local storage could not open. Check storage permissions.'); }
})();
