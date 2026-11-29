import test from 'node:test';import assert from 'node:assert/strict';
import {buildPreview,tilesOf,tileBadge,commitPlan,UNDECIDED} from '../../web/ui/preview.js';
import {applyAlbumPlan,undoAlbumPlan} from '../../web/commit.js';

const H=3600000,base=Date.UTC(2024,2,12,9);
const photo=(id,extra={})=>({id,name:id+'.jpg',kind:'image',takenAt:base,takenAtSource:'exif',tags:[],people:[],albumIds:[],...extra});
const library=[
  photo('a1',{takenAt:base}),photo('a2',{takenAt:base+H}),photo('a3',{takenAt:base+2*H}),
  photo('b1',{takenAt:base+30*24*H}),photo('b2',{takenAt:base+30*24*H+H}),photo('b3',{takenAt:base+30*24*H+2*H}),
  photo('nodate',{takenAtSource:'mtime'}),
  photo('live',{formatKind:'live-photo',mediaGroupId:'g1',mediaRole:'primary',takenAt:base+3*H}),
  photo('live.mov',{kind:'video',mediaGroupId:'g1',mediaRole:'live-video',takenAt:base+3*H}),
  photo('burst',{formatKind:'burst',mediaGroupId:'g2',mediaRole:'primary',burstId:'g2',takenAt:base+4*H}),
  photo('f1',{mediaGroupId:'g2',mediaRole:'burst-frame',takenAt:base+4*H}),photo('f2',{mediaGroupId:'g2',mediaRole:'burst-frame',takenAt:base+4*H}),
  photo('gone',{deletedAt:1}),
];

test('bursts and Live Photos are one tile with a badge',()=>{
  const tiles=tilesOf(library);const ids=tiles.map(t=>t.item.id);
  assert.ok(ids.includes('live')&&!ids.includes('live.mov'));
  assert.ok(ids.includes('burst')&&!ids.includes('f1')&&!ids.includes('gone'));
  assert.equal(tiles.find(t=>t.item.id==='live').badge.label,'LIVE');
  assert.equal(tiles.find(t=>t.item.id==='burst').badge.label,'BURST · 3');
  assert.equal(tileBadge({kind:'burst',members:['x','y']}).label,'BURST · 2','Spin item shape');
  assert.equal(tileBadge({kind:'live-photo',pairedVideoPath:'a.mov'}).label,'LIVE');
});

test('local events, with undated items in the dashed Needs a look pile',()=>{
  const p=buildPreview({photos:library,scheme:'event'});
  assert.equal(p.source,'local');
  const last=p.groups.at(-1);assert.equal(last.title,UNDECIDED);assert.equal(last.dashed,true);
  assert.deepEqual(last.items.map(t=>t.item.id),['nodate']);
  assert.equal(p.groups.filter(g=>!g.dashed).length,2);
  for(const s of ['people','date','place','type'])assert.ok(buildPreview({photos:library,scheme:s}).groups.some(g=>g.dashed));
});

test('engine proposal: groups, low confidence and unsorted go to Needs a look, unknown ids counted',()=>{
  const proposal={scan_id:'s',scheme:'event',stage:'S1_metadata',completeness:.35,people:[],duplicates:[],stats:{items:4,photos:4,videos:0,screenshots:0},
    groups:[{id:'g_trip',kind:'trip',title:'Spring trip',confidence:.95,reason:[],cover_item_id:null,item_ids:['a1','a2','a3','b1','b2','b3'],count:6,children:['g_e1','g_e2']},
      {id:'g_e1',kind:'event',title:'Lisbon',confidence:.95,reason:['gps'],cover_item_id:'a1',item_ids:['a1','a2','a3'],count:3,children:[]},
      {id:'g_e2',kind:'event',title:'Porto',confidence:.6,reason:[],cover_item_id:'b1',item_ids:['b1','b2'],count:2,children:[]},
      {id:'g_x',kind:'event',title:'From disk',confidence:.9,reason:[],cover_item_id:null,item_ids:['i_engine1','ghost'],count:2,children:[]}],
    unsorted:{item_ids:['nodate'],reason_counts:{no_date:1}},
    media_items:[{id:'i_engine1',primaryPath:'/Users/m/Pictures/trip/b3.jpg',kind:'photo'}]};
  const p=buildPreview({photos:library,scheme:'event',proposals:{event:proposal}});
  assert.equal(p.source,'engine');assert.equal(p.missing,1);
  assert.ok(!p.groups.some(g=>g.title==='Spring trip'),'parent trip is flattened into its events');
  assert.deepEqual(p.groups.find(g=>g.title==='Lisbon').items.map(t=>t.item.id),['a1','a2','a3']);
  assert.deepEqual(p.groups.find(g=>g.title==='From disk').items.map(t=>t.item.id),['b3'],'joined via media_items primaryPath');
  const und=p.groups.find(g=>g.dashed).items.map(t=>t.item.id);
  for(const id of ['b1','b2','nodate','live','burst'])assert.ok(und.includes(id),id+' needs a look');
});

test('manual moves and commit with undo through commit.js',()=>{
  const overrides=new Map([['nodate','Keepers'],['a1',UNDECIDED]]);
  const p=buildPreview({photos:library,scheme:'event',overrides});
  assert.ok(p.groups.find(g=>g.title==='Keepers').items.some(t=>t.item.id==='nodate'));
  assert.ok(p.groups.find(g=>g.dashed).items.some(t=>t.item.id==='a1'));
  let n=0;const {plan,created}=commitPlan(p,{albums:[],photos:library,newId:()=>'id'+(n++)});
  assert.ok(created.some(a=>a.name==='Keepers'));
  assert.ok(plan.ops.some(o=>o.item_id==='f1'),'burst frames follow their tile');
  assert.ok(!plan.ops.some(o=>o.item_id==='a1'),'Needs a look is never committed');
  assert.equal(commitPlan(p,{albums:[],photos:library,newId:()=>'same'}).albums,created.length,'album count is by album, even with placeholder ids');
  const {catalog,journal}=applyAlbumPlan(plan,{photos:library,albums:[]});
  assert.ok(catalog.photos.find(x=>x.id==='nodate').albumIds.length===1);
  const again=commitPlan(buildPreview({photos:catalog.photos,scheme:'event',overrides}),{albums:catalog.albums,photos:catalog.photos});
  assert.equal(again.plan.ops.length,0,'committing twice does nothing');
  const undone=undoAlbumPlan(journal,catalog);
  assert.equal(undone.catalog.photos.find(x=>x.id==='nodate').albumIds.length,0);
});
