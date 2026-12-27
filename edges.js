import {quadDifference,detectPixels} from './crop.js';

// Remember a confirmed outline across one missed observation. A predicted
// outline may be drawn in amber, but never authorizes a capture by itself.
export class EdgeTracker {
  constructor(){this.reset()}
  reset(){
    this.quad=null;
    this.hits=0;
    this.misses=0;
    this.updated=-Infinity;
  }
  observe(q,time){
    if(time-this.updated>850)this.reset();
    if(!q){
      if(++this.misses>=2)this.reset();
      return;
    }
    this.updated=time;
    this.misses=0;
    if(quadDifference(q,this.quad)>.028){
      this.hits=1;
      this.quad=q;
    }else{
      this.hits++;
      this.quad=q.map((p,i)=>p.map((v,j)=>.6*v+.4*this.quad[i][j]));
    }
  }
  ready(time){return this.hits>=2&&!this.misses&&time-this.updated<=480}
}

// Only one job can be outstanding. A slow device drops intermediate frames
// instead of queuing stale work. Use a synchronous fallback if module workers
// cannot load in the browser.
export function previewScanner(report){
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  let worker=null,busy=false,disabled=false,generation=0;
  function reset(){
    generation++;busy=false;
    worker?.terminate();worker=null;
  }
  function inspect(video,time){
    if(busy||!video.videoWidth||!video.videoHeight)return;
    const scale=Math.min(1,384/Math.max(video.videoWidth,video.videoHeight));
    const w=Math.round(video.videoWidth*scale),h=Math.round(video.videoHeight*scale);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    ctx.drawImage(video,0,0,w,h);
    const {data}=ctx.getImageData(0,0,w,h);
    if(!disabled&&!worker){
      try{
        const id=generation;
        worker=new Worker(new URL('./edge-worker.js',import.meta.url),{type:'module'});
        worker.onmessage=({data})=>{
          if(id!==generation)return;
          busy=false;
          report(data.quad,data.time);
        };
        worker.onerror=()=>{
          if(id!==generation)return;
          disabled=true;reset();
        };
      }catch{disabled=true}
    }
    if(worker){
      busy=true;
      try{worker.postMessage({data,w,h,time},[data.buffer]);return}
      catch{disabled=true;reset()}
    }
    report(detectPixels(data,w,h),time);
  }
  return {inspect,reset};
}
