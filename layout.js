// V5 local, conservative single/double page classifier. Scores are heuristics, NOT calibrated probabilities.
// For ambiguous landscape pages we keep the original and request a one-time confirmation.
export function classifyPagePixels(data,w,h){
 if(w<32||h<32)return {layout:'unknown',confidence:0,reason:'图像过小'};
 const aspect=w/h;
 const light=(x,y)=>{
  const i=(y*w+x)*4;
  return data[i]*.299+data[i+1]*.587+data[i+2]*.114;
 };
 const offset=Math.max(4,Math.round(w*.045));
 let strongest=0,gutter=null,partial=false;
 for(let x=Math.ceil(w*.32);x<=w*.68;x++){
  const hits=[0,0,0];
  let strength=0;
  for(let row=0;row<30;row++){
   const y=Math.round(h*(.17+row*.66/29));
   const seam=(light(x-1,y)+light(x,y)+light(x+1,y))/3;
   const left=(light(x-offset,y)+light(x-2*offset,y))/2;
   const right=(light(x+offset,y)+light(x+2*offset,y))/2;
   const contrast=Math.min(left,right)-seam;
   if(contrast>=20&&Math.min(left,right)>95){hits[Math.floor(row/10)]++;strength+=contrast}
  }
  const coverage=Math.min(...hits);
  if(coverage>=4)partial=true;
  const score=coverage*10+strength/30;
  if(coverage>=8&&score>strongest){strongest=score;gutter=(x+.5)/w}
 }
 if(gutter!==null&&aspect>=1.08&&aspect*Math.min(gutter,1-gutter)>=.43){
  return {layout:'double',confidence:.90,reason:'检测到连续书脊及两侧纸面',gutter};
 }
 if(!partial&&aspect<=1.08)return {layout:'single',confidence:.79,reason:'单页纵向轮廓'};
 return {layout:'unknown',confidence:.32,reason:'页数证据不足，请确认'};
}
export function classifyLayout(image){
 const max=520,scale=Math.min(1,max/Math.max(image.width,image.height));
 const canvas=document.createElement('canvas');canvas.width=Math.max(32,Math.round(image.width*scale));canvas.height=Math.max(32,Math.round(image.height*scale));
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,canvas.width,canvas.height);
 const result=classifyPagePixels(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);
 canvas.width=canvas.height=1;return result;
}
