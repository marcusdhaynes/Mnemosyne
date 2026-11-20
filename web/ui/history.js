/**
 * Undo / redo for every gesture and commit (Deltos keeps only these two
 * buttons next to the deck, plus Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z).
 * An entry is {label, apply, revert}; both may be async.
 * Operations are serialized so a fast double-press never interleaves.
 */
export function createHistory({limit=200, onChange=()=>{}}={}){
  const done = [], undone = [];
  let queue = Promise.resolve();
  const snapshot = () => ({canUndo:done.length > 0, canRedo:undone.length > 0,
    undoLabel:done.at(-1)?.label ?? null, redoLabel:undone.at(-1)?.label ?? null, size:done.length});
  const notify = () => onChange(snapshot());
  const serial = fn => (queue = queue.then(fn, fn));
  return {
    /** Apply an action now and remember it. */
    run(entry){
      return serial(async () => {
        await entry.apply();
        done.push(entry); if(done.length > limit) done.shift();
        undone.length = 0; notify(); return entry;
      });
    },
    /** Remember an action that has already been applied. */
    record(entry){
      done.push(entry); if(done.length > limit) done.shift();
      undone.length = 0; notify(); return entry;
    },
    undo(){
      return serial(async () => {
        const entry = done.pop(); if(!entry) return null;
        try{ await entry.revert(); }catch(error){ done.push(entry); notify(); throw error; }
        undone.push(entry); notify(); return entry;
      });
    },
    redo(){
      return serial(async () => {
        const entry = undone.pop(); if(!entry) return null;
        try{ await entry.apply(); }catch(error){ undone.push(entry); notify(); throw error; }
        done.push(entry); notify(); return entry;
      });
    },
    clear(){ done.length = 0; undone.length = 0; notify(); },
    state: snapshot,
  };
}

/** Keyboard mapping: Ctrl/Cmd+Z undo; Shift+Ctrl/Cmd+Z or Ctrl+Y redo. */
export function historyKey(event){
  const mod = event.ctrlKey || event.metaKey; if(!mod || event.altKey) return null;
  const key = String(event.key || '').toLowerCase();
  if(key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if(key === 'y' && event.ctrlKey && !event.shiftKey) return 'redo';
  return null;
}
