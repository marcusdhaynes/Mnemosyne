import test from 'node:test';
import assert from 'node:assert/strict';
import {classification,optionalClassification} from '../web/classification.js';
import {photoMatches} from '../web/fingerprint.js';
import {normalizeAction,applyAction,undoPatch} from '../web/bulk-organize.js';

const p={id:'a',name:'Photo',tags:['keep'],albums:[],primary:null,sources:[],favorite:false,trashed:false,kind:'photo'},known=new Set(),albums=new Map();
const action=(type,value)=>normalizeAction({type,value},known),apply=(type,value)=>applyAction(p,action(type,value));
const checks=[
 ['legacy defaults',()=>classification(p).rating===0&&classification(p).color==='none'&&!classification(p).archived],
 ['legacy archive shape',()=>Object.keys(optionalClassification(p)).length===0],
 ['rating',()=>apply('rating','5').after.rating===5],
 ['color',()=>apply('color','purple').after.color==='purple'],
 ['archive',()=>apply('archive').after.archived],
 ['unarchive',()=>applyAction({...p,archived:true},action('unarchive')).after.archived===false],
 ['combined classification',()=>{const e=apply('classify',{rating:4,color:'blue',archived:true});return e.after.rating===4&&e.after.color==='blue'&&e.after.archived&&e.after.tags[0]==='keep'}],
 ['archive hidden',()=>!photoMatches({...p,archived:true},'all','',albums)&&!photoMatches({...p,archived:true},'favorites','',albums)],
 ['archive visible',()=>photoMatches({...p,archived:true},'archive','',albums)],
 ['trash still visible',()=>photoMatches({...p,archived:true,trashed:true},'trash','',albums)],
 ['rating exact',()=>photoMatches({...p,rating:4},'rating:4','',albums)&&!photoMatches({...p,rating:5},'rating:4','',albums)],
 ['color exact',()=>photoMatches({...p,color:'red'},'color:red','',albums)&&!photoMatches({...p,color:'blue'},'color:red','',albums)],
 ['undo',()=>{const e=apply('classify',{rating:5,color:'red',archived:true});const x=undoPatch({...p,...e.after},e,known);return x.rating===0&&x.color==='none'&&!x.archived}],
 ['legacy undo preserves new classification',()=>{const before={albums:[],primary:null,tags:['keep'],favorite:false,trashed:false},after={...before,favorite:true};return undoPatch({...p,favorite:true,rating:5},{id:p.id,before,after},known).rating===5}],
 ['archive serialization',()=>optionalClassification({rating:3,color:'green',archived:true}).archived]
];
const rejects=[
 ['invalid rating',()=>classification({rating:6})],
 ['invalid color',()=>classification({color:'pink'})],
 ['invalid archive',()=>classification({archived:'true'})],
 ['conflicting classification undo',()=>{const e=apply('rating','4');return undoPatch({...p,...e.after,rating:5},e,known)}]
];

for(const [name,fn] of checks)test(name,()=>assert.equal(fn(),true));
for(const [name,fn] of rejects)test(name,()=>assert.throws(fn));
