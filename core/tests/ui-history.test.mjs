import test from 'node:test';import assert from 'node:assert/strict';
import {createHistory,historyKey} from '../../web/ui/history.js';

test('undo and redo replay gestures in order and a new action clears redo',async()=>{
  const state={fav:false,trash:false};const changes=[];
  const h=createHistory({onChange:s=>changes.push(s)});
  await h.run({label:'Favorite',apply:()=>{state.fav=true;},revert:()=>{state.fav=false;}});
  await h.run({label:'Trash',apply:async()=>{state.trash=true;},revert:async()=>{state.trash=false;}});
  assert.equal(h.state().undoLabel,'Trash');
  await h.undo();assert.deepEqual(state,{fav:true,trash:false});
  await h.undo();assert.deepEqual(state,{fav:false,trash:false});
  assert.equal(await h.undo(),null,'nothing left');
  await h.redo();assert.equal(state.fav,true);
  assert.equal(h.state().canRedo,true);
  await h.run({label:'Trash',apply:()=>{state.trash=true;},revert:()=>{state.trash=false;}});
  assert.equal(h.state().canRedo,false);
  assert.ok(changes.length>=5);
});

test('rapid presses are serialized',async()=>{
  const log=[];const h=createHistory();
  await h.run({label:'a',apply:async()=>{await new Promise(r=>setTimeout(r,5));log.push('a');},revert:async()=>{await new Promise(r=>setTimeout(r,5));log.push('-a');}});
  await Promise.all([h.undo(),h.redo(),h.undo()]);
  assert.deepEqual(log,['a','-a','a','-a']);
});

test('a failed revert keeps the entry undoable',async()=>{
  const h=createHistory();h.record({label:'x',apply(){},revert(){throw new Error('db');}});
  await assert.rejects(h.undo());assert.equal(h.state().canUndo,true);
});

test('Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z and Ctrl+Y redo',()=>{
  assert.equal(historyKey({key:'z',ctrlKey:true}),'undo');
  assert.equal(historyKey({key:'Z',metaKey:true,shiftKey:true}),'redo');
  assert.equal(historyKey({key:'y',ctrlKey:true}),'redo');
  assert.equal(historyKey({key:'z'}),null);
});
