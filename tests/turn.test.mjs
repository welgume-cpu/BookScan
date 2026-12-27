import test from 'node:test';
import assert from 'node:assert/strict';
import {WIDTH as W,HEIGHT as H,frameFromPixels,pageChanged,TurnDetector} from '../turn.js';

const quad=[[.12,.12],[.88,.12],[.88,.88],[.12,.88]];
function photo({dx=0,dy=0,light=0,crossfade=0,hand=false,noise=0,contrast=48}={}){
 const data=new Uint8ClampedArray(W*H*4);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const u=x-dx,v=y-dy;
  let gray=u>=23&&u<169&&v>=17&&v<127?216:34;
  if(u>=32&&u<160&&v>25&&v<120&&Math.abs(u-96)>7){
   const a=v%5<2&&(u+v*7)%13<10?contrast:0;
   const b=(v+2)%5<2&&(u+v*9)%15<12?contrast:0;
   gray-=a*(1-crossfade)+b*crossfade;
  }
  if(hand&&u<42&&v>73)gray=124;
  const i=(y*W+x)*4;
  data.fill(gray+light+noise*Math.sin((13*x+7*y)*.84),i,i+3);
 }
 return frameFromPixels(data,quad);
}
test('require stability even on first page and suppress duplicate after pause',()=>{
 const turn=new TurnDetector(),a=photo();
 assert.equal(turn.sample(a,0,500),'settling');
 assert.equal(turn.sample(a,480,500),'settling');
 assert.equal(turn.sample(a,560,500),'ready');
 turn.commit(a);turn.reset();
 turn.sample(a,640,500);
 assert.equal(turn.sample(a,1280,500),'same');
});

test('detect a slow turn without a single big motion impulse',()=>{
 const turn=new TurnDetector();turn.commit(photo());
 const captures=[];
 for(let n=0;n<=30;n++){
  const frame=photo({crossfade:Math.min(1,n/20)});
  if(turn.sample(frame,n*80,500)==='ready'){
   captures.push(n);
   turn.commit(frame);
  }
 }
 assert.equal(captures.length,1);
 assert.ok(captures[0]>=20);
});
test('a hand or a returned page does not create a new scan',()=>{
 const a=photo(),b=photo({hand:true}),turn=new TurnDetector();
 turn.commit(a);
 turn.sample(a,0,500);
 assert.equal(turn.sample(b,800,500),'moving');
 assert.equal(turn.sample(b,1600,500),'same');
 assert.equal(turn.sample(a,1800,500),'moving');
 assert.equal(turn.sample(a,2500,500),'same');
});
test('exposure, small shifts and sensor noise alone do not create a page',()=>{
 const a=photo();
 for(const settings of [{light:17},{dx:2,dy:-2},{light:-9,noise:2},{dx:1,dy:2,light:10,noise:2}]){
  assert.equal(pageChanged(photo(settings),a,'sensitive'),false);
 }
});
test('normal mode detects changed content and a cover opening into a spread',()=>{
 const a=photo();
 assert.equal(pageChanged(photo({crossfade:1}),a),true);
 assert.equal(pageChanged(a,{...a,quad:[[.34,.1],[.66,.1],[.66,.9],[.34,.9]]}),true);
});
