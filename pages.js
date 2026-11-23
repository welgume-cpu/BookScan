export function readyCapture(capture){
  return !capture.pending&&!capture.cropReview&&Array.isArray(capture.pages)&&capture.pages.length>0;
}

export function orderedPages(capture,direction){
  const pages=capture.pages;
  return direction==='rtl'&&pages.length===2?[pages[1],pages[0]]:pages;
}

export function normalizeRecord(record){
  if(Array.isArray(record.pages))return record;
  const pages=[];
  if(record.left)pages.push({id:record.id+':L',side:'L',image:record.left,ocrText:record.ocrLeft??null});
  if(record.right)pages.push({id:record.id+':R',side:'R',image:record.right,ocrText:record.ocrRight??null});
  return {...record,version:5,pages,layout:pages.length===2?'double':pages.length===1?'single':'unknown',
    pending:Boolean(record.pending)||!pages.length,layoutReview:!pages.length};
}

export function pageRecords(captures,direction){
  const records=[];
  for(const capture of [...captures].sort((a,b)=>a.order-b.order)){
    if(!readyCapture(capture))continue;
    for(const page of orderedPages(capture,direction)){
      records.push({capture,page,number:records.length+1,text:page.ocrText??null});
    }
  }
  return records;
}
