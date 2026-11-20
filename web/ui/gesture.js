/**
 * Deltos four-way swipe + label fan, ported for photos.
 *
 * Pure geometry and decision rules only (no DOM), so they run under `node --test`
 * and the DOM layer in fan.js uses exactly the same numbers it is tested with.
 *
 * Mapping (same as Deltos):
 *   right (active drag)  -> fan of four ranked suggestions + "new"   (Deltos: archive + label)
 *   left                 -> Needs a look (review pile)               (Deltos: filter)
 *   up                   -> Favorite                                 (Deltos: mark unread)
 *   down                 -> Trash, recoverable                       (Deltos: delete this one)
 */
export const FAN_OPEN_PX = 72;       // Deltos opens at ~55-85 px; the brief asks for 70-85.
export const DIRECTION_PX = 85;      // Deltos `jt(dx,dy,85)` release threshold.
export const NEAR_PX = 95;           // Deltos: neighbours within 95 px get the soft "near" state.
export const DIRECTIONS = Object.freeze({left:'review', up:'favorite', down:'trash'});
export const DIRECTION_LABELS = Object.freeze({left:'Needs a look', up:'Favorite', down:'Trash', right:'Albums'});

/** The fan only opens during an active, mostly horizontal rightward drag. */
export function fanShouldOpen(dx, dy){
  return dx > FAN_OPEN_PX && Math.abs(dx) > Math.abs(dy) * 1.3;
}

/** Deltos `deltosRightFanShouldDismiss`: close when the pointer returns to the
 * start or turns decisively vertical, unless it is already approaching a bubble. */
export function fanShouldDismiss(dx, dy, nearChoice=false){
  if(dx <= 18) return !(Math.abs(dy) > 58 && nearChoice);
  if(dx < 36 && Math.abs(dy) > 108 && !nearChoice) return true;
  if(Math.abs(dy) < 225 || Math.abs(dy) <= Math.abs(dx) * 1.8) return false;
  return !nearChoice;
}

/** Deltos `jt`: the dominant axis wins once the drag passes the threshold. */
export function releaseDirection(dx, dy, threshold=DIRECTION_PX){
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if(Math.max(ax, ay) < threshold) return null;
  return ax >= ay ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
}

/** Live drag hint: which way the tile is heading and how strongly (0..1). */
export function dragHint(dx, dy){
  const dist = Math.max(Math.abs(dx), Math.abs(dy));
  if(dist < 8) return {direction:null, progress:0};
  const direction = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
  return {direction, progress:Math.min(1, Math.max(0, (dist - 25) / 65))};
}

/** Same responsive radii and bubble sizes as public/deltos-label-fan.css. */
export function fanMetrics({width, height}){
  const mobile = width <= 600, compact = height <= 650;
  if(mobile && compact) return {mobile, compact, circle:48, add:48, nearX:-18, farX:-69, nearY:60, farY:102};
  if(mobile) return {mobile, compact, circle:51.75, add:50.25, nearX:-20, farX:-79, nearY:78, farY:135};
  if(compact) return {mobile, compact, circle:54, add:58.5, nearX:-21, farX:-90, nearY:75, farY:132};
  return {mobile, compact, circle:64.5, add:58.5, nearX:-27, farX:-102, nearY:100, farY:176};
}

/** Deltos stage origin: the centre of "+", the rightmost apex of the arc.
 * Desktop anchors 94 px right of the dragged tile; portrait anchors to the
 * visible right edge so no bubble lands off-screen. */
export function fanOrigin(rect, viewport){
  const {width, height} = viewport;
  const mobile = width <= 600, compact = height <= 650;
  const leftMargin = mobile ? (compact ? 103 : 115) : (compact ? 130 : 144);
  const rightMargin = mobile ? (compact ? 32 : 34) : 38;
  const verticalMargin = mobile ? (compact ? 130 : 170) : (compact ? 167 : 216);
  const fit = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const portrait = mobile || height > width;
  const apex = portrait ? width - (mobile ? 33 : 45) : rect ? rect.right + 94 : width * .83;
  const center = rect ? (rect.top + rect.bottom) / 2 : height * .5;
  return {
    x: fit(apex, leftMargin, Math.max(leftMargin, width - rightMargin)),
    y: fit(center, verticalMargin, Math.max(verticalMargin, height - verticalMargin)),
  };
}

/** Centres of the five targets: 3 / 1 / + / 2 / 4 from top to bottom. */
export function fanCenters(origin, m){
  return [
    {rank:'1', x:origin.x + m.nearX, y:origin.y - m.nearY, d:m.circle},
    {rank:'2', x:origin.x + m.nearX, y:origin.y + m.nearY, d:m.circle},
    {rank:'3', x:origin.x + m.farX,  y:origin.y - m.farY,  d:m.circle},
    {rank:'4', x:origin.x + m.farX,  y:origin.y + m.farY,  d:m.circle},
    {rank:'new', x:origin.x, y:origin.y, d:m.add},
  ];
}

/** Deltos `deltosFanChoiceAtPoint`: inside 51% of the bubble diameter. */
export function choiceAt(centers, x, y){
  return centers.find(c => Math.hypot(x - c.x, y - c.y) <= c.d * .51) || null;
}

/** Hot = exactly under the pointer; near = other bubbles within 95 px. */
export function highlightState(centers, x, y){
  const hot = choiceAt(centers, x, y);
  const near = centers.filter(c => c !== hot && Math.hypot(x - c.x, y - c.y) < NEAR_PX).map(c => c.rank);
  return {hot: hot ? hot.rank : null, near};
}

/** True when the pointer is approaching a bubble (used by the dismiss rule). */
export function nearAnyChoice(centers, x, y){
  return centers.some(c => Math.hypot(x - c.x, y - c.y) <= c.d / 2 + 32);
}

/** 0..1 proximity to the nearest bubble (Deltos `deltosFanProximity`). */
export function fanProximity(centers, x, y){
  let nearest = Infinity;
  for(const c of centers) nearest = Math.min(nearest, Math.hypot(x - c.x, y - c.y));
  return Number.isFinite(nearest) ? Math.max(0, Math.min(1, (138 - nearest) / 112)) : 0;
}

/**
 * Rank four album suggestions for one photo.
 * Candidates are the current organization's groups (engine proposals when
 * present) plus existing albums. Recently used targets win, then groups whose
 * time span is closest to the photo, then engine confidence and size.
 * Always returns four distinct names so the fan keeps its full arc.
 */
export function rankSuggestions({item={}, groups=[], albums=[], recent=[], exclude=[]}={}){
  const skip = new Set(exclude.map(s => String(s).toLowerCase()));
  const scores = new Map();
  const add = (name, score) => {
    if(!name) return; const key = String(name).trim(); if(!key) return;
    const low = key.toLowerCase(); if(skip.has(low) || low === 'needs a look') return;
    scores.set(key, Math.max(scores.get(key) ?? -Infinity, score));
  };
  const t = Number(item.takenAt);
  for(const g of groups){
    if(g.dashed) continue;
    let s = (g.confidence ?? .8) + Math.min(1, (g.items?.length || 0) / 40) * .3;
    if(Number.isFinite(t) && Number.isFinite(g.start) && Number.isFinite(g.end)){
      const gap = t < g.start ? g.start - t : t > g.end ? t - g.end : 0;
      s += 2 / (1 + gap / 86400000);
    }
    add(g.title, s);
  }
  for(const a of albums) add(a.name, .6);
  recent.forEach((name, i) => add(name, 10 - i));
  const ranked = [...scores].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  if(ranked.length < 4){
    const d = Number.isFinite(t) ? new Date(t) : null;
    const fallback = [
      d && new Intl.DateTimeFormat('en-US', {month:'long', year:'numeric'}).format(d),
      d && String(d.getFullYear()),
      item.kind === 'video' ? 'Videos' : 'Photos', 'Keepers', 'Family', 'Trips',
    ];
    for(const name of fallback){
      if(ranked.length >= 4) break;
      if(name && !skip.has(name.toLowerCase()) && !ranked.includes(name)) ranked.push(name);
    }
  }
  return ranked.slice(0, 4);
}
