/**
 * The instant organization preview: alternate organizations (People, Events,
 * Date, Places, Type), the dashed "Needs a look" pile, manual changes, and the
 * album plan that Commit hands to commit.js. Pure functions, no DOM.
 *
 * Reads the engine proposal format (photo-app/engine/schema/proposal.schema.json)
 * when one is supplied for a scheme; otherwise groups locally from metadata.
 */
import {COMPANION_ROLES} from '../organizer.js';

export const UNDECIDED = 'Needs a look';
export const SCHEMES = Object.freeze([
  {id:'people', label:'People', engine:['person']},
  {id:'event', label:'Events', engine:['event', 'smart']},
  {id:'date', label:'Date', engine:['date']},
  {id:'place', label:'Places', engine:['place']},
  {id:'type', label:'Type', engine:['type']},
]);
export const CONFIDENCE_FLOOR = .70;   // engine: below this goes to review, not the preview
const WEAK_DATE = new Set(['mtime', 'file-mtime', 'lastModified']);
const SPIN_KINDS = new Set(['live-photo','motion-photo','burst','screen-recording','screenshot','slo-mo','time-lapse','short','photo','video']);
const NON_ALBUM_KINDS = new Set(['burst', 'duplicates']);
const DAY = 86400000;

export function formatKindOf(item){
  if(item.formatKind) return item.formatKind;
  return SPIN_KINDS.has(item.kind) ? item.kind : null;
}
export function isWeakDate(item){
  return !Number.isFinite(item.takenAt) || !item.takenAtSource || WEAK_DATE.has(item.takenAtSource);
}

/** A tile's small badge: bursts and Live/Motion Photos show as ONE tile. */
export function tileBadge(item, burstSizes=new Map()){
  const kind = formatKindOf(item);
  if(kind === 'live-photo' || kind === 'motion-photo' || item.pairedVideoPath || item.motionVideo) return {kind:'live', label:'LIVE'};
  if(kind === 'burst' || item.burstId){
    const n = item.members?.length || burstSizes.get(item.mediaGroupId || item.burstId) || 0;
    return {kind:'burst', label:n > 1 ? `BURST · ${n}` : 'BURST'};
  }
  if(kind === 'slo-mo') return {kind:'video', label:'SLO-MO'};
  if(kind === 'time-lapse') return {kind:'video', label:'TIME-LAPSE'};
  if(kind === 'screen-recording') return {kind:'video', label:'REC'};
  if(kind === 'short' || (item.tags || []).includes('Shorts')) return {kind:'video', label:'SHORT'};
  if(item.kind === 'video' || item.mediaKind === 'video'){
    const s = Number(item.duration ?? item.durationSec);
    return {kind:'video', label:Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : 'VIDEO'};
  }
  return null;
}

/** Visible tiles: active items without companion files (Live video, extra burst frames). */
export function tilesOf(photos, {library=photos}={}){
  const burstSizes = new Map();
  for(const p of library){
    if(p.deletedAt) continue;
    const key = p.mediaGroupId || p.burstId; if(!key) continue;
    if(p.mediaRole === 'burst-frame' || p.mediaRole === 'cover' || formatKindOf(p) === 'burst') burstSizes.set(key, (burstSizes.get(key) || 0) + 1);
  }
  return photos.filter(p => !p.deletedAt && !COMPANION_ROLES.has(p.mediaRole)).map(p => ({item:p, badge:tileBadge(p, burstSizes)}));
}

/** Everything a gesture on one tile should touch (tile + its companions). */
export function companionsOf(photos, item){
  const key = item.mediaGroupId; if(!key) return [item];
  return photos.filter(p => p === item || p.mediaGroupId === key);
}

const dateFmt = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', year:'numeric'});
const monthFmt = new Intl.DateTimeFormat('en-US', {month:'long', year:'numeric'});
function spanTitle(start, end){
  const a = new Date(start), b = new Date(end);
  if(a.toDateString() === b.toDateString()) return dateFmt.format(a);
  if(a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth())
    return `${a.toLocaleString('en-US', {month:'short'})} ${a.getDate()}–${b.getDate()}, ${a.getFullYear()}`;
  return `${dateFmt.format(a)} – ${dateFmt.format(b)}`;
}
function placeOf(item){
  const g = item.gps;
  if(g && Number.isFinite(g.lat) && Number.isFinite(g.lon)) return `Near ${g.lat.toFixed(1)}, ${g.lon.toFixed(1)}`;
  const folder = (item.folder || '').split('/').filter(Boolean).pop();
  if(folder && !/^(dcim|camera|\d{3}[a-z_]*|photos?|images?|pictures|takeout|google photos|media|posts|downloads?)$/i.test(folder)) return folder;
  return null;
}
function typeOf(tile){
  const k = formatKindOf(tile.item);
  if(k === 'live-photo' || k === 'motion-photo' || tile.badge?.kind === 'live') return 'Live Photos';
  if(k === 'burst' || tile.badge?.kind === 'burst') return 'Bursts';
  if(k === 'screenshot' || (tile.item.tags || []).includes('Screenshots')) return 'Screenshots';
  if(k === 'screen-recording') return 'Screen recordings';
  if(k === 'short' || tile.badge?.label === 'SHORT') return 'Shorts';
  if(tile.item.kind === 'video') return 'Videos';
  return 'Photos';
}
function group(id, title, extra={}){ return {id, title, kind:extra.kind || 'group', confidence:extra.confidence ?? 1, reason:extra.reason || [], items:[], start:Infinity, end:-Infinity, dashed:false, album:true, ...extra}; }
function pushItem(g, tile){
  g.items.push(tile);
  const t = tile.item.takenAt;
  if(Number.isFinite(t) && !isWeakDate(tile.item)){ g.start = Math.min(g.start, t); g.end = Math.max(g.end, t); }
}

/** Local fallback grouping from the app's own metadata. */
export function localGroups(tiles, scheme){
  const undecided = group('undecided', UNDECIDED, {dashed:true, album:false, kind:'undecided'});
  const byKey = new Map();
  const into = (key, title, tile, extra) => { let g = byKey.get(key); if(!g){ g = group(key, title, extra); byKey.set(key, g); } pushItem(g, tile); };
  const needsLook = t => t.item.reviewSuggestions?.length;
  if(scheme === 'event'){
    const dated = [];
    for(const t of tiles){ if(needsLook(t) || isWeakDate(t.item)) pushItem(undecided, t); else dated.push(t); }
    dated.sort((a, b) => a.item.takenAt - b.item.takenAt);
    let run = [];
    const flush = () => {
      if(!run.length) return;
      const start = run[0].item.takenAt, end = run.at(-1).item.takenAt;
      if(run.length < 3){ for(const t of run) into(`month:${monthFmt.format(new Date(t.item.takenAt))}`, `Everyday · ${monthFmt.format(new Date(t.item.takenAt))}`, t, {kind:'date_bucket', confidence:.75, reason:['few photos close together']}); }
      else {
        const places = new Set(run.map(t => placeOf(t.item)).filter(Boolean));
        const place = places.size === 1 ? [...places][0] + ' · ' : '';
        for(const t of run) into(`event:${start}`, place + spanTitle(start, end), t, {kind:'event', confidence:.85, reason:['taken close together']});
      }
      run = [];
    };
    for(const t of dated){ if(run.length && t.item.takenAt - run.at(-1).item.takenAt > 8 * 3600000) flush(); run.push(t); }
    flush();
  }else if(scheme === 'date'){
    for(const t of tiles){
      if(needsLook(t) || isWeakDate(t.item)) pushItem(undecided, t);
      else { const label = monthFmt.format(new Date(t.item.takenAt)); into(`date:${label}`, label, t, {kind:'date_bucket'}); }
    }
  }else if(scheme === 'place'){
    for(const t of tiles){
      const place = needsLook(t) ? null : placeOf(t.item);
      if(place) into(`place:${place}`, place, t, {kind:'place', confidence:t.item.gps ? .9 : .75}); else pushItem(undecided, t);
    }
  }else if(scheme === 'people'){
    for(const t of tiles){
      const people = t.item.people || [];
      if(people.length) for(const name of people) into(`person:${name}`, name, t, {kind:'person'});
      else if(needsLook(t) || (t.item.reviewSuggestions || []).some(s => /portrait|face|person/i.test(s.label))) pushItem(undecided, t);
      else into('person:none', 'No one named yet', t, {kind:'person', album:false, confidence:1});
    }
  }else{
    for(const t of tiles){ if(needsLook(t)) pushItem(undecided, t); else { const k = typeOf(t); into(`type:${k}`, k, t, {kind:'type'}); } }
  }
  const groups = [...byKey.values()].sort((a, b) => scheme === 'event' || scheme === 'date' ? (b.start - a.start) || b.items.length - a.items.length : b.items.length - a.items.length);
  return [...groups, undecided];
}

function tileIndex(tiles){
  const index = new Map();
  const put = (key, t) => { if(key && !index.has(key)) index.set(String(key), t); };
  for(const t of tiles){
    const p = t.item;
    put(p.id, t); put(p.engineId, t); put(p.mediaGroupId, t);
    const path = [p.folder, p.name].filter(Boolean).join('/');
    put(path, t); put(p.name, t);
  }
  return index;
}

/** Map an engine proposal onto the app's tiles. Groups under the 0.70 floor
 * and `unsorted` items become the dashed "Needs a look" group. */
export function proposalGroups(proposal, tiles){
  const index = tileIndex(tiles);
  const pathOf = new Map((proposal.media_items || []).map(m => [m.id, m.primaryPath || m.coverPath]).filter(([id]) => id));
  const resolve = id => {
    if(index.has(id)) return index.get(id);
    const path = pathOf.get(id); if(!path) return null;
    const parts = String(path).replace(/\\/g, '/').split('/');
    for(let i = 0; i < parts.length; i++){ const t = index.get(parts.slice(i).join('/')); if(t) return t; }
    return null;
  };
  const undecided = group('undecided', UNDECIDED, {dashed:true, album:false, kind:'undecided', reason:Object.keys(proposal.unsorted?.reason_counts || {})});
  const placed = new Set(), missing = new Set();
  const parentIds = new Set((proposal.groups || []).filter(g => g.children?.length && (proposal.groups || []).some(c => g.children.includes(c.id))).map(g => g.id));
  const groups = [];
  for(const g of proposal.groups || []){
    if(parentIds.has(g.id) || NON_ALBUM_KINDS.has(g.kind)) continue;
    const low = (g.confidence ?? 1) < CONFIDENCE_FLOOR;
    const out = low ? undecided : group(`engine:${g.id}`, g.title, {kind:g.kind, confidence:g.confidence, reason:g.reason || [], engineId:g.id});
    for(const id of g.item_ids || []){
      const t = resolve(id); if(!t){ missing.add(id); continue; }
      if(t.item.reviewSuggestions?.length){ if(!undecided.items.includes(t)) pushItem(undecided, t); placed.add(t); continue; }
      if(!out.items.includes(t)) pushItem(out, t); placed.add(t);
    }
    if(!low && out.items.length) groups.push(out);
  }
  for(const id of proposal.unsorted?.item_ids || []){
    const t = resolve(id); if(!t){ missing.add(id); continue; }
    if(!undecided.items.includes(t)) pushItem(undecided, t); placed.add(t);
  }
  // Files imported after the proposal was made are not silently dropped.
  for(const t of tiles) if(!placed.has(t)) pushItem(undecided, t);
  return {groups:[...groups, undecided], missing:missing.size};
}

/** Manual changes: itemId -> target group title (or UNDECIDED). */
export function applyOverrides(groups, overrides){
  if(!overrides || !overrides.size) return groups;
  const out = groups.map(g => ({...g, items:g.items.filter(t => !overrides.has(t.item.id))}));
  const byTitle = new Map(out.map(g => [g.title.toLowerCase(), g]));
  const all = new Map(); for(const g of groups) for(const t of g.items) all.set(t.item.id, t);
  for(const [id, title] of overrides){
    const t = all.get(id); if(!t) continue;
    let g = byTitle.get(String(title).toLowerCase());
    if(!g){ g = group(`manual:${title}`, title, {kind:'manual', reason:['added by you']}); out.splice(Math.max(0, out.length - 1), 0, g); byTitle.set(String(title).toLowerCase(), g); }
    pushItem(g, t);
  }
  return out.filter(g => g.items.length || g.dashed);
}

/** Pick the source for a scheme and build the preview. */
export function buildPreview({photos=[], library=photos, scheme='event', proposals=null, overrides=null}={}){
  const tiles = tilesOf(photos, {library});
  const def = SCHEMES.find(s => s.id === scheme) || SCHEMES[1];
  const proposal = proposals ? def.engine.map(k => proposals[k]).find(Boolean) : null;
  let groups, source = 'local', missing = 0, completeness = 1;
  if(proposal && Array.isArray(proposal.groups)){
    ({groups, missing} = proposalGroups(proposal, tiles)); source = 'engine'; completeness = proposal.completeness ?? 1;
  }else groups = localGroups(tiles, def.id);
  groups = applyOverrides(groups, overrides);
  const undecided = groups.find(g => g.dashed);
  return {scheme:def.id, label:def.label, source, completeness, missing, groups, tiles:tiles.length, undecided:undecided?.items.length || 0};
}

/** Group titles a photo is currently in (for excluding them from suggestions). */
export function groupsContaining(preview, id){
  return preview.groups.filter(g => g.items.some(t => t.item.id === id)).map(g => g.title);
}

/**
 * The album-only plan for commit.js: one album_add per tile and its companions,
 * reusing an existing album with the same name, skipping work already done.
 */
export function commitPlan(preview, {albums=[], photos=[], newId=() => crypto.randomUUID()}={}){
  const byName = new Map(albums.map(a => [a.name.toLowerCase(), a]));
  const ops = [], created = [], touched = new Set();
  for(const g of preview.groups){
    if(g.dashed || g.album === false || !g.items.length) continue;
    let album = byName.get(g.title.toLowerCase());
    if(!album){ album = {id:newId(), name:g.title}; byName.set(g.title.toLowerCase(), album); created.push(album); }
    for(const t of g.items) for(const p of companionsOf(photos.length ? photos : [t.item], t.item)){
      if((p.albumIds || []).includes(album.id)) continue;
      ops.push({op:'album_add', item_id:p.id, album_id:album.id, album_title:album.name}); touched.add(album);
    }
  }
  return {plan:{id:newId(), mode:'album_only', ops}, created, albums:touched.size};
}
