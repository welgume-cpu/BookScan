// All timings are in milliseconds. Use the same downsampled image for motion
// and page comparison, but do not require a large single-frame motion event.
export const WIDTH=192, HEIGHT=144;
const COLS=6, ROWS=5;
const profiles={
  sensitive:{detail:2.6,tiles:5},
  normal:{detail:3.8,tiles:7},
  cautious:{detail:5.6,tiles:10}
};

export function frameFromPixels(rgba,quad){
  const gray=new Uint8Array(WIDTH*HEIGHT),detail=new Int16Array(gray.length);
  for(let i=0,j=0;i<gray.length;i++,j+=4)
    gray[i]=(rgba[j]*77+rgba[j+1]*150+rgba[j+2]*29)>>8;
  // Remove the local brightness level. A change in exposure or a passing
  // shadow should not itself count as a new text pattern.
  for(let y=2;y<HEIGHT-2;y++)for(let x=2;x<WIDTH-2;x++){
    const i=y*WIDTH+x;
    detail[i]=gray[i]-((gray[i-2]+gray[i+2]+gray[i-2*WIDTH]+gray[i+2*WIDTH]+2)>>2);
  }
  return {gray,detail,quad};
}

function bounds(q){
  const xs=q?.map(p=>p[0])||[0,1],ys=q?.map(p=>p[1])||[0,1];
  const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;
  return {
    x:Math.max(5,Math.round((x+.055*w)*WIDTH)),y:Math.max(5,Math.round((y+.06*h)*HEIGHT)),
    w:Math.max(COLS,Math.floor(.89*w*WIDTH)),h:Math.max(ROWS,Math.floor(.88*h*HEIGHT))
  };
}

// Median brightness drift is removed before looking at local motion. This
// catches a turning corner of the book even if most of the desk stays still.
function moving(a,b,box,limit=1){
  const {x,y,w,h}=box,means=[],sums=[];
  let total=0;
  for(let row=0;row<ROWS;row++)for(let col=0;col<COLS;col++){
    const endX=Math.floor(x+w*(col+1)/COLS),endY=Math.floor(y+h*(row+1)/ROWS);
    let sum=0,absolute=0,n=0;
    for(let j=Math.floor(y+h*row/ROWS);j<endY;j+=2)
      for(let k=Math.floor(x+w*col/COLS);k<endX;k+=2){
        const i=j*WIDTH+k,d=a.gray[i]-b.gray[i];
        sum+=d;absolute+=Math.abs(d);n++;
      }
    means.push(sum/n);sums.push(absolute/n);
  }
  const drift=[...means].sort((a,b)=>a-b)[means.length>>1];
  let active=0;
  for(let i=0;i<sums.length;i++){
    const delta=sums[i]-Math.abs(means[i])+Math.abs(means[i]-drift);
    total+=delta;
    if(delta>8*limit)active++;
  }
  return active>=2||total>sums.length*3.3*limit;
}

// Search for the best small translation first. A single shifted line of text,
// a finger at the margin or activity outside the book is insufficient.
export function pageChanged(frame,saved,sensitivity='normal'){
  if(!saved)return true;
  const box=bounds(frame.quad||saved.quad),old=bounds(saved.quad||frame.quad);
  const {x,y,w,h}=box,{tiles,detail}=profiles[sensitivity]||profiles.normal;
  if(Math.max(w/old.w,old.w/w,h/old.h,old.h/h)>1.24)return true;
  let offset=0,min=Infinity;
  for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
    const shift=dy*WIDTH+dx;
    let cost=0;
    for(let j=y;j<y+h;j+=3)for(let k=x;k<x+w;k+=3){
      const i=j*WIDTH+k;
      cost+=Math.min(35,Math.abs(frame.detail[i]-saved.detail[i+shift]));
    }
    if(cost<min){min=cost;offset=shift}
  }
  let changed=0,rows=0,columns=0;
  for(let row=0;row<ROWS;row++)for(let col=0;col<COLS;col++){
    const endX=Math.floor(x+w*(col+1)/COLS),endY=Math.floor(y+h*(row+1)/ROWS);
    let sum=0,significant=0,n=0;
    for(let j=Math.floor(y+h*row/ROWS);j<endY;j++)for(let k=Math.floor(x+w*col/COLS);k<endX;k++){
      const i=j*WIDTH+k,d=Math.abs(frame.detail[i]-saved.detail[i+offset]);
      sum+=Math.min(30,d);if(d>=6)significant++;n++;
    }
    if(sum/n>=detail&&significant>=n*.10){
      changed++;rows|=1<<row;columns|=1<<col;
    }
  }
  return changed>=tiles&&(rows&(rows-1))!==0&&(columns&(columns-1))!==0;
}

export class TurnDetector {
  constructor(){this.reset(true)}
  reset(forget=false){
    if(forget)this.saved=null;
    this.previous=this.anchor=null;
    this.since=this.lastCheck=null;
  }
  commit(frame){
    this.saved=frame;
    this.reset();
  }
  sample(frame,time,wait,sensitivity){
    const box=bounds(frame.quad||this.saved?.quad);
    const motion=this.previous&&(
      moving(frame,this.previous,box)||moving(frame,this.anchor,box,1.35)
    );
    if(!this.previous||motion){
      this.since=time;
      this.anchor=frame;
      this.lastCheck=null;
    }
    this.previous=frame;
    if(motion)return 'moving';
    if(time-this.since<wait)return 'settling';
    if(this.lastCheck!==null&&time-this.lastCheck<160)return this.verdict;
    this.lastCheck=time;
    this.verdict=pageChanged(frame,this.saved,sensitivity)?'ready':'same';
    return this.verdict;
  }
}
