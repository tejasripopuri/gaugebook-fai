import {repairOcrText,cleanReading} from "./callouts.mjs";
import {getDocument,GlobalWorkerOptions,Util,OPS} from "./vendor/pdf.min.mjs";
import {matchesRaster} from "./vision.mjs";
GlobalWorkerOptions.workerSrc=new URL("./vendor/pdf.worker.min.mjs",import.meta.url).href;
const W=1400,H=1082;
function canvas(w,h) {
  const c=document.createElement("canvas");c.width=w;c.height=h;return c;
}
function scaled(source,w,h) {
  if(Math.abs(w/h-W/H)>.005)throw Error("Use the full, upright SMP-1001 sheet with its original margins.");
  const c=canvas(W,H),ctx=c.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,W,H);ctx.drawImage(source,0,0,W,H);return c;
}
async function render(blob) {
  if((await blob.slice(0,5).text())!=="%PDF-") {
    const img=await createImageBitmap(blob);
    try {return scaled(img,img.width,img.height);} finally {img.close();}
  }
  const doc=await getDocument({data:await blob.arrayBuffer(),isEvalSupported:false}).promise;
  try {
    if(doc.numPages!==1)throw Error("Select the single-sheet adapter plate drawing.");
    const page=await doc.getPage(1),unit=page.getViewport({scale:1}),viewport=page.getViewport({scale:W/unit.width});
    if(Math.abs(unit.width/unit.height-W/H)>.005)throw Error("Drawing proportions do not match the training sheet.");
    const c=canvas(W,H);
    await page.render({canvasContext:c.getContext("2d"),viewport,background:"white"}).promise;
    return c;
  } finally {await doc.destroy();}
}
async function resource(path) {
  const response=await fetch(path);if(!response.ok)throw Error("Could not load "+path);
  return response.blob();
}
function pixels(c) {return c.getContext("2d").getImageData(0,0,W,H).data;}
const references=new Map();
async function reference(path) {
  if(!references.has(path))references.set(path,resource(path).then(render).then(pixels));
  return references.get(path);
}
export async function readDrawing(file) {
  const c=await render(file||await resource("sample.pdf")),data=pixels(c);
  for(const path of ["drawing.png","sample.pdf"]) {
    if(matchesRaster(data,await reference(path),W,H)) return c;
  }
  throw Error("The image differs from the reviewed Rev A sheet. Use the original PDF or its full-page PNG. Changed or unrecognized callouts need review.");
}
export function sourceCrop(page,row) {
  const [x,y,w,h]=row.crop,turned=[2,3].includes(row.id);
  const c=canvas(3*(turned?h:w),3*(turned?w:h)),ctx=c.getContext("2d");
  ctx.scale(3,3);
  if(turned){ctx.translate(h,0);ctx.rotate(Math.PI/2);}
  ctx.drawImage(page,x,y,w,h,0,0,w,h);
  return c;
}
let worker,ocrProgress=null;
// Progress reports from the OCR engine (status text and 0-1 fraction), used for on-screen progress.
const ocrLogger=m=>ocrProgress?.(m.status,m.progress);
async function workerInstance() {
  const {default:Tesseract}=await import("./vendor/ocr/tesseract.esm.min.js");
  const asset=name=>new URL("./vendor/ocr/"+name,import.meta.url).href;
  worker??=Tesseract.createWorker("eng",1,{workerPath:asset("worker.min.js"),corePath:asset("tesseract-core-lstm.wasm.js"),langPath:asset(""),workerBlobURL:false,logger:ocrLogger}).then(async w=>{await w.setParameters({tessedit_pageseg_mode:"6"});return w;}).catch(e=>{worker=undefined;throw e;});
  return worker;
}
export async function recognize(crop) {
  return (await (await workerInstance()).recognize(crop)).data.text.trim();
}
export async function sheetLines(canvas){
  const engine=await workerInstance();
  await engine.setParameters({tessedit_pageseg_mode:"11"});
  const {data}=await engine.recognize(canvas,{}, {blocks:true});
  return (data.blocks||[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines));
}
// Pixels across the longest side when a PDF page is rendered. Letter/A-size sheets keep 2600;
// large sheets (C, D, E size) get about 120 px per inch so their small text stays readable.
export function sheetPixels(points){
  return Math.round(Math.min(6000,Math.max(2600,points/72*120)));
}
// A scanned page is a picture covering most of the page. Its text layer, if any, was added by
// someone else's OCR and is often garbled ("I .550" for 1.550), so it is not exact CAD text.
async function isScannedPage(page){
  const {fnArray,argsArray}=await page.getOperatorList();
  const {width,height}=page.getViewport({scale:1});
  let last=null;
  for(let i=0;i<fnArray.length;i++){
    const op=fnArray.at(i);
    if(op===OPS.transform)last=argsArray.at(i);
    else if((op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject)&&last){
      const [a,b,c,d]=last;
      if(Math.abs(a*d-b*c)>=.5*width*height)return true; // the picture spans at least half the page
    }
  }
  return false;
}

export async function openSheets(file){
  if((await file.slice(0,5).text())==="%PDF-"){
    const doc=await getDocument({data:await file.arrayBuffer(),isEvalSupported:false}).promise;
    return {count:doc.numPages,async labels(pageNumber){
      // Raster geometry locates the views. Embedded labels, when present, resolve OCR glyph ambiguities.
      const page=await doc.getPage(pageNumber),base=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:sheetPixels(Math.max(base.width,base.height))/Math.max(base.width,base.height)});
      const {items}=await page.getTextContent();
      const scanned=await isScannedPage(page).catch(()=>false);
      const lines=[];
      for(const item of items){
        if(!item.str?.trim())continue;
        const [a,b,c,d,x,y]=Util.transform(viewport.transform,item.transform);
        const length=Math.hypot(a,b)||1,dx=a/length*item.width*viewport.scale,dy=b/length*item.width*viewport.scale;
        const xs=[x,x+dx,x+c*.8,x+dx+c*.8],ys=[y,y+dy,y+d*.8,y+dy+d*.8];
        lines.push({text:item.str.trim(),bbox:{x0:Math.min(...xs),y0:Math.min(...ys),x1:Math.max(...xs),y1:Math.max(...ys)},...(scanned&&{scanned:true})});
      }
      return lines;
    },async render(pageNumber){
      const page=await doc.getPage(pageNumber),base=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:sheetPixels(Math.max(base.width,base.height))/Math.max(base.width,base.height)});
      const c=canvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
      await page.render({canvasContext:c.getContext("2d"),viewport,background:"white"}).promise;
      return c;
    }};
  }
  // Large images are read at up to 3000 px; small ones (an old drawing scanned or photographed at
  // low resolution) are enlarged towards 4000 px so their small lettering is tall enough to read.
  const img=await createImageBitmap(file),long=Math.max(img.width,img.height);
  const scale=long>3000?3000/long:Math.min(2.5,4000/long);
  return {count:1,async render(){
    const c=canvas(Math.max(1,Math.round(img.width*scale)),Math.max(1,Math.round(img.height*scale)));
    const ctx=c.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,c.width,c.height);
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";ctx.drawImage(img,0,0,c.width,c.height);
    flattenPaper(c);
    return c;
  }};
}

// Aged or tinted paper (tan, yellowed, blue-grey prints) is evened out to white: each pixel is divided
// by the local paper shade, so the ink stays dark and the paper reads as plain white. A sheet that is
// already white is left as it is.
export function flattenPaper(c){
  const W=c.width,H=c.height,ctx=c.getContext("2d",{willReadFrequently:true}),img=ctx.getImageData(0,0,W,H),d=img.data;
  const gray=new Float32Array(W*H);
  for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=.299*d[j]+.587*d[j+1]+.114*d[j+2];
  const sample=[];for(let i=0;i<gray.length;i+=97)sample.push(gray[i]);sample.sort((a,b)=>a-b);
  if(sample[Math.floor(sample.length*.6)]>232)return;              // white paper already
  // the paper shade around each pixel: a bright value of each cell of a coarse grid, interpolated
  const cell=Math.max(16,Math.round(Math.max(W,H)/120)),gw=Math.ceil(W/cell),gh=Math.ceil(H/cell),paper=new Float32Array(gw*gh);
  for(let gy=0;gy<gh;gy++)for(let gx=0;gx<gw;gx++){
    const v=[];for(let y=gy*cell;y<Math.min(H,(gy+1)*cell);y+=3)for(let x=gx*cell;x<Math.min(W,(gx+1)*cell);x+=3)v.push(gray[y*W+x]);
    v.sort((a,b)=>a-b);paper[gy*gw+gx]=Math.max(40,v[Math.floor(v.length*.8)]);
  }
  for(let y=0;y<H;y++){
    const fy=Math.min(gh-1,Math.max(0,y/cell-.5)),y0=Math.floor(fy),y1=Math.min(gh-1,y0+1),ty=fy-y0;
    for(let x=0;x<W;x++){
      const fx=Math.min(gw-1,Math.max(0,x/cell-.5)),x0=Math.floor(fx),x1=Math.min(gw-1,x0+1),tx=fx-x0;
      const p=(paper[y0*gw+x0]*(1-tx)+paper[y0*gw+x1]*tx)*(1-ty)+(paper[y1*gw+x0]*(1-tx)+paper[y1*gw+x1]*tx)*ty;
      const v=Math.max(0,Math.min(255,gray[y*W+x]/p*255)),j=(y*W+x)*4;d[j]=d[j+1]=d[j+2]=v;
    }
  }
  ctx.putImageData(img,0,0);
}

// Read vertically printed dimensions in their natural orientation, then map the boxes back.
// onProgress(fraction 0-1, label) is optional and reports both OCR passes as one.
export async function dimensionLines(canvas,onProgress){
  const pass=(from,to)=>(status,p)=>{
    if(!onProgress)return;
    if(status==="recognizing text")onProgress(from+(to-from)*p,"Reading dimensions");
    else if(/loading|initializ/i.test(status||""))onProgress(from,"Starting the text reader");
  };
  ocrProgress=pass(0,.6);
  try{return await readBoth(canvas,()=>{ocrProgress=pass(.6,1);});}
  finally{ocrProgress=null;}
}
async function readBoth(canvas,secondPass){
  const upright=await sheetLines(canvas);
  secondPass();
  const turned=document.createElement("canvas");turned.width=canvas.height;turned.height=canvas.width;
  const ctx=turned.getContext("2d");ctx.translate(canvas.height,0);ctx.rotate(Math.PI/2);ctx.drawImage(canvas,0,0);
  const vertical=(await sheetLines(turned)).filter(l=>l.confidence>=45&&/[.±Ø⌀°]/.test(l.text)&&/\d/.test(l.text));
  for(const {bbox:b,...line} of vertical){
    const box={x0:b.y0,y0:canvas.height-b.x1,x1:b.y1,y1:canvas.height-b.x0};
    if(box.y1-box.y0<1.25*(box.x1-box.x0))continue;
    const overlaps=upright.some(({bbox:q,text})=>text.trim()===line.text.trim()&&q.x0<box.x1&&q.x1>box.x0&&q.y0<box.y1&&q.y1>box.y0);
    if(!overlaps)upright.push({...line,bbox:box});
  }
  return upright.map(line=>({...line,text:repairOcrText(cleanReading(line.text))}));
}

// Combine text fragments on one dimension line without joining distant table columns.
export function verifiedImageLines(ocr,embedded){
  if(!embedded.length)return ocr;
  const combined=[];
  for(const item of embedded){
    const prev=combined.at(-1),p=prev?.bbox,b=item.bbox,h=b.y1-b.y0;
    if(p&&h>0&&Math.abs(p.y1-b.y1)<h*.24&&Math.abs(p.y0-b.y0)<h*.32&&b.x0>=p.x1-h*.15&&b.x0-p.x1<h*.7){
      prev.text+=" "+item.text;p.x1=b.x1;p.y0=Math.min(p.y0,b.y0);
    }else combined.push(item.scanned?{text:repairOcrText(item.text),bbox:{...b}}:{text:item.text,bbox:{...b},fromPdfText:true}); // exact text inside a CAD PDF; a scan's text layer is OCR
  }
  // a scan's text layer is OCR: repair it after its fragments are joined ("I" + ".550" -> "1.550")
  for(const line of combined)if(!line.fromPdfText)line.text=repairOcrText(cleanReading(line.text));
  // On a scan, both readings are OCR: where they overlap, keep the more complete number
  // (the text layer's "734", "I 5", "45'" against our "1.734", "15°", "45°").
  const overlap=(a,b)=>Math.max(0,Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0))*Math.max(0,Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0));
  const numberIn=t=>(t.match(/\d*\.?\d+°?/g)||[]).sort((x,y)=>y.length-x.length)[0]||"";
  const better=(mine,theirs)=>{const a=numberIn(mine),b=numberIn(theirs),digits=s=>s.replace(/\D/g,"");
    return b.length>a.length&&digits(b).includes(digits(a))&&(/[.°]/.test(b)&&!/[.°]/.test(a)||b.length>=a.length+1);};
  for(const line of combined){
    if(line.fromPdfText)continue;
    const area=(line.bbox.x1-line.bbox.x0)*(line.bbox.y1-line.bbox.y0);
    const twin=ocr.find(o=>overlap(o.bbox,line.bbox)>.3*area&&better(line.text,o.text));
    if(twin)line.text=twin.text;
  }
  function covered({bbox:b}){
    return combined.some(({bbox:p})=>{
      const x=Math.min(b.x1,p.x1)-Math.max(b.x0,p.x0),y=Math.min(b.y1,p.y1)-Math.max(b.y0,p.y0);
      return x>0&&y>0&&x*y>(b.x1-b.x0)*(b.y1-b.y0)*.54;
    });
  }
  return [...combined,...ocr.filter(line=>!covered(line))];
}

// Basic dimensions are drawn inside a box. Returns bbox => true when dark lines enclose the text
// on all four sides (dimension and extension lines only ever cross one pair of sides).
export function boxDetector(canvas){
  const W=canvas.width,H=canvas.height;let data;
  const dark=(x,y)=>{if(x<0||y<0||x>=W||y>=H)return false;const i=(y*W+x)*4;return data[i]<140&&data[i+1]<140&&data[i+2]<140;};
  return b=>{
    data??=canvas.getContext("2d",{willReadFrequently:true}).getImageData(0,0,W,H).data;
    const x0=Math.round(b.x0),x1=Math.round(b.x1),y0=Math.round(b.y0),y1=Math.round(b.y1),w=x1-x0,h=y1-y0;
    if(w<4||h<4)return false;
    const reach=Math.max(4,Math.round(Math.min(w,h)*.9));
    const across=(from,to)=>{for(let y=from;y<=to;y++){let n=0;for(let x=x0;x<=x1;x++)if(dark(x,y))n++;if(n>=.85*(w+1))return true;}return false;};
    const down=(from,to)=>{for(let x=from;x<=to;x++){let n=0;for(let y=y0;y<=y1;y++)if(dark(x,y))n++;if(n>=.85*(h+1))return true;}return false;};
    return across(y0-reach,y0+1)&&across(y1-1,y1+reach)&&down(x0-reach,x0+1)&&down(x1-1,x1+reach);
  };
}
