/**
 * DOM layer for the Deltos gesture: pointer handling (mouse, touch, pen),
 * the live drag, the four-bubble fan and its highlight. All thresholds and
 * geometry come from gesture.js, which is unit tested.
 */
import {fanShouldOpen,fanShouldDismiss,releaseDirection,dragHint,fanMetrics,fanOrigin,fanCenters,highlightState,nearAnyChoice,fanProximity,choiceAt,DIRECTION_LABELS} from './gesture.js';

const viewport = () => ({width:window.visualViewport?.width || innerWidth, height:window.visualViewport?.height || innerHeight});
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/** Show the fan for a dragged element. Returns a controller. */
export function openFan(rect, names, {caption='Add to album'}={}){
  const vp = viewport(), m = fanMetrics(vp), origin = fanOrigin(rect, vp), centers = fanCenters(origin, m);
  const layer = document.createElement('div');
  layer.className = 'fan-layer'; layer.setAttribute('role', 'group'); layer.setAttribute('aria-label', 'Suggested albums');
  layer.innerHTML = `<div class="fan-stage" style="left:${origin.x}px;top:${origin.y}px;--near-x:${m.nearX}px;--far-x:${m.farX}px;--near-y:${m.nearY}px;--far-y:${m.farY}px;--circle:${m.circle}px;--add:${m.add}px">
    <span class="fan-caption">${esc(caption)}</span>
    ${names.slice(0, 4).map((name, i) => `<button type="button" class="fan-choice" data-rank="${i + 1}" data-name="${esc(name)}" aria-label="Add to ${esc(name)}" title="${esc(name)}"><span>${esc(name)}</span></button>`).join('')}
    <button type="button" class="fan-choice add" data-rank="new" aria-label="New album" title="New album">+</button></div>`;
  document.body.append(layer);
  const live = centers.filter(c => c.rank === 'new' || Number(c.rank) <= names.length);
  const nodes = new Map([...layer.querySelectorAll('.fan-choice')].map(n => [n.dataset.rank, n]));
  return {
    centers: live,
    highlight(x, y){
      const {hot, near} = highlightState(live, x, y);
      for(const [rank, node] of nodes){
        node.classList.toggle('hot', rank === hot);
        node.classList.toggle('near', rank !== hot && near.includes(rank));
        if(rank === hot) node.setAttribute('data-over', 'true'); else node.removeAttribute('data-over');
      }
      return hot;
    },
    choiceAt(x, y){ const c = choiceAt(live, x, y); if(!c) return null; return c.rank === 'new' ? {isNew:true} : {name:names[Number(c.rank) - 1]}; },
    near: (x, y) => nearAnyChoice(live, x, y),
    proximity: (x, y) => fanProximity(live, x, y),
    close(){ layer.remove(); },
  };
}

/**
 * Attach the four-way swipe to every `selector` element inside `container`.
 * handlers: itemOf(el), onTap(item, el), onDirection(item, dir, el),
 *           suggestionsFor(item), onPick(item, {name}|{isNew}, el)
 */
export function attachGestures(container, selector, handlers){
  let p = null;
  const reset = (animate=true) => {
    if(!p) return;
    const {el} = p;
    p.fan?.close();
    el.classList.remove('dragging');
    if(animate){ el.classList.add('returning'); setTimeout(() => el.classList.remove('returning'), 280); }
    el.style.transform = ''; el.style.zIndex = '';
    const stamp = el.querySelector('.stamp'); if(stamp) stamp.style.opacity = 0;
    try{ el.releasePointerCapture(p.id); }catch{}
    p = null;
  };
  container.addEventListener('pointerdown', ev => {
    const el = ev.target.closest(selector);
    if(!el || !container.contains(el) || p) return;
    if(ev.pointerType === 'mouse' && ev.button !== 0) return;
    if(ev.target.closest('button,a,input')) return;
    p = {id:ev.pointerId, el, x:ev.clientX, y:ev.clientY, rect:el.getBoundingClientRect(), fan:null, moved:false, item:handlers.itemOf(el)};
    try{ el.setPointerCapture(ev.pointerId); }catch{}
  });
  container.addEventListener('pointermove', ev => {
    if(!p || ev.pointerId !== p.id) return;
    const dx = ev.clientX - p.x, dy = ev.clientY - p.y;
    if(!p.moved && Math.hypot(dx, dy) <= 5) return;
    if(!p.moved){ p.moved = true; p.el.classList.add('dragging'); }
    ev.preventDefault();
    if(!p.fan && fanShouldOpen(dx, dy)){
      p.fan = openFan(p.rect, handlers.suggestionsFor(p.item), {caption:handlers.caption?.(p.item) || 'Add to album'});
    }else if(p.fan && fanShouldDismiss(dx, dy, p.fan.near(ev.clientX, ev.clientY))){
      p.fan.close(); p.fan = null;
    }
    const near = p.fan ? p.fan.proximity(ev.clientX, ev.clientY) : 0;
    if(p.fan) p.fan.highlight(ev.clientX, ev.clientY);
    // The photo follows the pointer and shrinks as it reaches a bubble (Deltos portrait pull).
    const scale = 1 - .28 * near;
    p.el.style.transform = `translate3d(${dx}px,${dy}px,0) rotate(${(dx * .04).toFixed(2)}deg) scale(${scale.toFixed(3)})`;
    const stamp = p.el.querySelector('.stamp');
    if(stamp){
      const {direction, progress} = dragHint(dx, dy);
      const show = direction && direction !== 'right';
      stamp.textContent = show ? DIRECTION_LABELS[direction] : '';
      stamp.className = 'stamp ' + (direction || '');
      stamp.style.opacity = show ? progress : 0;
    }
  });
  const finish = ev => {
    if(!p || ev.pointerId !== p.id) return;
    const {el, item, moved} = p, dx = ev.clientX - p.x, dy = ev.clientY - p.y;
    if(!moved){ reset(false); handlers.onTap(item, el); return; }
    if(p.fan){
      const hit = p.fan.choiceAt(ev.clientX, ev.clientY);
      reset(!hit);
      if(hit) handlers.onPick(item, hit, el);
      return;  // released elsewhere: the fan closes with no change
    }
    const direction = releaseDirection(dx, dy);
    if(direction && direction !== 'right'){
      reset(false); handlers.onDirection(item, direction, el);
    }else reset(true);
  };
  container.addEventListener('pointerup', finish);
  container.addEventListener('pointercancel', () => reset(true));
  container.addEventListener('lostpointercapture', ev => { if(p && ev.pointerId === p.id) reset(true); });
  // Keyboard parity with Deltos: arrows act on the focused photo; the fan
  // belongs exclusively to an active rightward drag.
  container.addEventListener('keydown', ev => {
    const el = ev.target.closest?.(selector); if(!el || ev.target !== el) return;
    if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); handlers.onTap(handlers.itemOf(el), el); return; }
    const dir = {ArrowLeft:'left', ArrowUp:'up', ArrowDown:'down'}[ev.key];
    if(dir && !ev.ctrlKey && !ev.metaKey && !ev.altKey){ ev.preventDefault(); handlers.onDirection(handlers.itemOf(el), dir, el); }
  });
}
