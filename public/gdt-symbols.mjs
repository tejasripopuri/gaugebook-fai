// GD&T feature control frames, read from the drawing image itself.
// OCR turns a frame's symbol into noise ("e[", "6]"), so the frame is found from its ruled outline
// and the symbol in its first cell is matched by shape against the 14 standard symbols.
// Works on any "dark(x, y)" pixel test, so it runs on a canvas in the browser and on plain arrays in tests.

export const SYMBOLS={
  position:{symbol:"⌖",name:"True position"},
  perpendicularity:{symbol:"⊥",name:"Perpendicularity"},
  parallelism:{symbol:"∥",name:"Parallelism"},
  angularity:{symbol:"∠",name:"Angularity"},
  flatness:{symbol:"⏥",name:"Flatness"},
  straightness:{symbol:"⏤",name:"Straightness"},
  circularity:{symbol:"○",name:"Circularity"},
  cylindricity:{symbol:"⌭",name:"Cylindricity"},
  profileLine:{symbol:"⌒",name:"Profile of a line"},
  profileSurface:{symbol:"⌓",name:"Profile of a surface"},
  concentricity:{symbol:"◎",name:"Concentricity"},
  symmetry:{symbol:"⌯",name:"Symmetry"},
  runout:{symbol:"↗",name:"Circular runout"},
  totalRunout:{symbol:"⌰",name:"Total runout"},
};

// ---- templates: each symbol drawn from lines and arcs in a unit square (y down) ----------------
const line=(x0,y0,x1,y1)=>({line:[x0,y0,x1,y1]});
const arc=(cx,cy,r,from=0,to=2*Math.PI)=>({arc:[cx,cy,r,from,to]});
const SHAPES={
  position:[arc(.5,.5,.33),line(0,.5,1,.5),line(.5,0,.5,1)],
  perpendicularity:[line(.5,0,.5,1),line(0,1,1,1)],
  parallelism:[line(.15,1,.55,0),line(.45,1,.85,0)],
  angularity:[line(0,1,1,1),line(0,1,.85,.15)],
  flatness:[line(.3,.25,1,.25),line(1,.25,.7,.75),line(.7,.75,0,.75),line(0,.75,.3,.25)],   // a wide parallelogram
  circularity:[arc(.5,.5,.5)],
  cylindricity:[arc(.5,.5,.32),line(.02,1,.42,0),line(.58,1,.98,0)],
  profileLine:[arc(.5,1,.5,Math.PI,2*Math.PI)],
  profileSurface:[arc(.5,1,.5,Math.PI,2*Math.PI),line(0,1,1,1)],
  concentricity:[arc(.5,.5,.5),arc(.5,.5,.25)],
  symmetry:[line(.2,.2,.8,.2),line(0,.5,1,.5),line(.2,.8,.8,.8)],                         // three bars, the middle longest
  runout:[line(0,1,1,0),line(1,0,.6,.06),line(1,0,.94,.4)],
  totalRunout:[line(0,1,.55,.35),line(.55,.35,.3,.39),line(.55,.35,.52,.6),line(.45,1,1,.35),line(1,.35,.75,.39),line(1,.35,.97,.6),line(0,1,.45,1)],
};
const N=32;
function rasterize(shapes,size=96){
  const g=new Uint8Array(size*size),put=(x,y)=>{
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const X=Math.round(x)+dx,Y=Math.round(y)+dy;if(X>=0&&Y>=0&&X<size&&Y<size)g[Y*size+X]=1;}
  };
  const s=size*.9,o=size*.05;
  for(const sh of shapes){
    if(sh.line){const [a,b,c,d]=sh.line,n=Math.ceil(Math.hypot(c-a,d-b)*s)+1;for(let i=0;i<=n;i++)put(o+(a+(c-a)*i/n)*s,o+(b+(d-b)*i/n)*s);}
    else{const [cx,cy,r,f,t]=sh.arc,n=Math.ceil(r*s*(t-f))+8;for(let i=0;i<=n;i++){const a=f+(t-f)*i/n;put(o+(cx+r*Math.cos(a))*s,o+(cy+r*Math.sin(a))*s);}}
  }
  return {w:size,h:size,dark:(x,y)=>g[y*size+x]===1};
}

// The ink inside a box, cropped to its extent and scaled (keeping its proportions) into N x N.
function normalize({dark},x0,y0,x1,y1){
  let l=Infinity,t=Infinity,r=-1,b=-1;
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)if(dark(x,y)){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);}
  if(r<0)return null;
  const w=r-l+1,h=b-t+1,side=Math.max(w,h),ox=l-(side-w)/2,oy=t-(side-h)/2,g=new Uint8Array(N*N);
  for(let y=t;y<=b;y++)for(let x=l;x<=r;x++)if(dark(x,y)){
    const X=Math.min(N-1,Math.floor((x-ox)/side*N)),Y=Math.min(N-1,Math.floor((y-oy)/side*N));g[Y*N+X]=1;
  }
  return {g,aspect:w/h};
}
// Distance from every cell to the nearest ink (two-pass chamfer).
function distances(g){
  const d=new Float32Array(N*N);
  for(let i=0;i<N*N;i++)d[i]=g[i]?0:1e9;
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){const i=y*N+x;
    if(x>0)d[i]=Math.min(d[i],d[i-1]+1);if(y>0)d[i]=Math.min(d[i],d[i-N]+1);
    if(x>0&&y>0)d[i]=Math.min(d[i],d[i-N-1]+1.4);if(x<N-1&&y>0)d[i]=Math.min(d[i],d[i-N+1]+1.4);}
  for(let y=N-1;y>=0;y--)for(let x=N-1;x>=0;x--){const i=y*N+x;
    if(x<N-1)d[i]=Math.min(d[i],d[i+1]+1);if(y<N-1)d[i]=Math.min(d[i],d[i+N]+1);
    if(x<N-1&&y<N-1)d[i]=Math.min(d[i],d[i+N+1]+1.4);if(x>0&&y<N-1)d[i]=Math.min(d[i],d[i+N-1]+1.4);}
  return d;
}
function chamfer(a,b){
  const da=distances(a.g),db=distances(b.g);let s1=0,n1=0,s2=0,n2=0;
  for(let i=0;i<N*N;i++){if(a.g[i]){s1+=db[i];n1++;}if(b.g[i]){s2+=da[i];n2++;}}
  return (s1/Math.max(1,n1)+s2/Math.max(1,n2))/2;
}
let templates;
const tmpl=()=>templates??=Object.entries(SHAPES).map(([key,shapes])=>{const r=rasterize(shapes);return {key,...normalize(r,0,0,r.w,r.h)};});

// Which symbol is drawn in the box x0..x1, y0..y1 (the frame's first cell, inside its borders)?
export function classifySymbol(img,x0,y0,x1,y1){
  const cell=normalize(img,x0,y0,x1,y1);
  if(!cell)return null;
  if(cell.aspect>4)return {key:"straightness",...SYMBOLS.straightness,score:0};   // a single flat bar
  const ranked=tmpl().filter(t=>t.key!=="straightness").map(t=>({key:t.key,score:chamfer(cell,t)+Math.abs(Math.log(cell.aspect/t.aspect))*1.5}))
    .sort((a,b)=>a.score-b.score);
  const best=ranked[0];
  return best.score<4?{key:best.key,...SYMBOLS[best.key],score:best.score}:null;
}

// ---- the frame: its outline and cell dividers, found from a point inside it -----------------
// bbox: where OCR read part of the frame (pixels). Returns {x0,y0,x1,y1,cells:[[x0,x1],...]} or null.
export function findFrame(img,bbox){
  const {w:W,h:H}=img,dark=img.faint||img.dark,h=Math.max(4,bbox.y1-bbox.y0),cx=Math.round((bbox.x0+bbox.x1)/2),cy=Math.round((bbox.y0+bbox.y1)/2);
  const near=(x,y)=>dark(x,y)||dark(x,y-1)||dark(x,y+1);
  // a horizontal rule crossing the middle of the text at row y, as far as it runs: [left, right]
  const rule=y=>{
    let start=-1;for(let d=0;d<=10&&start<0;d++){if(near(cx+d,y))start=cx+d;else if(near(cx-d,y))start=cx-d;}
    if(start<0)return null;
    // follow the line both ways: scanned rules are faint, broken and slightly tilted, so the row may
    // drift a pixel at a time and breaks of up to about half a character are bridged
    const bridge=Math.max(6,h*.6);
    const follow=step=>{
      let row=y,end=start,gap=0,solid=0;
      for(let x=start+step;x>=0&&x<W&&gap<=bridge;x+=step){
        const hit=[row,row-1,row+1].find(r=>dark(x,r));
        if(hit!==undefined){row=hit;end=x;gap=0;solid++;}else gap++;
      }
      return {end,solid};
    };
    const L=follow(-1),R=follow(1),l=L.end,r=R.end;
    if(r-l<3*h||l>bbox.x0+h||r<bbox.x1-h)return null;
    // a ruled line is solid along most of its length; a row of text with gaps bridged is not
    return L.solid+R.solid>=(r-l)*.85?[l,r]:null;
  };
  let top=null,bottom=null;
  for(let y=cy;y>=Math.max(0,cy-2.5*h);y--){const r=rule(y);if(r){top={y,r};break;}}
  for(let y=cy;y<Math.min(H,cy+2.5*h);y++){const r=rule(y);if(r){bottom={y,r};break;}}
  if(!top||!bottom||bottom.y-top.y<h*.9)return null;
  // the frame is where both rules run (a leader line may continue one of them past the frame)
  const x0=Math.max(top.r[0],bottom.r[0]),x1=Math.min(top.r[1],bottom.r[1]);
  if(x1-x0<3*h)return null;
  // vertical dividers, including the two ends: columns dark over most of the height between the rules
  const y0=top.y,y1=bottom.y,cols=[];
  for(let x=x0-2;x<=x1+2;x++){let n=0;for(let y=y0;y<=y1;y++)if(dark(x,y)||dark(x-1,y)||dark(x+1,y))n++;if(n>=(y1-y0+1)*.75)cols.push(x);}
  const runs=[];for(const x of cols){const last=runs.at(-1);if(last&&x-last[1]<=2)last[1]=x;else runs.push([x,x]);}
  // a frame's cells are never much narrower than it is tall: an upright stroke closer than that to the
  // last divider is part of a symbol (the bar of ⌖ or ⊥), not a divider; the far end always counts
  const dividers=[];
  for(const r of runs){if(!dividers.length||r[0]-dividers.at(-1)[1]>=.6*(y1-y0))dividers.push(r);}
  if(runs.length&&dividers.at(-1)!==runs.at(-1)){if(runs.at(-1)[0]-dividers.at(-1)[1]>=.3*(y1-y0))dividers.push(runs.at(-1));else dividers[dividers.length-1]=runs.at(-1);}
  if(dividers.length<3)return null;            // the two ends and at least one divider
  const cells=[];for(let i=0;i+1<dividers.length;i++)if(dividers[i+1][0]-dividers[i][1]>2)cells.push([dividers[i][1]+1,dividers[i+1][0]-1]);
  return cells.length>=2?{x0:dividers[0][0],y0,x1:dividers.at(-1)[1],y1,cells}:null;
}

// For the reading pipeline: bbox (pixels) -> {box, symbol, name} for the frame around it, or null.
export function frameReader(canvas){
  let img;
  return bbox=>{
    if(!img){
      const W=canvas.width,H=canvas.height,data=canvas.getContext("2d",{willReadFrequently:true}).getImageData(0,0,W,H).data;
      // frame rules on a scan are often grey (faint); the symbol itself is matched on dark ink only
      const at=(x,y,t)=>x>=0&&y>=0&&x<W&&y<H&&data[(y*W+x)*4]<t;
      img={w:W,h:H,dark:(x,y)=>at(x,y,150),faint:(x,y)=>at(x,y,190)};
    }
    const frame=findFrame(img,bbox);
    if(!frame)return null;
    const [a,b]=frame.cells[0],pad=2;
    const found=classifySymbol(img,a+pad,frame.y0+pad+1,b-pad+1,frame.y1-pad);
    return {box:{x0:frame.x0,y0:frame.y0,x1:frame.x1,y1:frame.y1},...(found&&{symbol:found.symbol,name:found.name,key:found.key})};
  };
}
