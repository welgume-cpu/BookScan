import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectPixels,quadDifference,rectifyPixels} from '../crop.js';
import {EdgeTracker} from '../edges.js';
import {classifyPagePixels} from '../layout.js';

const w=384,h=216;
const regular=[[48,18],[336,18],[336,198],[48,198]];
const cover=[[138,29],[237,29],[237,188],[138,188]];
const skew=[[60,32],[325,14],[351,187],[38,203]];
const tight=[[6,5],[375,5],[375,211],[6,211]];
function synthetic(q,paper,desk,noise=0,print=false){
 const data=new Uint8ClampedArray(w*h*4);
 let seed=4242;
 const asRGB=(color,x,y)=>{
  const c=typeof color==='function'?color(x,y):color;
  return Array.isArray(c)?c:[c,c,c];
 };
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const inside=q.every(([a,b],i)=>{
   const [c,d]=q[(i+1)%4];return (x-a)*(d-b)<=(y-b)*(c-a);
  });
  let rgb=asRGB(inside?paper:desk,x,y);
  if(print&&inside&&x>78&&x<305&&y>50&&y<169){
   if((y%8)<2&&x%6<5&&Math.abs(x-182)>16)rgb=[55,55,55];
   if(Math.abs(x-182)<=2)rgb=[80,80,80];
  }
  const index=(y*w+x)*4;
  seed=(Math.imul(1664525,seed)+1013904223)>>>0;
  const variation=noise*(seed/2147483648-1);
  for(let i=0;i<3;i++)data[index+i]=rgb[i]+variation;
  data[index+3]=255;
 }
 return data;
}
const cases=[
 ['ordinary spread',regular,225,44,3,true],
 ['narrow portrait in 16:9 frame',cover,229,28,4],
 ['dark cover on a pale desk',cover,[40,22,69],215,3],
 ['cover with similar luminance but different hue',cover,[148,60,109],[70,109,61],3],
 ['faint outline on a pale desk',regular,231,214,3,true],
 ['light gradient and text',skew,(x,y)=>165+x*.18,(x,y)=>140+x*.18,3,true],
 ['slanted book against textured desk',skew,220,(x,y)=>121+42*Math.sin(.11*x+.12*y),4,true],
 ['close to frame boundaries',tight,233,114,1,true],
 ['weak boundaries on uneven desk',regular,(x,y)=>132+.16*x+.11*y,(x,y)=>117+.16*x+.11*y,2],
 ['small and off-center',[[38,42],[128,42],[128,189],[38,189]],222,88,2],
];
for(const [name,q,paper,desk,noise,print] of cases)test(name,()=>{
 const data=synthetic(q,paper,desk,noise,print);
 const found=detectPixels(data,w,h);
 const error=quadDifference(found,q.map(([x,y])=>[x/(w-1),y/(h-1)]));
 assert.ok(error<.026,'corner error '+error+' '+JSON.stringify(found));
 if(q===cover){
  const rect=rectifyPixels({data,width:w,height:h},found);
  assert.equal(classifyPagePixels(rect.data,rect.width,rect.height).layout,'single');
 }
});

for(const [name,q,paper,desk,noise] of [
 ['empty desk',regular,69,69,4],
 ['gradient without a book',skew,(x,y)=>110+.2*x,(x,y)=>110+.2*x,3],
 ['one missing edge',[[-30,20],[320,20],[320,200],[-30,200]],212,55,2],
 ['top cut off',[[45,-15],[310,-15],[310,190],[45,190]],212,70,2],
 ['small object',[[155,50],[210,50],[210,95],[155,95]],223,30,2],
 ['striped mat',regular,x=>70+35*Math.sin(.15*x),x=>70+35*Math.sin(.15*x),2]
])test('reject '+name,()=>{
 assert.equal(detectPixels(synthetic(q,paper,desk,noise),w,h),null);
});

test('two observations lock, a dropped frame requires fresh evidence, stale edges expire',()=>{
 const t=new EdgeTracker(),q=regular.map(([x,y])=>[x/w,y/h]);
 t.observe(q,0);assert.equal(t.ready(0),false);
 t.observe(q,150);assert.equal(t.ready(150),true);
 t.observe(null,380);assert.equal(t.ready(380),false);
 t.observe(q,530);assert.equal(t.ready(530),true);
 t.observe(cover.map(([x,y])=>[x/w,y/h]),680);assert.equal(t.ready(680),false);
 t.observe(q,830);t.observe(q,980);
 assert.equal(t.ready(1700),false);
 t.observe(null,1720);t.observe(null,1900);
 assert.equal(t.quad,null);
});
for(const arch of [6,11,15]){
 test('bowed top and bottom '+arch,()=>{
  const p=synthetic(regular,215,45,2,true);
  for(let x=48;x<=336;x++){
   const rise=Math.round(arch*Math.abs(Math.sin(Math.PI*(x-48)/144)));
   for(let y=18-rise;y<=198;y++){
    const n=4*(y*w+x);
    if(y<18)p.fill(215,n,n+3);
    if(y>198-rise)p.fill(45,n,n+3);
   }
  }
  const found=detectPixels(p,w,h);
  assert.ok(found,'curved book missed');
  assert.ok(found[0][1]*h<22-arch&&found[3][1]*h>=195,JSON.stringify(found));
 });
}

test('reject a cropped spread with an intact right leaf and a strong dark seam',()=>{
 const q=[[-80,15],[338,15],[338,204],[-80,204]];
 const pixels=synthetic(q,x=>Math.abs(x-138)<5?33:221,33,1);
 assert.equal(detectPixels(pixels,w,h),null);
});

test('printed text alone without an outer border is not a book outline',()=>{
 assert.equal(detectPixels(synthetic(regular,209,209,3,true),w,h),null);
});
