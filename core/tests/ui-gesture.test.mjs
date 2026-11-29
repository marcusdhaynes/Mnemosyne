import test from 'node:test';import assert from 'node:assert/strict';
import {FAN_OPEN_PX,fanShouldOpen,fanShouldDismiss,releaseDirection,fanMetrics,fanOrigin,fanCenters,choiceAt,highlightState,rankSuggestions,DIRECTIONS} from '../../web/ui/gesture.js';

test('only an active rightward drag of ~70-85 px opens the fan',()=>{
  assert.ok(FAN_OPEN_PX>=70&&FAN_OPEN_PX<=85);
  assert.equal(fanShouldOpen(60,0),false);
  assert.equal(fanShouldOpen(85,0),true);
  assert.equal(fanShouldOpen(-95,0),false,'left never opens');
  assert.equal(fanShouldOpen(0,-95),false,'up never opens');
  assert.equal(fanShouldOpen(90,80),false,'diagonal is not an active right drag');
});

test('fan closes when the drag returns to centre or turns vertical, not while approaching a bubble',()=>{
  assert.equal(fanShouldDismiss(8,0,false),true);
  assert.equal(fanShouldDismiss(30,185,false),true);
  assert.equal(fanShouldDismiss(95,0,false),false);
  assert.equal(fanShouldDismiss(10,120,true),false,'outer bubble above the origin stays reachable');
});

test('release direction uses the Deltos dominant-axis rule at 85 px',()=>{
  assert.equal(releaseDirection(-90,10),'left');
  assert.equal(releaseDirection(5,-120),'up');
  assert.equal(releaseDirection(0,100),'down');
  assert.equal(releaseDirection(40,40),null);
  assert.deepEqual(DIRECTIONS,{left:'review',up:'favorite',down:'trash'});
});

test('bubbles sit on one mirrored circular arc: 3 / 1 / + / 2 / 4, + rightmost',()=>{
  for(const vp of [{width:1280,height:800},{width:390,height:844},{width:900,height:580},{width:375,height:600}]){
    const m=fanMetrics(vp),o=fanOrigin({left:300,right:450,top:300,bottom:450},vp),c=fanCenters(o,m);
    const [one,two,three,four,plus]=c;
    assert.equal(Math.abs(m.nearY),vp.width>600&&vp.height>650?100:Math.abs(m.nearY));
    if(vp.width>600&&vp.height>650){assert.equal(m.nearY,100);assert.equal(m.farY,176);assert.equal(m.circle,64.5);}
    assert.ok(three.y<one.y&&one.y<plus.y&&plus.y<two.y&&two.y<four.y);
    assert.ok(three.x<one.x&&one.x<plus.x&&four.x<two.x&&two.x<plus.x);
    assert.ok(Math.abs(plus.y-(one.y+two.y)/2)<1&&Math.abs(plus.y-(three.y+four.y)/2)<1);
    const r=p=>{const dx=plus.x-p.x,dy=plus.y-p.y;return (dx*dx+dy*dy)/(2*dx);};
    assert.ok(Math.abs(r(one)-r(three))<13,'smooth circular arc');
    for(const b of c){assert.ok(b.x-b.d/2>=3&&b.y-b.d/2>=3&&b.x+b.d/2<=vp.width-3&&b.y+b.d/2<=vp.height-3,`on screen at ${vp.width}x${vp.height}`);}
    for(let i=0;i<c.length;i++)for(let j=i+1;j<c.length;j++)assert.ok(Math.hypot(c[i].x-c[j].x,c[i].y-c[j].y)>c[i].d/2+c[j].d/2+4,'separated targets');
  }
});

test('the bubble under the pointer is hot, neighbours are near, empty space hits nothing',()=>{
  const vp={width:1280,height:800},c=fanCenters(fanOrigin({left:300,right:450,top:300,bottom:450},vp),fanMetrics(vp));
  const one=c[0];
  assert.equal(choiceAt(c,one.x+10,one.y-5).rank,'1');
  assert.equal(highlightState(c,one.x,one.y).hot,'1');
  assert.equal(choiceAt(c,5,5),null);
  assert.equal(highlightState(c,5,5).hot,null);
  const plus=c[4];assert.equal(choiceAt(c,plus.x,plus.y).rank,'new');
});

test('suggestions: four ranked names from the organization, recent first, never the current group',()=>{
  const day=86400000,t=Date.UTC(2024,2,12);
  const groups=[{title:'Lisbon · Mar 12, 2024',start:t-day,end:t+day,items:[1,2,3],confidence:.9},{title:'Tokyo',start:t+200*day,end:t+201*day,items:[1]},{title:'Needs a look',dashed:true,items:[]},{title:'Current',start:t,end:t,items:[]}];
  const s=rankSuggestions({item:{takenAt:t},groups,albums:[{name:'Family'}],recent:['Tokyo'],exclude:['Current']});
  assert.equal(s.length,4);assert.equal(s[0],'Tokyo');assert.equal(s[1],'Lisbon · Mar 12, 2024');
  assert.ok(!s.includes('Current')&&!s.includes('Needs a look'));
  assert.equal(new Set(rankSuggestions({item:{takenAt:t}})).size,4,'four bubbles even with no albums');
});
