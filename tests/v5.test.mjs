import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPixels,splitQuad,validQuad} from '../crop.js';
import {classifyPagePixels} from '../layout.js';
import {normalizeRecord,pageRecords as orderedPages} from '../pages.js';
import {createPdf} from '../pdf.js';

function photo(width,height,paper,seam){
  const pixels=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const value=paper(x,y)?(seam?.(x,y)?70:235):25;
    pixels.set([value,value,value,255],(y*width+x)*4);
  }
  return pixels;
}

test('auto detects portrait paper edges, then classifies a single page',()=>{
  const pixels=photo(320,240,(x,y)=>x>=95&&x<=224&&y>=25&&y<=214);
  assert.ok(validQuad(detectPixels(pixels,320,240)));
  assert.equal(classifyPagePixels(photo(130,190,()=>true),130,190).layout,'single');
});

test('auto detects a double spread, locates an off-center gutter and splits two valid quads',()=>{
  const seam=(x,y)=>Math.abs(x-114)<=3&&y>=28&&y<=154;
  const detected=classifyPagePixels(photo(260,180,()=>true,seam),260,180);
  assert.equal(detected.layout,'double');
  assert.ok(Math.abs(detected.gutter-114/259)<.02);
  const [left,right]=splitQuad([[.1,.2],[.9,.1],[.8,.9],[.2,.8]],detected.gutter);
  assert.ok(validQuad(left)&&validQuad(right));
  assert.deepEqual(left[1],right[0]);
  assert.deepEqual(left[2],right[3]);
});

test('weak gutter and wide unclassified image remain pending',()=>{
  assert.equal(classifyPagePixels(photo(260,180,()=>true),260,180).layout,'unknown');
  assert.equal(classifyPagePixels(photo(260,180,()=>true,(x,y)=>x===130&&y<90),260,180).layout,'unknown');
});

// Minimal JPEG frame headers with distinct dimensions for verifying PDF input order.
const jpeg=width=>new Blob([Uint8Array.of(255,216,255,192,0,11,8,0,16,0,width,1,1,17,0,255,217)]);
const page=(side,width,text=null)=>({side,image:jpeg(width),ocrText:text});

test('mixed pages keep true numbering and PDF order in both reading directions',async()=>{
  const single=classifyPagePixels(photo(100,140,()=>true),100,140);
  const double=classifyPagePixels(photo(200,140,()=>true,x=>Math.abs(x-100)<=2),200,140);
  const cover={order:1,pages:[page('S',11,'封面')]};
  const spread={order:2,pages:[page('L',12),page('R',13)]};
  const third={order:3,pages:[page('S',14)]};
  const pending={order:0,pending:true,pages:[page('S',15)]};
  assert.equal(orderedPages([cover],'ltr').length,single.layout==='single'?1:0);
  assert.equal(orderedPages([spread],'ltr').length,double.layout==='double'?2:0);
  for(const [direction,widths] of [['ltr',[11,12,13,14]],['rtl',[11,13,12,14]]]){
    const records=orderedPages([third,spread,pending,cover],direction);
    assert.deepEqual(records.map(r=>r.number),[1,2,3,4]);
    assert.equal(records.find(r=>r.text?.includes('封面')).number,1);
    const pdf=await (await createPdf(records.map(r=>r.page.image))).text();
    assert.match(pdf,/\/Type \/Pages .* \/Count 4/);
    assert.equal([...pdf.matchAll(/\/Type \/Page /g)].length,4);
    assert.deepEqual([...pdf.matchAll(/\/Width (\d+)/g)].map(m=>Number(m[1])),widths);
  }
  for(const [capture,count] of [[cover,1],[spread,2]]){
    const pdf=await (await createPdf(orderedPages([capture],'ltr').map(r=>r.page.image))).text();
    assert.equal([...pdf.matchAll(/\/Type \/Page /g)].length,count);
  }
});

test('V4 preserves original and per-side OCR, including empty recognized text',()=>{
  const original=jpeg(99);
  const legacy={id:'v4',order:1,original,left:jpeg(20),right:jpeg(21),ocrLeft:'旧版',ocrRight:''};
  const capture=normalizeRecord(legacy);
  assert.equal(capture.original,original);
  assert.equal(capture.pages[0].image,legacy.left);
  assert.deepEqual(orderedPages([capture],'rtl').map(r=>r.text),['','旧版']);
  assert.deepEqual(normalizeRecord(capture),capture);
  assert.equal(orderedPages([normalizeRecord({...legacy,cropReview:true})],'ltr').length,0);
});
