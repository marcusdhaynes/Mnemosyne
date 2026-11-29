import test from 'node:test';
import assert from 'node:assert/strict';
import {checkedIds,normalizeAction,applyAction,undoPatch} from '../web/bulk-organize.js';

const known=new Set(['a','b']),p={id:'one',albums:['a'],primary:'a',tags:['old'],favorite:false,trashed:false,sources:[{path:'one.png'}]};
const action=(type,value)=>normalizeAction({type,value},known);
const check=(type,value)=>applyAction(p,action(type,value));
const checks=[
 ['add album',()=>check('add-album','b').after.albums.join(',')==='a,b'],
 ['remove album',()=>check('remove-album','a').after.primary===null],
 ['set primary',()=>check('primary','b').after.primary==='b'],
 ['add tags',()=>check('add-tags','old, new, new').after.tags.join(',')==='old,new'],
 ['remove tags',()=>check('remove-tags','old').after.tags.length===0],
 ['favorite',()=>check('favorite').after.favorite],
 ['unfavorite no-op',()=>check('unfavorite')===null],
 ['trash',()=>check('trash').after.trashed],
 ['restore',()=>applyAction({...p,trashed:true},action('restore')).after.trashed===false],
 ['undo preserves unrelated source',()=>{const e=check('favorite');const x=undoPatch({...p,...e.after,sources:[{path:'new'}]},e,known);return !x.favorite&&x.sources[0].path==='new'}],
 ['1000 items',()=>{const ids=checkedIds(Array.from({length:1000},(_,i)=>String(i)));return ids.every(id=>applyAction({...p,id},action('add-tags','batch')).after.tags.includes('batch'))}],
 ['idempotent tag',()=>check('add-tags','old')===null]
];
const rejects=[
 ['oversized selection',()=>checkedIds(Array.from({length:1001},(_,i)=>String(i)))],
 ['duplicate selection',()=>checkedIds(['x','x'])],
 ['unknown album',()=>action('primary','missing')],
 ['empty tags',()=>action('add-tags',' , ')],
 ['trashed edits',()=>applyAction({...p,trashed:true},action('favorite'))],
 ['missing item',()=>applyAction(null,action('trash'))],
 ['conflicting undo',()=>undoPatch({...p,favorite:true,tags:['later']},check('favorite'),known)],
 ['missing prior album',()=>undoPatch({...p,...check('remove-album','a').after},check('remove-album','a'),new Set())]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
