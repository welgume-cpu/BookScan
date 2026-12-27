import {normalizeRecord,readyCapture,orderedPages, pageRecords as collectPages} from './pages.js';
import {fullQuad,validQuad,detectBook,rectify,sourcePixels,rectifyPixels,quadDifference,splitQuad} from './crop.js';
import {createPdf} from './pdf.js';
import {classifyPagePixels} from './layout.js';
import {WIDTH,HEIGHT,frameFromPixels,TurnDetector} from './turn.js';
import {EdgeTracker,previewScanner} from './edges.js';
const $=id=>document.getElementById(id);
const DB_NAME='bookscan_v1',STORE='spreads';
let db,stream=null,auto=false,busy=false,spreads=[],animation=0,toastTimer,ocrRunning=false,ocrStopRequested=false,editorPage=null,searchTimer=null;
const sample=document.createElement('canvas');sample.width=WIDTH;sample.height=HEIGHT;
const sampleCtx=sample.getContext('2d',{willReadFrequently:true});
const guide=$('guide'),video=$('video');
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),4500)}
function status(msg,active=false){if($('feedback').textContent===msg&&$('statusBadge').classList.contains('active')===active)return;$('feedback').textContent=msg;$('statusBadge').textContent=msg;$('statusBadge').classList.toggle('active',active)}
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>{req.result.createObjectStore(STORE,{keyPath:'id'})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function dbAll(){return new Promise((res,rej)=>{const q=db.transaction(STORE,'readonly').objectStore(STORE).getAll();q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)})}
function dbPut(s){return new Promise((res,rej)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(s);tx.oncomplete=res;tx.onabort=tx.onerror=()=>rej(tx.error)})}
function dbDelete(id){return new Promise((res,rej)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(id);tx.oncomplete=res;tx.onabort=tx.onerror=()=>rej(tx.error)})}
async function persistSettings(){localStorage.setItem('bookscan_settings',JSON.stringify({title:$('bookTitle').value,direction:$('direction').value,split:$('split').value,margin:$('margin').value,stability:$('stability').value,sensitivity:$('sensitivity').value,quality:$('quality').value,cropMode:$('cropMode').value,pageMode:$('pageMode').value,fixedQuad}))}
function loadSettings(){try{const s=JSON.parse(localStorage.getItem('bookscan_settings')||'{}');for(const [key,value] of Object.entries(s)){const id=key==='title'?'bookTitle':key;if(key==='fixedQuad'){if(value&&validQuad(value))fixedQuad=value}else if($(id))$(id).value=value}}catch{}if(localStorage.getItem('bookscan_auto_v4')!=='1'){$('cropMode').value='auto';localStorage.setItem('bookscan_auto_v4','1');persistSettings()}updateOutputs()}
function updateOutputs(){$('splitValue').textContent=$('split').value+'%';$('marginValue').textContent=$('margin').value+'%';$('stabilityValue').textContent=(Number($('stability').value)/1000).toFixed(1)+' 秒';drawGuide()}
function canvasBlob(canvas,quality){return new Promise((res,rej)=>canvas.toBlob(b=>b?res(b):rej(Error('无法编码照片')),'image/jpeg',quality))}
async function imageFromBlob(blob){const bitmap=await createImageBitmap(blob);return bitmap}
let fixedQuad=null,editQuad=null,editBitmap=null,editTarget=null,drag=-1;
// A capture is either ONE page or TWO pages. Ambiguous layouts stay in the review queue.
async function splitImage(blob,override=null,centerOverride=null,layoutOverride=null,source=null,expected=null){
 const bitmap=source||await imageFromBlob(blob);
 try{
  const mode=$('cropMode').value,found=override||(mode==='fixed'?fixedQuad:mode==='auto'?detectBook(bitmap,bitmap.width,bitmap.height,expected?384:440):null);
  if(expected&&quadDifference(found,expected)>.04)throw Error('拍摄瞬间四边发生变化，等待重新锁定');
  if(!found&&mode!=='off')throw Error('未找到四边，请让书本四周露出一圈颜色不同的桌面');
  const m=Number($('margin').value)/100,q=found||[[m,m],[1-m,m],[1-m,1-m],[m,1-m]];
  const selected=layoutOverride||$('pageMode').value;
  const pixels=sourcePixels(bitmap);
  let detected={layout:selected,confidence:1,reason:'用户指定'};
  if(selected==='auto'){
   const preview=rectifyPixels(pixels,q,520);
   detected=classifyPagePixels(preview.data,preview.width,preview.height);
  }
  const layout=detected.layout,quality=Number($('quality').value);
  const center=centerOverride??detected.gutter??Number($('split').value)/100;
  const pages=[];
  const add=async(side,quad)=>{
   const canvas=rectify(pixels,quad);
   try{pages.push({id:crypto.randomUUID(),side,image:await canvasBlob(canvas,quality),ocrText:null})}
   finally{canvas.width=canvas.height=1}
  };
  if(layout==='single')await add('S',q);
  if(layout==='double'){
   const [left,right]=splitQuad(q,center);
   await add('L',left);
   await add('R',right);
  }
  return {pages,layout,confidence:detected.confidence,layoutReason:detected.reason,quad:q,center,
     pending:layout==='unknown',layoutReview:layout==='unknown',cropReview:false,cropVersion:5,version:5};
 }finally{if(!source)bitmap.close()}
}
function paintCrop(){if(!editBitmap)return;const c=$('cropCanvas'),ctx=c.getContext('2d');ctx.drawImage(editBitmap,0,0,c.width,c.height);const pts=editQuad.map(([x,y])=>[x*c.width,y*c.height]);ctx.fillStyle='rgba(0,0,0,.55)';ctx.beginPath();ctx.rect(0,0,c.width,c.height);ctx.moveTo(...pts[0]);pts.slice(1).forEach(p=>ctx.lineTo(...p));ctx.closePath();ctx.fill('evenodd');ctx.strokeStyle='#48ffac';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(...pts[0]);pts.slice(1).forEach(p=>ctx.lineTo(...p));ctx.closePath();ctx.stroke();const t=Number($('cropSplit').value)/100;if($('cropLayout').value==='double'){const [left]=splitQuad(pts.map(([x,y])=>[x/c.width,y/c.height]),t);ctx.strokeStyle='#ffdb55';ctx.beginPath();ctx.moveTo(left[1][0]*c.width,left[1][1]*c.height);ctx.lineTo(left[2][0]*c.width,left[2][1]*c.height);ctx.stroke();}for(const [x,y] of pts){ctx.beginPath();ctx.arc(x,y,Math.max(8,c.width*.016),0,Math.PI*2);ctx.fillStyle='#48ffac';ctx.fill();ctx.strokeStyle='#123';ctx.stroke()}}
async function openCrop(spread=null){if(busy||ocrRunning)return;if(!spread&&!video.videoWidth){toast('请先开启摄像头');return}auto=false;$('toggleAuto').textContent='开启自动拍摄';try{editTarget=spread;editBitmap=spread?await imageFromBlob(spread.original):await createImageBitmap(captureCanvas());editQuad=(spread?.quad||fixedQuad||detectBook(editBitmap,editBitmap.width,editBitmap.height)||fullQuad()).map(p=>[...p]);$('cropSplit').value=Math.round((spread?.center??Number($('split').value)/100)*100);$('cropLayout').value=spread?.layout==='unknown'?'auto':(spread?.layout||$('pageMode').value);const c=$('cropCanvas'),scale=Math.min(1,1000/Math.max(editBitmap.width,editBitmap.height));c.width=Math.round(editBitmap.width*scale);c.height=Math.round(editBitmap.height*scale);$('cropTitle').textContent=spread?'修正本次拍摄':'校准固定机位裁边';$('cropDialog').showModal();paintCrop()}catch(e){toast('无法打开裁边：'+e.message)}}
function closeCrop(){if(editBitmap)editBitmap.close();editBitmap=null;editTarget=null;drag=-1}
function initCrop(){const c=$('cropCanvas');const point=e=>{const r=c.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))]};c.onpointerdown=e=>{const p=point(e);drag=editQuad.reduce((best,q,i)=>Math.hypot(q[0]-p[0],q[1]-p[1])<Math.hypot(editQuad[best][0]-p[0],editQuad[best][1]-p[1])?i:best,0);c.setPointerCapture(e.pointerId)};c.onpointermove=e=>{if(drag<0)return;const q=editQuad.map(p=>[...p]);q[drag]=point(e);if(validQuad(q)){editQuad=q;paintCrop()}};c.onpointerup=c.onpointercancel=()=>drag=-1;$('cropSplit').oninput=paintCrop;$('cropLayout').onchange=paintCrop;$('cropReset').onclick=()=>{editQuad=fullQuad();paintCrop()};$('cropDetect').onclick=()=>{const q=detectBook(editBitmap,editBitmap.width,editBitmap.height);if(q){editQuad=q;paintCrop()}else toast('未可靠识别，请手动拖动四角')};$('cropCancel').onclick=()=>$('cropDialog').close();$('cropDialog').onclose=closeCrop;$('calibrate').onclick=()=>openCrop();$('cropMode').onchange=()=>{resetPreview();persistSettings();
 $('cropStatus').textContent=$('cropMode').value==='auto'?'请让书本完整入镜，四周露出桌面。':$('cropMode').value==='fixed'?'固定机位需要先校准四角。':'按指定比例裁边。'};$('cropSave').onclick=async()=>{if(!validQuad(editQuad)||busy)return;busy=true;try{const q=editQuad.map(p=>[...p]),center=Number($('cropSplit').value)/100;if(editTarget){const pages=await splitImage(editTarget.original,q,center,$('cropLayout').value),updated={...editTarget,...pages,pages:pages.pending?editTarget.pages:pages.pages};delete updated.ocrLeft;delete updated.ocrRight;await dbPut(updated);spreads=spreads.map(s=>s.id===updated.id?updated:s);await render();updateOcrUI();runSearch();toast(updated.pending?'已保存原图，请选择单页或双页以完成确认':'裁边与页数已更新，该组需重新 OCR')}else{fixedQuad=q;$('cropMode').value='fixed';$('split').value=Math.round(center*100);updateOutputs();await persistSettings();toast('固定裁边已保存，后续拍摄自动使用')}$('cropDialog').close()}catch(e){toast('裁边失败：'+e.message)}finally{busy=false}}}
function sorted(){return [...spreads].sort((a,b)=>a.order-b.order)}
async function saveSpread(original,result){
 const order=spreads.length?Math.max(...spreads.map(s=>s.order))+1:1;
 const entry={id:crypto.randomUUID(),order,original,...result,created:Date.now()};
 await dbPut(entry);spreads.push(entry);await render(entry);updateOcrUI();runSearch();return entry;
}
async function addSpread(original,imported=false,expected=null,source=null){
 if(busy||ocrRunning)return false;busy=true;
 try{
  let result;
  try{
   result=await splitImage(original,null,null,null,source,expected);
  }catch(e){
   if(!imported){status('未确认四边 · 请勿翻页，正在重试',auto);toast(e.message);return false}
   await saveSpread(original,{pages:[],layout:'unknown',pending:true,cropReview:true,layoutReview:true,cropVersion:5,version:5});
   toast('原图已保存但未通过裁边检查，请处理后导出');return true;
  }
  const entry=await saveSpread(original,result);
  const msg=result.pending?'已保存原图 · 单双页待确认，可以翻页':`已保存${result.pages.length}页 · 可以翻页`;
  status(msg,auto);toast(`第 ${entry.order} 次拍摄：${result.pending?'待确认':result.pages.length+'页'}`);
  return true;
 }catch(e){toast('拍摄保存失败：'+e.message);status('保存失败 · 请勿翻页');auto=false;$('toggleAuto').textContent='开启自动拍摄';return false}
 finally{busy=false}
}
async function changeCaptureLayout(capture,layout){
 if(busy||taking||ocrRunning)return;busy=true;
 try{
  const result=await splitImage(capture.original,capture.quad||null,capture.center??null,layout);
  const updated={...capture,...result};delete updated.ocrLeft;delete updated.ocrRight;
  await dbPut(updated);Object.assign(capture,updated);
  await render();updateOcrUI();runSearch();toast(`本次拍摄已设为${layout==='single'?'单页':'双页'}，请重新识别这次的文字`);
 }catch(e){toast('重新处理失败：'+e.message)}finally{busy=false}
}
async function deleteOnePage(capture,pageId){
 if(busy||ocrRunning)return;
 if(!confirm(capture.pages.length===1?'这是本次拍摄的最后一页，删除将一并移除原图。确定删除吗？':'删除这一页？原始照片仍会保留在本次拍摄记录中。'))return;
 const remaining=capture.pages.filter(p=>p.id!==pageId);
 if(remaining.length===0){await dbDelete(capture.id);spreads=spreads.filter(x=>x.id!==capture.id)}
 else{const updated={...capture,pages:remaining,layout:'single',pending:false};await dbPut(updated);Object.assign(capture,updated)}
 await render();updateOcrUI();runSearch();
}

function captureCanvas(){if(!video.videoWidth)throw Error('摄像头未就绪');const c=document.createElement('canvas');c.width=video.videoWidth;c.height=video.videoHeight;c.getContext('2d',{alpha:false,willReadFrequently:true}).drawImage(video,0,0,c.width,c.height);return c}
let taking=false,retryAt=0,lastDetect=-Infinity,frameClock=0,savedUntil=0;
const edges=new EdgeTracker(),turn=new TurnDetector();
const scanner=previewScanner((q,time)=>{
 if(!stream||$('cropMode').value!=='auto'||taking||busy)return;
 const now=performance.now();
 if(now-time>700)return;
 edges.observe(q,time);
 drawGuide();
 const message=edges.ready(now)?'绿框已锁定四边，翻页后请移开手。':
   edges.quad?'黄框正在复核边界，请保持书本不动。':'四边尚未入镜或对比太弱。请让四周露出一圈桌面，避开反光。';
 if($('cropStatus').textContent!==message)$('cropStatus').textContent=message;
});
function resetPreview(forgetPage=false){
 scanner.reset();edges.reset();turn.reset(forgetPage);
 lastDetect=-Infinity;frameClock=0;retryAt=0;savedUntil=0;drawGuide();
}
function readFrame(){
 if(video.readyState<2)return null;
 sampleCtx.drawImage(video,0,0,WIDTH,HEIGHT);
 return frameFromPixels(sampleCtx.getImageData(0,0,WIDTH,HEIGHT).data,outline());
}
async function captureNow(automatic=false,frame=null){
 if(busy||taking||ocrRunning||!video.videoWidth||video.readyState<2)return;
 taking=true;
 let canvas;
 try{
  frame=frame||readFrame();
  const expected=$('cropMode').value==='auto'&&automatic?edges.quad:null;
  canvas=captureCanvas();
  const blob=await canvasBlob(canvas,.94);
  const ok=await addSpread(blob,false,expected,canvas);
  if(ok){
    turn.commit(frame);
    savedUntil=performance.now()+950;
  }else{
    retryAt=performance.now()+350;
    edges.reset();turn.reset();
  }
 }catch(e){
   toast(e.message);retryAt=performance.now()+600;turn.reset();
 }finally{
   if(canvas)canvas.width=canvas.height=1;
   taking=false;lastDetect=-Infinity;
 }
}
function outline(){
 const mode=$('cropMode').value,m=Number($('margin').value)/100;
 return mode==='auto'?edges.quad:mode==='fixed'?fixedQuad:[[m,m],[1-m,m],[1-m,1-m],[m,1-m]];
}
function drawGuide(){
 const w=guide.clientWidth,h=guide.clientHeight;
 if(!w||!h)return;
 const ratio=window.devicePixelRatio||1;
 if(guide.width!==Math.round(w*ratio)||guide.height!==Math.round(h*ratio)){
  guide.width=Math.round(w*ratio);guide.height=Math.round(h*ratio);
 }
 const c=guide.getContext('2d');
 c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,w,h);
 const q=outline();
 if(!stream||!q||!video.videoWidth||!video.videoHeight)return;
 const scale=Math.min(w/video.videoWidth,h/video.videoHeight);
 const vw=video.videoWidth*scale,vh=video.videoHeight*scale;
 const project=([a,b])=>[(w-vw)/2+vw*a,(h-vh)/2+vh*b];
 const p=q.map(project),locked=$('cropMode').value!=='auto'||edges.ready(performance.now());
 c.strokeStyle=locked?'#4ef6b0':'#ffbd4a';c.lineWidth=locked?3:2;
 c.setLineDash(locked?[]:[8,5]);
 c.beginPath();c.moveTo(...p[0]);p.slice(1).forEach(k=>c.lineTo(...k));c.closePath();c.stroke();
 if($('pageMode').value!=='double')return;
 const [left]=splitQuad(q,Number($('split').value)/100);
 c.strokeStyle='#ffd761';c.beginPath();c.moveTo(...project(left[1]));c.lineTo(...project(left[2]));c.stroke();
}
function tick(time){
 animation=requestAnimationFrame(tick);
 if(!stream||busy||taking||ocrRunning||video.readyState<2||!video.videoWidth)return;
 const check=$('cropMode').value==='auto';
 if(check&&time-lastDetect>=(edges.ready(time)?230:145)){
   lastDetect=time;
   scanner.inspect(video,time);
   if(edges.hits>=2&&!edges.ready(time))drawGuide();
 }
 if(!auto||time-frameClock<75||time<retryAt)return;
 frameClock=time;
 const current=readFrame();if(!current)return;
 const state=turn.sample(current,time,Number($('stability').value),$('sensitivity').value);
 if(state==='moving'){savedUntil=0;status('画面变化中 · 等待稳定',true);return}
 if(time<savedUntil&&state!=='ready')return;
 if(check&&!edges.ready(time)){
   status(edges.quad?'正在确认四边':'寻找四边 · 书本四周留空',true);return;
 }
 if(!outline()){status('请先校准固定四角',true);return}
 if(state==='settling'){status('已找到四边 · 等待稳定',true);return}
 if(state==='same'){status('等待翻页',true);return}
 status('正在拍摄 · 请勿翻页',true);
 captureNow(true,current);
}
async function startCamera(){if(!navigator.mediaDevices?.getUserMedia){toast('需要 HTTPS 或 localhost 才能使用摄像头');return}try{stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:3840},height:{ideal:2160},frameRate:{ideal:15,max:30}}});video.srcObject=stream;await video.play();$('emptyCamera').style.display='none';$('cameraRes').textContent=`${video.videoWidth}×${video.videoHeight}`;$('startCamera').disabled=true;$('stopCamera').disabled=false;$('capture').disabled=false;$('toggleAuto').disabled=false;resetPreview(true);status('摄像头已开启');drawGuide();cancelAnimationFrame(animation);animation=requestAnimationFrame(tick)}catch(e){toast('摄像头打开失败：'+e.message)}}
function stopCamera(){auto=false;stream?.getTracks().forEach(t=>t.stop());stream=null;resetPreview(true);video.srcObject=null;cancelAnimationFrame(animation);$('emptyCamera').style.display='';$('startCamera').disabled=false;$('stopCamera').disabled=true;$('capture').disabled=true;$('toggleAuto').disabled=true;$('toggleAuto').textContent='开启自动拍摄';status('未启动')}
function download(blob,name){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
function filename(){return ($('bookTitle').value.trim()||'BookScan').replace(/[\\/:*?"<>|]/g,'_').slice(0,80)}
function pageSequence(){return pageRecords().map(({page})=>page.image)}
let galleryUrls=[];
async function render(added=null){
 if(!added){
  for(const url of galleryUrls)URL.revokeObjectURL(url);
  galleryUrls=[];
 }
 const captures=sorted(),ready=captures.filter(readyCapture),total=ready.reduce((n,s)=>n+s.pages.length,0);
 $('spreadCount').textContent=String(ready.length);$('pageCount').textContent=String(total);
 const unresolved=captures.length-ready.length;
 $('pageCountHeader').textContent=total+' 页'+(unresolved?` · ${unresolved} 次拍摄待确认`:'');
 $('exportPdf').disabled=!total||unresolved>0;
 $('resplit').disabled=!captures.length;$('downloadBackup').disabled=!captures.length;
 if(!added||captures.length===1)$('gallery').replaceChildren();
 if(!captures.length){$('gallery').innerHTML='<div class="empty-gallery">尚无扫描页。可导入单页封面或打开的双页书本照片。</div>';return}
 let number=added?total-(readyCapture(added)?added.pages.length:0):0;
 for(let n=added?captures.length-1:0;n<captures.length;n++){
  const capture=captures[n];const items=readyCapture(capture)?orderedPages(capture,$('direction').value):[null];
  for(const page of items){
   if(page)number++;
   const card=document.createElement('div');card.className='page-card';if(!page)card.classList.add('needs-review');
   const img=document.createElement('img');const url=URL.createObjectURL(page?.image||capture.original);galleryUrls.push(url);
   img.loading='lazy';img.src=url;img.alt=page?`第 ${number} 页`:'待确认的原始照片';
   const meta=document.createElement('div');meta.className='page-meta';
   meta.textContent=page?`第 ${number} 页 · 拍摄 ${n+1}（${capture.pages.length}页）`:
     `第 ${n+1} 次拍摄 · ${capture.cropReview?'裁边待修正':'单双页待确认'}`;
   const actions=document.createElement('div');actions.className='page-actions';
   const btn=(label,fn,cls='')=>{const b=document.createElement('button');b.textContent=label;if(cls)b.className=cls;b.onclick=fn;actions.append(b)};
   if(!page||page.side!=='S')btn('改单页',()=>changeCaptureLayout(capture,'single'));
   if(!page||capture.pages.length!==2)btn('改双页',()=>changeCaptureLayout(capture,'double'));
   btn('修正裁边',()=>openCrop(capture));
   if(page){
    btn('文字/校对',()=>openOcrEditor(capture.id,page.id));
    btn('删除本页',()=>deleteOnePage(capture,page.id),'delete');
    card.id='page-'+number;card.dataset.number=String(number);
   }else{
    btn('删除本次',async()=>{if(busy||ocrRunning)return;if(!confirm('删除本次待确认照片？'))return;await dbDelete(capture.id);spreads=spreads.filter(x=>x.id!==capture.id);await render();updateOcrUI();runSearch()},'delete');
   }
   card.append(img,meta,actions);$('gallery').append(card);
  }
 }
}

async function exportPdf(){if(busy||ocrRunning)return;if(spreads.some(s=>!readyCapture(s))){toast('有照片尚未确认页数或裁边，请先处理');return}busy=true;const b=$('exportPdf');b.disabled=true;try{const pages=pageSequence();status(`正在生成 PDF（${pages.length}页）`);const blob=await createPdf(pages,(done,total)=>{b.textContent=`PDF 处理中 ${done}/${total}`});download(blob,filename()+'.pdf');toast(`PDF 已生成，共 ${pages.length} 页；请在 Safari 下载项或“文件”中查看`)}catch(e){toast('导出失败：'+e.message)}finally{b.textContent='生成并保存 PDF';b.disabled=false;busy=false;status(auto?'自动拍摄中':'准备就绪',auto)}}
async function processFiles(files){if(taking||busy||ocrRunning){toast('请先完成当前处理');return}auto=false;$('toggleAuto').textContent='开启自动拍摄';for(const file of files){try{await addSpread(file,true)}catch(e){toast('导入失败：'+e.message)}}}
async function resplitAll(){
 if(busy||ocrRunning||!spreads.length)return;
 if(!confirm('重新自动检测全部原图？这会重新判定单页/双页，并清除重新处理页面的 OCR；建议先备份。'))return;
 auto=false;$('toggleAuto').textContent='开启自动拍摄';$('cropMode').value='auto';await persistSettings();busy=true;
 let ok=0,failed=[];
 try{
  let i=0;
  for(const capture of sorted()){
   try{
    const result=await splitImage(capture.original,null,null,'auto');
    const updated={...capture,...result,pages:result.pending?capture.pages:result.pages};
    if(!result.pending){delete updated.ocrLeft;delete updated.ocrRight}
    await dbPut(updated);Object.assign(capture,updated);
    if(result.pending)failed.push(i+1);else ok++;
   }catch(e){
    const updated={...capture,pending:true,cropReview:true};await dbPut(updated);Object.assign(capture,updated);failed.push(i+1);
   }
   status(`重新检测 ${++i}/${spreads.length}`);await new Promise(r=>setTimeout(r,0));
  }
  toast(`已识别 ${ok} 次拍摄，待确认 ${failed.length} 次${failed.length?'：'+failed.join('、'):''}`);
 }catch(e){toast('重新检测中断：'+e.message)}
 finally{await render();updateOcrUI();runSearch();busy=false;status(failed.length?`待确认 ${failed.length} 次拍摄`:'准备就绪')}
}

// Original photos are exported individually through the browser share/download manager.
async function backupOriginals(){if(!spreads.length)return;if(!confirm('将逐张下载拍摄原图。iPad Safari 可能要求允许多个下载项目。继续吗？'))return;let i=0;for(const spread of sorted()){download(spread.original,`${filename()}_原图_${String(++i).padStart(4,'0')}.jpg`);await new Promise(r=>setTimeout(r,250))}toast(`已请求下载 ${i} 张原图；请检查浏览器是否拦截批量下载`)}
async function undo(){if(busy||ocrRunning){toast('请先停止文字识别');return}const last=sorted().at(-1);if(!last)return;await dbDelete(last.id);spreads=spreads.filter(s=>s.id!==last.id);auto=false;$('toggleAuto').textContent='开启自动拍摄';turn.reset(true);await render();updateOcrUI();runSearch();toast('已撤销最后一组')}

// Search index lives alongside image blobs in the existing IndexedDB spread records.
// The OCR result is text-only and never leaves the device; OCR files arrive from a public CDN.
function pageRecords(){return collectPages(spreads,$('direction').value)}
async function savePageText(entry,text){
 const pages=entry.capture.pages.map(page=>page===entry.page?{...page,ocrText:text}:page);
 await dbPut({...entry.capture,pages});
 entry.page.ocrText=text;
}

function updateOcrUI(){
  const pages=pageRecords(),done=pages.filter(p=>p.text!==null).length;
  $('ocrCoverage').textContent=`已识别 ${done} / ${pages.length} 页`;
  $('startOcr').disabled=!pages.some(p=>p.text===null)||ocrRunning;
  $('stopOcr').disabled=!ocrRunning;
  $('startOcr').textContent=ocrRunning?'正在识别…':done===pages.length&&pages.length?'已全部识别':'识别未处理书页';
}
function loadTesseract(){
  if(window.Tesseract?.createWorker)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const existing=document.querySelector('script[data-tesseract]');
    if(existing){existing.addEventListener('load',resolve,{once:true});existing.addEventListener('error',()=>reject(Error('OCR 引擎加载失败')),{once:true});return}
    const script=document.createElement('script');script.dataset.tesseract='true';
    script.src='https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    script.onload=resolve;script.onerror=()=>{script.remove();reject(Error('无法下载 OCR 引擎，请检查网络'))};document.head.append(script)
  });
}
async function startOCR(){
  if(busy||ocrRunning||!db||!spreads.length)return;
  const pages=pageRecords().filter(p=>p.text===null);if(!pages.length)return;
  if(stream){stopCamera();toast('OCR 占用较多资源，已关闭摄像头；识别完可重新开启')}
  ocrRunning=true;ocrStopRequested=false;updateOcrUI();let worker;
  try{
    $('ocrProgress').textContent='正在加载 OCR 引擎及语言包。首次运行需联网，可能下载较大文件…';
    await loadTesseract();
    const languages=$('ocrLanguage').value.split('+');
    worker=await window.Tesseract.createWorker(languages,1,{logger:m=>{if(m.status==='recognizing text')$('ocrProgress').textContent=`正在识别：${Math.round((m.progress||0)*100)}%（当前页）`}});
    let completed=0;
    for(const page of pages){
      if(ocrStopRequested)break;
      $('ocrProgress').textContent=`识别第 ${page.number} 页 · 本次 ${completed+1}/${pages.length}`;
      const url=URL.createObjectURL(page.page.image);
      try{
        const result=await worker.recognize(url);
        const text=String(result.data?.text??'');
        await savePageText(page,text);completed++;
      }finally{URL.revokeObjectURL(url)}
      updateOcrUI();runSearch();
      // Yield to touch events and Safari's UI between pages.
      await new Promise(resolve=>setTimeout(resolve,35));
    }
    $('ocrProgress').textContent=ocrStopRequested?`已暂停：本次完成 ${completed} 页，可再次继续`:`OCR 完成：本次识别 ${completed} 页。可使用全书查找。`;
  }catch(error){$('ocrProgress').textContent='OCR 失败：'+error.message;toast('OCR 失败：'+error.message)}
  finally{if(worker)try{await worker.terminate()}catch{}ocrRunning=false;ocrStopRequested=false;updateOcrUI()}
}
function normalizedText(s){return (s||'').normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,'')}
function makeSnippet(raw,query){
  // Build a compact preview preserving meaningful text while allowing split-line matches.
  const squashed=String(raw||'').replace(/\s+/g,' ');
  const pos=squashed.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  const start=pos<0?0:Math.max(0,pos-42),end=Math.min(squashed.length,(pos<0?0:pos)+query.length+85);
  return (start?'…':'')+squashed.slice(start,end)+(end<squashed.length?'…':'');
}
function appendHighlighted(parent,text,query){
  const lower=text.toLocaleLowerCase(),needle=query.toLocaleLowerCase();let from=0,at=needle?lower.indexOf(needle): -1;
  if(at<0){parent.textContent=text;return}
  while(at>=0){parent.append(document.createTextNode(text.slice(from,at)));const mark=document.createElement('mark');mark.textContent=text.slice(at,at+query.length);parent.append(mark);from=at+query.length;at=lower.indexOf(needle,from)}
  parent.append(document.createTextNode(text.slice(from)));
}
function runSearch(){
  const q=$('searchInput').value.trim(),target=$('searchResults');target.replaceChildren();
  if(!q){const t=document.createElement('p');t.className='muted';t.textContent='输入关键词，即可查找所有已 OCR 的书页。';target.append(t);return}
  const needle=normalizedText(q);if(!needle)return;
  const records=pageRecords();let count=0;
  for(const page of records){
    if(page.text===null||!normalizedText(page.text).includes(needle))continue;
    count++;const item=document.createElement('button');item.className='search-result';item.type='button';
    const title=document.createElement('strong');title.textContent=`第 ${page.number} 页（点击跳转）`;
    const excerpt=document.createElement('span');excerpt.className='excerpt';appendHighlighted(excerpt,makeSnippet(page.text,q),q);
    item.append(title,excerpt);item.onclick=()=>jumpToPage(page.number);target.append(item);
  }
  const summary=document.createElement('p');summary.className='muted';const done=records.filter(p=>p.text!==null).length;
  summary.textContent=`找到 ${count} 个命中页面；已检索 ${done}/${records.length} 页。${done<records.length?'未识别的页面不包含在结果中。':''}`;
  target.prepend(summary);
}
function jumpToPage(number){
  const card=document.getElementById('page-'+number);if(!card)return;
  document.querySelectorAll('.page-card.current-hit').forEach(el=>el.classList.remove('current-hit'));
  card.classList.add('current-hit');card.scrollIntoView({behavior:'smooth',block:'center'});
}
function openOcrEditor(captureId,pageId){
  const page=pageRecords().find(p=>p.capture.id===captureId&&p.page.id===pageId);
  if(!page){toast('请先确认页面');return}editorPage={captureId,pageId};$('ocrEditorTitle').textContent=`第 ${page.number} 页识别文本（可校对）`;
  $('ocrText').value=page.text??'';$('ocrEditor').hidden=false;
  $('ocrEditor').scrollIntoView({behavior:'smooth',block:'nearest'});
}
async function saveOcrEditor(){
  if(!editorPage||busy||ocrRunning)return;const page=pageRecords().find(p=>p.capture.id===editorPage.captureId&&p.page.id===editorPage.pageId);
  if(!page)return;busy=true;try{await savePageText(page,$('ocrText').value);updateOcrUI();runSearch();toast('文字校对已保存到本机')}catch(error){toast('保存失败：'+error.message)}finally{busy=false}
}

async function init(){initCrop();loadSettings();try{db=await openDB();spreads=(await dbAll()).map(normalizeRecord);await render();updateOcrUI()}catch(e){toast('本机存储不可用：'+e.message)}$('startCamera').onclick=startCamera;$('stopCamera').onclick=stopCamera;$('capture').onclick=()=>captureNow();$('toggleAuto').onclick=()=>{auto=!auto;$('toggleAuto').textContent=auto?'暂停自动拍摄':'开启自动拍摄';turn.reset();retryAt=0;savedUntil=0;lastDetect=-Infinity;status(auto?'自动拍摄已开启':'自动拍摄已暂停',auto)};$('undo').onclick=undo;$('fileInput').onchange=async e=>{await processFiles([...e.target.files]);e.target.value=''};$('exportPdf').onclick=exportPdf;$('resplit').onclick=resplitAll;$('downloadBackup').onclick=backupOriginals;$('clearAll').onclick=async()=>{if(busy||ocrRunning){toast('请先停止当前处理');return}if(!spreads.length)return;if(!confirm('永久删除当前所有扫描记录和原始照片？建议先导出 PDF 与备份。'))return;for(const s of spreads)await dbDelete(s.id);spreads=[];turn.reset(true);await render();updateOcrUI();$('searchResults').replaceChildren();toast('当前书籍已清空')};for(const id of ['split','margin','stability','sensitivity','quality','bookTitle','direction','pageMode'])$(id).addEventListener('change',async()=>{updateOutputs();await persistSettings();if(id==='direction'){await render();updateOcrUI();runSearch()}});$('startOcr').onclick=startOCR;$('stopOcr').onclick=()=>{ocrStopRequested=true;$('ocrProgress').textContent='停止请求已收到；当前页完成后退出'};$('searchButton').onclick=runSearch;$('searchInput').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(runSearch,180)});$('ocrLanguage').addEventListener('change',updateOcrUI);$('closeEditor').onclick=()=>{$('ocrEditor').hidden=true;editorPage=null};$('saveOcrText').onclick=saveOcrEditor;window.addEventListener('resize',drawGuide);document.addEventListener('visibilitychange',()=>{if(document.hidden&&auto){auto=false;$('toggleAuto').textContent='开启自动拍摄';status('已暂停：页面进入后台')}});if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>{})}
init();
