const sounding=(()=>{
 const W=1672,H=941,pi=Math.PI,cos=Math.cos,sin=Math.sin;
 const sat=x=>Math.min(1,Math.max(0,x)),ease=x=>(x=sat(x),x*x*(3-2*x));
 const fade=(a,b,t)=>ease((t-a)/(b-a));
 const env=(t,a,b,c,d)=>fade(a,b,t)*(1-fade(c,d,t));
 const curve=[[0,690],[129,691],[190,683],[244,679],[302,676],[375,689],[435,696],[498,700],[549,691],[590,702],[675,711],[744,708],[817,690],[914,699],[993,684],[1086,673],[1125,677],[1162,695],[1209,706],[1304,717],[1395,714],[1459,706],[1514,684],[1551,680],[1582,664],[1618,674],[1672,680]];
 function lip(x){
   x=Math.min(W,Math.max(0,x));let j=1;while(curve[j][0]<x)j++;
   const p=curve[j-1],q=curve[j],s=curve[Math.max(0,j-2)],e=curve[Math.min(curve.length-1,j+1)],n=q[0]-p[0],t=(x-p[0])/n;
   return p[1]+(q[1]-p[1])*ease(t)+n*t*(1-t)*((q[1]-s[1])/(q[0]-s[0])*(1-t)-(e[1]-p[1])/(e[0]-p[0])*t);
 }
 const sheet=(w=W,h=H)=>{const a=document.createElement('canvas');a.width=w;a.height=h;return a.getContext('2d',{willReadFrequently:true})};
 function materials(img,jaw){
   const a=sheet(),c=sheet();
   a.drawImage(img,0,0,W,H);const px=a.getImageData(0,0,W,H).data;

   const fill=(d,k='#fff')=>{c.fillStyle=k;c.fill(new Path2D(d))};
   // The unbroken back and ventral pleats continue beneath the moving contact.
   fill('M112 791 Q193 723 267 692 Q358 639 421 622 Q457 611 512 597 L560 585 584 573 605 551 631 547 641 531 689 525 715 509 737 483 772 468 810 447 837 432 866 394 908 398 941 374 975 371 1060 395 1092 414 1168 413 1201 413 1260 392 1329 401 1378 425 1407 437 1419 467 1428 476 Q1451 477 1460 476 Q1470 463 1488 474 L1509 475 1517 472 1566 476 Q1582 472 1591 489 Q1625 493 1631 518 Q1641 523 1640 548 Q1634 568 1626 574 Q1622 590 1608 604 L1575 657 1559 689 1536 749 1509 787Z');
   // The needles, spars and pennant get separate optical mattes.
   fill('M602 561 L635 488 725 472 742 403 827 386 882 287 944 356 975 407 933 447Z','#888');
   fill('M863 406L880 405 894 381 929 375 959 375 994 407Z');
   fill('M941 385Q932 316 982 288L904 267 810 297 793 251 911 188 981 134 1071 118 1106 74 1195 80 1240 99 1290 136 1375 174 1377 221 1234 218 1248 257 1177 237 1160 301 1101 346 1032 377 993 387Z','#888');
   fill('M960 399Q928 329 1000 288L1037 268 1084 221 1058 257 Q1047 278 1084 270 Q1079 290 1036 299 Q986 309 1018 355L1033 373 1067 394 1111 418 1021 442Z');
   fill('M995 349L1072 330 1108 331 1133 292 1224 291 1259 306 1268 365 1306 377 1336 303 1361 308 1405 444 1397 454 1257 450 1043 423Z','#888');
   fill('M1056 403L1066 369 1111 354 1126 307 1132 299 1178 296 1199 301 1233 302 Q1253 308 1245 358 L1231 379 1222 412 1177 440 1074 422Z');
   fill('M1278 233L1273 220 1269 233 1247 388 1253 391Z');
   fill('M1067 385L1202 384 1221 372 1242 378 1253 377 1267 373 1285 386 1316 388 1341 415 1378 429 1406 442 1418 478 1387 490 1315 493 1253 499 1140 454Z');
   fill('M1362 429L1392 430 1402 442 1411 460 1388 474 1353 458Z');
   fill('M872 404L901 390 939 375 985 378 1070 373 1109 384 1208 451 1174 497 1002 538 851 552 685 583 581 583 614 552 673 540 728 511 787 475 818 453Z');
   c.lineWidth=2.8;c.strokeStyle='#fff';c.stroke(new Path2D('M1266 280Q1277 343 1306 385M1246 322L1271 261'));
   const mold=c.getImageData(0,0,W,H),mask=mold.data;
   c.clearRect(0,0,W,H);
   fill('M466 524L506 442 541 444 578 553H466Z');
   const vessel=c.getImageData(0,0,W,H).data;
   for(let y=0;y<804;y++)for(let x=0;x<W;x++){
     const n=(x+y*W)*4,r=px[n],g=px[n+1],b=px[n+2],tone=mask[n];
     let v=mask[n+3]/255;
     if(tone>0&&tone<232){
       const blue=(b-r)*.88+(b-g)*.5;
       let key=Math.max(fade(98,46,blue),fade(119,163,r),fade(83,43,b));
       if(y<282&&x>796&&x<1370)key=Math.max(key,fade(90,141,g),fade(91,124,g)*fade(138,170,b));
       if(y>304&&x>1277&&y<436)key=Math.max(fade(98,54,blue),fade(134,162,r),fade(80,57,b));
       if(y>396&&x<854)key=Math.max(fade(95,65,blue),fade(130,179,r),fade(92,45,b));
       v*=key;
     }
     if(x>1269&&x<1406&&y>235&&y<310){
       const pennant=fade(7,61,r-g)*fade(-61,29,r-b);
       mask[n+1]=Math.round(255*pennant*fade(1271,1277,x));
     }else mask[n+1]=0;
     if(x>465&&x<579&&y>442&&y<554&&vessel[n+3]>0){
       let rig=Math.max(fade(88,54,b),fade(29,66,r-g),fade(128,176,r)*fade(77,32,b-r));
       if(y<524&&Math.abs(x-507)<1.9&&y>450)rig=1;
       if(y<532&&Math.abs(x-533.5)<1.6&&y>460)rig=1;
       if(y>531&&y<551&&x>475+(y-531)*.26&&x<565-(y-531)*.38)rig=1;
       mask[n+2]=255*rig;
     }else mask[n+2]=0;
     if(y>464&&y<675&&x>=1421&&x<1646){
       if(y<495){if(y>466&&r>170&&b>165&&y>470-.008*(x-1400))v=Math.max(v,fade(168,215,r))}
       if(y>529&&x>1580&&y<603&&r>155&&x<1641)v=Math.max(v,fade(155,215,r)*.9)
     }
     mask[n]=Math.round(255*v);mask[n+3]=255;
   }
   for(let n=W*804*4;n<mask.length;n+=4){mask[n]=mask[n+1]=mask[n+2]=0;mask[n+3]=255}
   c.putImageData(mold,0,0);
   return c.canvas;
 }
 function state(t,age,first=99){
   const u=age[0],a=age[1],b=age[2],d=age[4],wind=env(d,0,.34,1,2.4);
   const awake=env(u,0,.58,2.35,4.52);
   const inhale=env(u,.02,.81,.88,2.85);
   const settle=env(u,1.69,2.77,2.85,4.85);
   const swell=env(b,0,.71,1.55,3.8);
   const blink=(time)=>env(time,0,.27,.39,.825);
   const rest=1-fade(1.6,2.88,t);
   // Two natural blinks with long irregular intervals. The pupil never follows a lid.
   const idle=Math.max(blink((t+12.4)%21.4),blink((t+2.35)%27.9));
   const shut=Math.max(rest, idle*(1-awake),env(u,1.56,1.795,1.85,2.34),env(u,.55,.72,.76,1.18)*.33);
   const phase=2*pi*t/8.2+.22*sin(.705*t);
   const y=2.86*cos(phase)+1.88*sin(1.665*t+.6)+.88*sin(.212*t)-14.8*inhale+3.42*settle-3*swell*sin(3.13*b);
   const pitch=.0038*cos(phase-.73)+.00136*sin(1.939*t)-.0108*inhale+.0061*settle;
   const x=2.4*sin(phase-.5)+.6*sin(.282*t)+3.27*inhale;
   const roll= .006*sin(phase+2.58)+.018*inhale;
   return {x,y,pitch,roll,shut,wind,awake,inhale,settle,swell,flash:env(a,0,.3,.5,2.81)};
 }
 return {state,materials,W,H,lip,sheet,env,fade};
})();
;const whaleEngine=(()=>{
 const {W,H,sheet,lip,state}=sounding;
 let ready=false,lost=false,gl,fail='',complete=false,drawList=[],mask,flat,stage,basic;
 const surface=document.createElement('canvas');
 surface.width=W;surface.height=H;
 const vert='#version 300 es\nvoid main(){vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(2.*v-1.,0.,1.);}';
 function init(){
   if(lost||complete)return;
   const layers=['turtleArt','turtleBay','turtleSkin','turtleEye'].map($);
   if(layers.some(l=>!l?.naturalWidth))return;
   complete=true;
   try{
    gl=surface.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,premultipliedAlpha:false,depth:false,stencil:false});
    if(!gl){fail='2D';return}
    const header=$('luckCommon').textContent.trim()+'\n';
    function shader(code,type){
      const o=gl.createShader(type);
      gl.shaderSource(o,code);gl.compileShader(o);
      if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(o));
      return o
    }
    function palette(slot,source,repeat=false){
      const tx=gl.createTexture();gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(gl.TEXTURE_2D,tx);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
      for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,repeat?gl.REPEAT:gl.CLAMP_TO_EDGE);
      for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);
      if(repeat)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,256,0,gl.RGBA,gl.UNSIGNED_BYTE,source);
      else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    }
    const add=(name,point,geo)=>{
       const pr=gl.createProgram();
       for(const [code,type] of [[point?header+$(point).textContent:vert,gl.VERTEX_SHADER],[header+$(name).textContent,gl.FRAGMENT_SHADER]]){
          const q=shader(code,type);gl.attachShader(pr,q);gl.deleteShader(q)
       }
       gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(name+' '+gl.getProgramInfoLog(pr));
       gl.useProgram(pr);
       const u=n=>gl.getUniformLocation(pr,n);
       ['plate','fjord','body','shut','masks','cells'].forEach((n,j)=>gl.uniform1i(u(n),j));
       const slots=['time','pose','act','reply','energy','more','framing'].map(u);
       const vao=gl.createVertexArray();gl.bindVertexArray(vao);
       let count=0;
       if(Array.isArray(geo)){
         const [nx,ny,fn]=geo,p=new Float32Array((nx+1)*(ny+1)*3),indices=new Uint32Array(nx*ny*6);
         let q=0;
         for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
           const idx=j*(nx+1)+i;
           p.set(fn(i/nx,j/ny),idx*3);
           if(i<nx&&j<ny){let b=idx+nx+1;indices.set([idx,idx+1,b,b,idx+1,b+1],q);q+=6}
         }
         gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,p,gl.STATIC_DRAW);
         gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
         gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);count=q
       }
       drawList.push((t,a,h,profile,north,south)=>{
        gl.useProgram(pr);gl.bindVertexArray(vao);
        gl.uniform1f(slots[0],t);gl.uniform4f(slots[1],h.x,h.y,h.pitch,h.roll);
        gl.uniform4f(slots[2],a[0],a[1],a[2],a[3]);
        gl.uniform4f(slots[3],h.shut,h.awake,h.inhale,h.settle);
        gl.uniform4f(slots[4],h.inhale,h.swell,h.flash,profile===2?3:1);
        gl.uniform3f(slots[5],h.wind,a[5],a[4]);
        gl.uniform2f(slots[6],north,south);
        if(count)gl.drawElements(gl.TRIANGLES,name==='luckTide'&&south===0?610*148*6:count,gl.UNSIGNED_INT,0);
        else if(geo===true){
          if(a[0]>=.61&&a[0]<3.3)gl.drawArrays(gl.POINTS,0,1230);
          gl.drawArrays(gl.POINTS,1230,1080);
          if(a[1]<3.4)gl.drawArrays(gl.POINTS,2310,162);
          if(a[4]<3.77)gl.drawArrays(gl.POINTS,2472,331);
        }else if(name!=='luckPlume'||(a[0]>=.612&&a[0]<3.6))gl.drawArrays(gl.TRIANGLES,0,3);
       })
    };
    mask??=sounding.materials(layers[0],layers[2]);
    layers.concat(mask).forEach((a,i)=>palette(i,a));
    const cells=new Uint8Array(256*256*4);let seed=3871763;
    for(let i=0;i<65536;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;cells[4*i]=seed&255;cells[4*i+1]=Math.round(lip((i%256+.5)*W/256)-552);cells[4*i+3]=255}
    palette(5,cells,true);
    add('luckSky');
    // Rest-world relief in focal-length units, then roll and pitch the entire load together.
    const hump=(x,y)=>Math.exp(-x*x-y*y);
    add('luckSkin','luckSpine',[296,148,(u,v)=>{
       const x=89.+1579*u,y=59+742*v;
       const depth=139.*hump((x-1204)/487,(y-657)/153)+57.*hump((x-1534)/185,(y-563)/114)-42.*hump((x-1068)/225,(y-213)/153);
       return [x,y,depth]
    }]);
    add('luckTide','luckSea',[610,220,(u,v)=>{
       const x=-60+u*(W+120), row=Math.round(v*220);
       return [x,row<=148?row/148*1.073-.073:1+(row-148)/72,lip(x)]
    }]);
    add('luckPlume');
    add('luckSpray','luckDrops',true);
    gl.viewport(0,0,W,H);gl.disable(gl.DITHER);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    ready=true;fail='';
   }catch(e){fail=String(e);console.error(fail)}
 }
 surface.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;ready=false});
 surface.addEventListener('webglcontextrestored',()=>{lost=false;complete=false;drawList=[]});
 function draw(t,a,profile=2,north=0,south=0){
   init();const h=state(t,a);
   if(ready){
     const height=H+north+south;
     if(height!==surface.height){surface.height=height;gl.viewport(0,0,W,height)}
     for(const pass of drawList)pass(t,a,h,profile,north,south);
     return surface
   }
   return $('turtleArt')
 }
 return {draw,prepare:init,check:()=>({ready,failure:fail,gl:gl?.getError()??0,lost}),get matte(){return mask}};
})();
;
