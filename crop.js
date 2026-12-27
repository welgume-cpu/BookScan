// Normalized points in clockwise order: TL, TR, BR, BL.
export const fullQuad=()=>[[0,0],[1,0],[1,1],[0,1]];
export function validQuad(q){return q.length===4&&q.every(p=>p.every(v=>Number.isFinite(v)&&v>=0&&v<=1))&&q.every((p,i)=>{const b=q[(i+1)%4],c=q[(i+2)%4];return (b[0]-p[0])*(c[1]-b[1])-(b[1]-p[1])*(c[0]-b[0])>.008})}
// Automatic detection for a fully visible, open book on a contrasting background.
// Fit four independent boundary lines instead of selecting extreme bright pixels.
const median=a=>quantile(a,.5);
function quantile(a,p){if(!a.length)return NaN;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*(s.length-1)))]}
function lineFit(pts,outward,allowBow=false){
 if(pts.length<8)return null;
 const slopes=[];for(let i=0;i<pts.length;i+=3)for(let j=i+5;j<pts.length;j+=3){if(Math.abs(pts[j][0]-pts[i][0])>4)slopes.push((pts[j][1]-pts[i][1])/(pts[j][0]-pts[i][0]));}
 const a=median(slopes);if(!Number.isFinite(a)||Math.abs(a)>.85)return null;
 const intercepts=pts.map(([x,y])=>y-a*x),mid=median(intercepts),err=median(intercepts.map(v=>Math.abs(v-mid)));
 if(err>(allowBow?6:3.5))return null;
 // A small outward allowance retains the paper margin; no large rectangle fallback.
 const tail=allowBow&&err>1.5?.09:.18;
 const b=quantile(intercepts,outward<0?tail:1-tail)+outward*.7;
 return {a,b,err};
}
function intersect(v,h){const y=(h.a*v.b+h.b)/(1-h.a*v.a);return [v.a*y+v.b,y]}
function estimate(mask,w,h,lum,soft=false){
 const n=w*h,dil=new Uint8Array(n),closed=new Uint8Array(n);
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;dil[i]=mask[i]||mask[i-1]||mask[i+1]||mask[i-w]||mask[i+w]}
 for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){const i=y*w+x;closed[i]=dil[i]&&dil[i-1]&&dil[i+1]&&dil[i-w]&&dil[i+w]}
 const queue=new Int32Array(n),components=[];
 // The two-pixel border of closed is empty. Avoid allocating a neighbor
 // array for every foreground pixel during continuous live detection.
 for(let k=0;k<n;k++){
  if(!closed[k])continue;
  let head=0,tail=1;queue[0]=k;closed[k]=0;
  while(head<tail){
   const i=queue[head++];
   if(closed[i-1]){closed[i-1]=0;queue[tail++]=i-1}
   if(closed[i+1]){closed[i+1]=0;queue[tail++]=i+1}
   if(closed[i-w]){closed[i-w]=0;queue[tail++]=i-w}
   if(closed[i+w]){closed[i+w]=0;queue[tail++]=i+w}
  }
  if(tail>n*.035)components.push(queue.slice(0,tail));
 }
 components.sort((a,b)=>b.length-a.length);if(!components.length)return null;
 const pts=[components[0]]; // Join two substantial adjacent page components if the gutter is dark.
 if(components[1]&&components[1].length>components[0].length*.35){
  const bounds=p=>{let x0=w,x1=0,y0=h,y1=0;for(const i of p){const x=i%w,y=Math.floor(i/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}return [x0,x1,y0,y1]};
  const a=bounds(components[0]),b=bounds(components[1]),overlap=Math.min(a[3],b[3])-Math.max(a[2],b[2]),gap=Math.max(a[0],b[0])-Math.min(a[1],b[1]);
  if(overlap>Math.min(a[3]-a[2],b[3]-b[2])*.65&&gap>-w*.10&&gap<w*.08)pts.push(components[1]);
 }
 let x0=w,y0=h,x1=0,y1=0,count=0;const l=new Int32Array(h).fill(w),r=new Int32Array(h).fill(-1),t=new Int32Array(w).fill(h),b=new Int32Array(w).fill(-1);
 for(const comp of pts)for(const i of comp){const x=i%w,y=Math.floor(i/w);count++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);l[y]=Math.min(l[y],x);r[y]=Math.max(r[y],x);t[x]=Math.min(t[x],y);b[x]=Math.max(b[x],y)}
 const bw=x1-x0,bh=y1-y0;if(count<n*.075||bw<w*.18||bh<h*.30)return null;
 const lp=[],rp=[],tp=[],bp=[];
 for(let y=Math.ceil(y0+bh*.20);y<=y0+bh*.80;y++)if(r[y]-l[y]>bw*.45){lp.push([y,l[y]]);rp.push([y,r[y]])}
 for(let x=Math.ceil(x0+bw*.20);x<=x0+bw*.80;x++)if(b[x]-t[x]>bh*.45){tp.push([x,t[x]]);bp.push([x,b[x]])}
 const L=lineFit(lp,-1),R=lineFit(rp,1),T=lineFit(tp,-1,true),B=lineFit(bp,1,true);if(!L||!R||!T||!B)return null;
 const p=[intersect(L,T),intersect(R,T),intersect(R,B),intersect(L,B)];
 const q=p.map(([x,y])=>[x/(w-1),y/(h-1)]);if(!validQuad(q)||q.some(([x,y])=>x<.002||x>.998||y<.002||y>.998))return null;
 const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),width=(dist(p[0],p[1])+dist(p[2],p[3]))/2,height=(dist(p[0],p[3])+dist(p[1],p[2]))/2;
 if(width/height<.50||width/height>2.55||width*height<n*.10||width*height>n*.975||count/(width*height)<.44)return null;
 // Confirm actual paper/background contrast on EACH side, not just a bright bounding box.
 const get=(x,y)=>lum[Math.max(0,Math.min(h-1,Math.round(y)))*w+Math.max(0,Math.min(w-1,Math.round(x)))];
 const cx=p.reduce((s,a)=>s+a[0],0)/4,cy=p.reduce((s,a)=>s+a[1],0)/4;let score=0;
 for(let i=0;i<4;i++){
  const a=p[i],z=p[(i+1)%4],dx=z[0]-a[0],dy=z[1]-a[1],len=Math.hypot(dx,dy);let nx=-dy/len,ny=dx/len;
  if((cx-(a[0]+z[0])/2)*nx+(cy-(a[1]+z[1])/2)*ny<0){nx=-nx;ny=-ny}
  let hits=0;const ds=[];
  for(let j=2;j<=18;j++){
   const u=j/20,x=a[0]+dx*u;
   let y=a[1]+dy*u;
   // On an open book the top and bottom often bow toward the binding.
   // Verify contrast at the observed boundary, within a narrow band of the
   // fitted line. Keep the outer envelope to avoid clipping the page.
   if(i===0||i===2){
    const observed=(i===0?t:b)[Math.round(x)];
    if(Math.abs(observed-y)<Math.min(18,height*.10))y=observed;
   }
   const delta=(get(x+nx*4,y+ny*4)+get(x+nx*7,y+ny*7))/2
              -(get(x-nx*4,y-ny*4)+get(x-nx*7,y-ny*7))/2;
   ds.push(delta);if(delta>(soft?9:13))hits++;
  }
  const level=median(ds);
  if(hits<(soft?13:10)||level<(soft?13:19))return null;
  score+=level+hits*2;
 }
 return {q,score:score-(L.err+R.err+T.err+B.err)*5};
}
// A single global threshold breaks down under side lighting and on pale desks.
// Look for long local transitions independently, voting for lines rather than
// trusting a rectangle around everything brighter than the desk.
function edgeLine(data,w,h,vertical,reverse){
 const size=vertical?w:h,across=vertical?h:w;
 const stride=vertical?1:w,step=vertical?w:1;
 const points=[],scores=new Float32Array(size);
 const start=reverse?size-3:2,sign=reverse?-1:1;
 const rows=48;
 for(let row=0;row<rows;row++){
  const y=Math.floor((row+.5)*across/rows);
  for(let x=2;x<size-2;x++){
   const index=(y*step+x*stride)*4,a=index-8*stride,b=index+8*stride;
   const r=data[b]-data[a],g=data[b+1]-data[a+1],blue=data[b+2]-data[a+2];
   scores[x]=Math.max(Math.abs(r+2*g+blue)*.25,Math.max(Math.abs(r),Math.abs(g),Math.abs(blue))*.65);
  }
  const hits=[];
  for(let k=0;k<size*.58&&hits.length<5;k++){
   const x=start+sign*k;
   if(scores[x]<10||scores[x]<scores[x-sign]||scores[x]<scores[x+sign])continue;
   // An isolated thin printed stroke has little sustained contrast.
   const i=(y*step+x*stride)*4,dist=Math.min(6,x,size-1-x)*stride*4;
   const sustained=Math.max(...[0,1,2].map(c=>Math.abs(data[i+dist+c]-data[i-dist+c])));
   if(sustained<9)continue;
   hits.push({x,weight:(.65+.35*Math.min(1,scores[x]/38))/(1+.35*hits.length)});
   k+=4;
  }
  points.push({y,hits});
 }
 const votes=new Float32Array(size+6);
 let best=0,intercept,slope;
 // Quantize slope so the error at either end is at most one pixel.
 const steps=Math.ceil(.52*across/4);
 for(let j=-steps;j<=steps;j++){
  const a=j*4/across;
  votes.fill(0);
  for(const {y,hits} of points)for(const hit of hits){
   const x=Math.round(hit.x-a*(y-across/2));
   if(x<0||x>=size)continue;
   for(let i=1;i<=5;i++)votes[x+i]+=hit.weight*(1-.13*Math.abs(i-3));
  }
  for(let x=0;x<size;x++){
   if(reverse?x<size*.41:x>size*.59)continue;
   const value=votes[x+3];
   if(value>best){best=value;intercept=x-a*across/2;slope=a}
  }
 }
 if(best<7.5)return null;
 const inliers=[];
 for(const {y,hits} of points){
  const expected=slope*y+intercept;
  const hit=hits.find(p=>Math.abs(p.x-expected)<3.5);
  if(hit)inliers.push([y,hit.x]);
 }
 // Directional scans find the outer side of a blurred edge. Center it.
 const line=lineFit(inliers,reverse?1:-1);
 if(line)line.b+=sign*.65;
 return line;
}

function localOutline(data,w,h){
 const L=edgeLine(data,w,h,true,false),R=edgeLine(data,w,h,true,true);
 if(!L||!R)return null;
 const T=edgeLine(data,w,h,false,false),B=edgeLine(data,w,h,false,true);
 if(!T||!B)return null;
 const corners=[intersect(L,T),intersect(R,T),intersect(R,B),intersect(L,B)];
 const quad=corners.map(([x,y])=>[x/(w-1),y/(h-1)]);
 if(!validQuad(quad)||corners.some(([x,y])=>x<1||x>w-2||y<1||y>h-2))return null;
 const lengths=corners.map(([x,y],i)=>Math.hypot(corners[(i+1)%4][0]-x,corners[(i+1)%4][1]-y));
 const width=(lengths[0]+lengths[2])/2,height=(lengths[1]+lengths[3])/2;
 if(width<w*.18||height<h*.30||width/height<.50||width/height>2.55||width*height<w*h*.10)return null;
 // Verify the fitted sides over the actual candidate span. Text columns,
 // wood grain and a cropped-off edge must not unlock the automatic shutter.
 const index=(x,y)=>4*(Math.min(h-1,Math.max(0,Math.round(y)))*w+Math.min(w-1,Math.max(0,Math.round(x))));
 for(let i=0;i<4;i++){
  const [x,y]=corners[i],end=corners[(i+1)%4],dx=end[0]-x,dy=end[1]-y;
  const nx=-dy/lengths[i],ny=dx/lengths[i];
  const samples=[],outer=[];
  for(let k=0;k<24;k++){
   const u=(k+.5)/24,px=x+dx*u,py=y+dy*u;
   const sample=d=>index(px+nx*d,py+ny*d);
   const a=sample(-3),b=sample(3),c=sample(-6),d=sample(6);
   // A dark binding is a narrow band. If the apparent background
   // immediately becomes paper again, do not crop to just one leaf.
   const band=Math.min(24,width*.12),far=sample(-band),inside=sample(band);
   outer.push([0,1,2].map(ch=>data[inside+ch]-data[far+ch]));
   samples.push([0,1,2].map(ch=>(data[b+ch]-data[a+ch]+data[d+ch]-data[c+ch])/2));
  }
  const med=[0,1,2].map(ch=>median(samples.map(s=>s[ch])));
  const channel=med.reduce((best,v,j)=>Math.abs(v)>Math.abs(med[best])?j:best,0);
  const level=Math.abs(med[channel]),direction=Math.sign(med[channel]);
  const supported=samples.filter(s=>s[channel]*direction>=Math.max(7,level*.30)).length;
  if(level<11||supported<(level<22?20:16))return null;
  if(i%2===1&&level>32&&outer.filter(s=>Math.abs(s[channel])<level*.22).length>=18)return null;
 }
 return quad;
}

export function detectPixels(data,w,h){
 if(w<32||h<32)return null;const n=w*h,lum=new Float32Array(n),border=[],hist=new Array(256).fill(0);
 for(let i=0;i<n;i++){const j=i*4,v=.299*data[j]+.587*data[j+1]+.114*data[j+2];lum[i]=v;hist[Math.round(v)]++;const x=i%w,y=Math.floor(i/w);if(x<4||y<4||x>=w-4||y>=h-4)border.push(v)}
 // A closed book can occupy only 10–16% of a landscape frame.
 // Use the upper tail, and demand stronger edge continuity for faint edges.
 const bg=median(border),noise=median(border.map(v=>Math.abs(v-bg)));
 const percentile=hist=>{
  let acc=0;
  for(let i=0;i<256;i++){acc+=hist[i];if(acc>=n*.935)return i}
  return 255;
 };
 function find(values,base,span,noise){
  if(span<15)return null;
  const soft=span<32&&noise<5;
  const mask=new Uint8Array(n);
  let best=null,previous=-1;
  for(const fraction of [.50,.32,.68]){
   const threshold=Math.max(soft?7:11,span*fraction,noise*2.5);
   if(threshold===previous||threshold>=span)continue;
   previous=threshold;
   for(let i=0;i<n;i++)mask[i]=values[i]>=base+threshold?1:0;
   const candidate=estimate(mask,w,h,values,soft);
   if(candidate&&(!best||candidate.score>best.score))best=candidate;
   if(best&&best.score>300)break;
  }
  return best?.q??null;
 }
 const paper=find(lum,bg,percentile(hist)-bg,noise);
 if(paper)return paper;
 // Fallback for colored/dark covers: compare each pixel's RGB color with the mat at the frame border.
 // Keep the same four-edge validation; do not crop to the entire camera frame on failure.
 const rb=[],gb=[],bb=[];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  if(x>=4&&x<w-4&&y>=4&&y<h-4)continue;
  const j=(y*w+x)*4;rb.push(data[j]);gb.push(data[j+1]);bb.push(data[j+2]);
 }
 const baseR=median(rb),baseG=median(gb),baseB=median(bb);
 const contrast=new Float32Array(n),chist=new Uint32Array(256);
 for(let i=0;i<n;i++){
  const j=i*4,v=Math.max(Math.abs(data[j]-baseR),Math.abs(data[j+1]-baseG),Math.abs(data[j+2]-baseB));
  contrast[i]=v;chist[Math.min(255,Math.round(v))]++;
 }
 const borderNoise=median(rb.map((r,i)=>Math.max(Math.abs(r-baseR),Math.abs(gb[i]-baseG),Math.abs(bb[i]-baseB))));
 return find(contrast,0,percentile(chist),borderNoise)||localOutline(data,w,h);
}

// Reuse this small buffer in the preview loop. No full-size canvas is kept.
let detectionCanvas;
export function detectBook(image,w,h,limit=440){
 const c=detectionCanvas??=document.createElement('canvas'),scale=Math.min(1,limit/Math.max(w,h));
 const width=Math.round(w*scale),height=Math.round(h*scale);
 if(c.width!==width||c.height!==height){c.width=width;c.height=height}
 const ctx=c.getContext('2d',{willReadFrequently:true});
 ctx.drawImage(image,0,0,width,height);
 return detectPixels(ctx.getImageData(0,0,width,height).data,width,height);
}
export function quadDifference(a,b){return !a||!b?Infinity:Math.max(...a.map((p,i)=>Math.hypot(p[0]-b[i][0],p[1]-b[i][1])))}
export function homography(q){const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=q;const dx1=x1-x2,dx2=x3-x2,dx3=x0-x1+x2-x3,dy1=y1-y2,dy2=y3-y2,dy3=y0-y1+y2-y3;const den=dx1*dy2-dx2*dy1;if(Math.abs(den)<1e-10)throw Error('四角范围无效');const g=(dx3*dy2-dx2*dy3)/den,h=(dx1*dy3-dx3*dy1)/den;return [x1-x0+g*x1,x3-x0+h*x3,x0,y1-y0+g*y1,y3-y0+h*y3,y0,g,h]}
// Read the source pixels once per shot. A 4K RGBA buffer is about 32 MiB.
export function sourcePixels(image){
 const {width:w,height:h}=image;
 if(image.getContext)return image.getContext('2d',{willReadFrequently:true}).getImageData(0,0,w,h);
 const src=document.createElement('canvas');src.width=w;src.height=h;
 try{
  const ctx=src.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0);
  return ctx.getImageData(0,0,w,h);
 }finally{src.width=src.height=1}
}

export function rectifyPixels({width:w,height:h,data:a},q,maxSize=3600){
 if(!validQuad(q))throw Error('请按顺序调整四角，不可交叉');
 const dist=(a,b)=>Math.hypot((a[0]-b[0])*w,(a[1]-b[1])*h);
 let ow=Math.round(Math.max(dist(q[0],q[1]),dist(q[3],q[2]))),
     oh=Math.round(Math.max(dist(q[0],q[3]),dist(q[1],q[2])));
 const scale=Math.min(1,maxSize/Math.max(ow,oh));
 ow=Math.max(1,Math.round(ow*scale));oh=Math.max(1,Math.round(oh*scale));
 const d=new Uint8ClampedArray(ow*oh*4);
 const [A,B,C,D,E,F,G,H]=homography(q);
 for(let y=0;y<oh;y++){
  const v=(y+.5)/oh;
  for(let x=0;x<ow;x++){
   const u=(x+.5)/ow,z=G*u+H*v+1;
   const sx=Math.max(0,Math.min(w-1,((A*u+B*v+C)/z)*w-.5));
   const sy=Math.max(0,Math.min(h-1,((D*u+E*v+F)/z)*h-.5));
   const ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy;
   const p=(iy*w+ix)*4,p1=ix<w-1?p+4:p,p2=iy<h-1?p+w*4:p,p3=p2+p1-p,k=(y*ow+x)*4;
   for(let c=0;c<3;c++){
    d[k+c]=(a[p+c]*(1-fx)+a[p1+c]*fx)*(1-fy)+(a[p2+c]*(1-fx)+a[p3+c]*fx)*fy;
   }
   d[k+3]=255;
  }
 }
 return {width:ow,height:oh,data:d};
}

export function rectify(image,q,maxSize=3600){
 const {width,height,data}=rectifyPixels(image.data?image:sourcePixels(image),q,maxSize);
 const out=document.createElement('canvas');out.width=width;out.height=height;
 out.getContext('2d').putImageData(new ImageData(data,width,height),0,0);
 return out;
}

// The split coordinate is measured on the rectified image.
export function splitQuad(quad,center){
 const [a,b,c,d,e,f,g,h]=homography(quad);
 const project=v=>{
  const z=g*center+h*v+1;
  return [(a*center+b*v+c)/z,(d*center+e*v+f)/z].map(n=>Math.max(0,Math.min(1,n)));
 };
 const top=project(0),bottom=project(1);
 return [[quad[0],top,bottom,quad[3]],[top,quad[1],quad[2],bottom]];
}
