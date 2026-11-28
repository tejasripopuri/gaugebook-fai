import test from "node:test";
import assert from "node:assert/strict";
import {findFrame,classifySymbol} from "../public/gdt-symbols.mjs";

// A test image: a frame | symbol | .005 | A | drawn as pixels, like a rendered drawing.
function sheet(drawSymbol){
  const W=400,H=120,g=new Uint8Array(W*H),put=(x,y)=>{x=Math.round(x);y=Math.round(y);if(x>=0&&y>=0&&x<W&&y<H)g[y*W+x]=1;};
  const hline=(x0,x1,y)=>{for(let x=x0;x<=x1;x++){put(x,y);put(x,y+1);}},vline=(x,y0,y1)=>{for(let y=y0;y<=y1;y++){put(x,y);put(x+1,y);}};
  const top=40,bottom=80;hline(50,330,top);hline(50,330,bottom);for(const x of [50,90,250,290,330])vline(x,top,bottom);
  drawSymbol({put,hline,vline,x0:54,y0:44,s:32});
  for(let x=120;x<200;x+=18)for(let y=52;y<70;y++)put(x+(y%5),y);   // ".005" stand-in text strokes
  return {img:{w:W,h:H,dark:(x,y)=>x>=0&&y>=0&&x<W&&y<H&&g[y*W+x]===1},text:{x0:118,y0:50,x1:205,y1:72}};
}
const circle=(put,cx,cy,r)=>{for(let a=0;a<720;a++)put(cx+r*Math.cos(a*Math.PI/360),cy+r*Math.sin(a*Math.PI/360));};

test("a feature control frame is found around its text, with its cells", () => {
  const {img,text}=sheet(({put,hline,vline,x0,y0,s})=>{circle(put,x0+s/2,y0+s/2,s*.3);hline(x0,x0+s,y0+s/2);vline(x0+s/2,y0,y0+s);});
  const f=findFrame(img,text);
  assert.ok(f,"frame found");
  assert.equal(f.cells.length,4,"symbol, tolerance and two datum cells (the ⌖ bar is not a divider)");
  assert.ok(Math.abs(f.x0-50)<=2&&Math.abs(f.x1-331)<=2);
});

test("the symbol in the first cell is named", () => {
  const cases={
    position:({put,hline,vline,x0,y0,s})=>{circle(put,x0+s/2,y0+s/2,s*.3);hline(x0,x0+s,y0+s/2);vline(x0+s/2,y0,y0+s);},
    perpendicularity:({hline,vline,x0,y0,s})=>{vline(x0+s/2,y0,y0+s);hline(x0,x0+s,y0+s);},
    circularity:({put,x0,y0,s})=>circle(put,x0+s/2,y0+s/2,s*.45),
    concentricity:({put,x0,y0,s})=>{circle(put,x0+s/2,y0+s/2,s*.45);circle(put,x0+s/2,y0+s/2,s*.2);},
    straightness:({hline,x0,y0,s})=>hline(x0,x0+s,y0+s/2),
  };
  for(const [key,draw] of Object.entries(cases)){
    const {img,text}=sheet(draw),f=findFrame(img,text),[a,b]=f.cells[0];
    assert.equal(classifySymbol(img,a+2,f.y0+3,b-1,f.y1-2)?.key,key,key);
  }
});

test("text that is not in a frame has no frame", () => {
  const W=300,H=100,img={w:W,h:H,dark:(x,y)=>y===50&&x>20&&x<280};   // a lone dimension line
  assert.equal(findFrame(img,{x0:100,y0:30,x1:160,y1:45}),null);
});
