'use strict';
// A single scene owns the canvases in this worker. No frames queue up while the UI is hidden.
let background=false;const breathe=()=>background?new Promise(r=>setTimeout(r,36)):Promise.resolve();
let frameClip=null,render,controls,engine,small=false,idx;
let prev=0;const marks={};function stamp(k){const now=performance.now();if(prev&&!marks[k])marks[k]=Math.round(now-prev);prev=now}
const images={},canvases={frame:new OffscreenCanvas(1672,940)};
const $=id=>images[id]||canvases[id];
const document={createElement(tag){if(tag!=='canvas')throw Error('unsupported element '+tag);return new OffscreenCanvas(1,1)},getElementById:$,querySelectorAll:()=>Array.from({length:24},(_,j)=>images['sail'+j])};
const matchMedia=()=>({matches:small});let innerWidth=0;
const compiling=[];
function linkSceneProgram(gl,program,finish,fail,current){
 const parallel=gl.getExtension('KHR_parallel_shader_compile');
 gl.linkProgram(program);
 compiling.push(new Promise((resolve,reject)=>{
  async function complete(){
   try{
    if(!current()||gl.isContextLost())throw Error('context lost');
    if(parallel&&!gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)){setTimeout(complete,12);return}
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)||'shader link');
    await finish();resolve()
   }catch(e){reject(e)}
  }
  setTimeout(complete,12)
 }))
}
function start(){
  const sails={offload:()=>false};
  /*ENGINE*/
  switch(['lamp','pass','clock','cape','luck'][idx]){
  case 'lamp': {engine=seaRoom;const zoom=new OffscreenCanvas(1,1);render=([t,rect,w,h])=>{if(!rect)return engine.draw(t);if(zoom.width!==w||zoom.height!==h){zoom.width=w;zoom.height=h}return engine.draw(t,rect,zoom.getContext('2d',{alpha:false}))};break;}
  case 'pass': {engine=passEngine;render=args=>engine.draw($('peakBase'),...args);break;}
  case 'clock': {engine=coveEngine;controls={train:coveTrain};render=args=>engine.draw($('coveBase'),...args);break;}
  case 'cape': {engine=capeEngine;render=args=>engine.draw(...args);break;}
  case 'luck': {engine=whaleEngine;render=args=>engine.draw(...args);break;}
  }
}
const faults=e=>postMessage({fault:String(e?.stack||e).slice(0,320)});
self.onunhandledrejection=e=>faults(e.reason);
self.onmessage=async({data:d})=>{
 try{
  if(d.urgent){background=false;return}
  if(d.init){background=!!d.background;
    stamp("init");idx=d.index;small=d.lite;innerWidth=d.width;
    await Promise.all(Object.entries(d.inputs).map(async([key,source])=>{
      const val=source instanceof Blob?await createImageBitmap(source,{premultiplyAlpha:'none',colorSpaceConversion:'none'}):source;
      if(typeof val==='string')images[key]={textContent:val};
      else {images[key]=val;Object.defineProperties(val,{naturalWidth:{value:val.width},naturalHeight:{value:val.height},complete:{value:true},decode:{value:()=>Promise.resolve()}})}
    }));
    stamp("decode");await start();stamp('start');
    if(idx===0){await engine.ready;if(!engine.readyNow)throw Error(engine.failure)}
    if(idx===1)engine.warm($('peakBase'));
    if(idx===2){controls.train.init();engine.warm($('coveBase'))}
    if(idx===3)engine.prepare();
    await Promise.all(compiling);
    // Warm up the exact same rendering path used by the first real frame.
  }
  if(d.control){if(d.control==='phase')engine.phase=d.value;else engine.cue(...d.value);return}

  frameClip=small&&d.clip&&!d.init?d.clip:null;
  const out=await render(d.args);
  if(!out?.transferToImageBitmap)throw Error('no worker surface');
  const bitmap=out.transferToImageBitmap();
  const state=d.init?(idx===0?{ready:engine.readyNow}:engine.check()):null;
  if(state){stamp('draw');state.marks=marks}
  postMessage({bitmap,state,phase:idx===0?engine.phase:0},[bitmap]);
 }catch(e){faults(e)}
};
