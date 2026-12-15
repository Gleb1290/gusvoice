const frameClip=null;
const sails=(()=>{
 'use strict';
 const {group,soundNames}=window.reviewHost.assets;
 const tags=['lamp','pass','clock','cape','luck','ending'];
 const nodes=Object.fromEntries([...document.querySelectorAll('img[data-asset]')].map(img=>[img.dataset.asset,img]));
 const byId=id=>document.getElementById(id);
 const wait=byId('chartWait'),note=wait.querySelector('span'),retry=wait.querySelector('button');
 const loaded=new Map(),decoded=new Map(),cache=new Map();
 const warm=['outside','inside','chart','inside'];
 const names=['Маяк','Перевал','Часовая бухта','Гусиный мыс','Остров удачи','Бухта чудаков'];
 let firstResolve,initial,started=false,opening=false,changing=0;
 const activity=[];
 const status=()=>[...cache].map(([i,v])=>({i,gpu:v.state?.ready??false,worker:!!v.worker,frames:v.frames,marks:v.state?.marks,ms:v.cost,problem:v.problem||''}));
 const shaders=Object.fromEntries([...document.querySelectorAll('script[id]')].filter(s=>/glsl|shader/.test(s.type)).map(s=>[s.id,s.textContent]));

 const log=(key,e)=>{activity.push([key,Math.round(performance.now()),e]);if(activity.length>48)activity.shift()};
 function once(map,key,fn){
   if(map.has(key))return map.get(key);
   const p=Promise.resolve().then(fn);map.set(key,p);
   p.catch(()=>{if(map.get(key)===p)map.delete(key)});return p
 }

 async function plates(tag,slot){
    const raw=await window.reviewHost.files(tag,group[tag],slot?.controller.signal);
    const keep={lamp:'base',pass:'peakBase',luck:'turtleArt'}[tag];
    if(keep&&!slot?.closed){
      const url=URL.createObjectURL(raw[keep]);
      try{nodes[keep].src=url;await nodes[keep].decode()}finally{URL.revokeObjectURL(url)}
    }
    return raw
 }
 function images(tag){
   return once(loaded,tag,async()=>{
     const blobs=await plates(tag);
     const list=group[tag],lookup={};
     await Promise.all(list.map(key=>once(decoded,key,async()=>{
        const img=nodes[key]||new Image();img.decoding='async';img.src=URL.createObjectURL(blobs[key]);
        await img.decode();if(!img.naturalWidth)throw Error('empty '+key);return img
     }).then(img=>{lookup[key]=img})));
     log(tag,'decoded');return lookup
   })
 }
 function showError(work){
   wait.hidden=false;note.textContent='Не всё загрузилось';retry.hidden=false;
   retry.onclick=()=>{retry.hidden=true;note.textContent='Загружаем…';work()};
   retry.focus({preventScroll:true});
 }
 function first(){return initial??=new Promise(r=>{firstResolve=r})}
 const mediaUrls=new Map(),progress=wait.querySelector('[role=progressbar]');
 const number=wait.querySelector('strong'),done=new Set();
 let value=0;
 function count(id,points,label){
    if(done.has(id))return;
    done.add(id);value+=points;
    const percent=id==='ready'?100:Math.min(99,Math.floor(value+1e-6));
    progress.style.setProperty('--done',percent+'%');
    progress.setAttribute('aria-valuenow',percent);number.textContent=percent+'%';
    if(label)note.textContent=label
 }
 async function reel(id,weight){
    if(mediaUrls.has(id))return;

    note.textContent=id==='film'?'Загружаем мультфильм…':'Загружаем музыку…';
    const response=await window.reviewHost.asset(id);
    const total=Number(response.headers.get('content-length'));
    const reader=response.body.getReader(), chunks=[];
    let size=0,steps=0;
    for(;;){
      const {done:finished,value:chunk}=await reader.read();
      if(finished)break;
      size+=chunk.byteLength;
      chunks.push(chunk);
      const n=total>0?Math.min(weight-1,Math.floor(size/total*(weight-1))):0;
      while(steps<n)count(id+steps++,1)
    }
    if(!size||total>0&&size!==total)throw Error('incomplete media');
    while(steps<weight-1)count(id+steps++,1);
    const url=URL.createObjectURL(new Blob(chunks,{type:id==='film'?'video/mp4':'audio/mpeg'}));
    // Keep the real player primed while the islands load. A temporary video
    // validates metadata but discards the decoder before the first frame.
    const movie=id==='film',el=movie?film:document.createElement('audio');
    const events=new AbortController();
    let timeout,grace;
    try{
       await new Promise((resolve,reject)=>{
          const opts={once:true,signal:events.signal};
          timeout=setTimeout(()=>reject(Error('media timeout '+id)),20000);
          el.addEventListener('loadedmetadata',()=>{
             if(!movie||el.readyState>=HTMLMediaElement.HAVE_FUTURE_DATA)return resolve();
             // Some mobile engines defer decoding hidden video until a gesture.
             grace=setTimeout(resolve,1500)
          },opts);
          if(movie)el.addEventListener('canplay',resolve,opts);
          el.addEventListener('error',()=>reject(Error('media '+id)),opts);
          el.preload=movie?'auto':'metadata';el.src=url
       });
       if(!Number.isFinite(el.duration)||!el.duration)throw Error('duration '+id);
       mediaUrls.set(id,url);count(id,1)
    }catch(error){URL.revokeObjectURL(url);throw error}
    finally{
       clearTimeout(timeout);clearTimeout(grace);events.abort();
       if(!movie||!mediaUrls.has(id)){el.removeAttribute('src');el.load()}
    }
 }
 // Bounded parallel decoding keeps memory peaks down, especially on mobile.
 async function pool(list,limit,work){
   const queue=list.slice();
   const results=await Promise.allSettled(Array.from({length:limit},async()=>{
      while(queue.length)await work(queue.shift())
   }));
   const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason
 }
 async function preload(){
    await document.fonts.ready;
    await pool(['outside','inside','chart','gears'],2,async tag=>{
       await images(tag);count(tag,3,'Разворачиваем карту…')
    });
    if(!done.has('atlas')){
       buildHarbour();
       for(let n=0;n<48;n++)yawArt(nodes['yaw'+n]);
       atlas.draw(ctx,0,pulses,true,-1);
       count('atlas',3)
    }
    await pool([async()=>{
       if(window.reviewHost.media){await reel('film',20);await reel('song',5)}
       else count('short',25);
       await reel('score',2);
       await voyageScore.prepare(mediaUrls.get('score'))
    },async()=>{
       const bank=await library();
       if(soundNames.some(k=>!bank[k])){loading=null;throw Error('incomplete bank')}
       await pool(soundNames,4,async k=>{await sample(k);count('sfx:'+k,8/soundNames.length)});
       decoder=null
    }],2,task=>task());
    await pool(tags.map((_,i)=>i),2,async i=>{
       if(done.has(tags[i]))return;
       note.textContent='Готовим острова · '+(1+tags.filter(t=>done.has(t)).length)+' из 6';
       await prepare(i);count(tags[i],8)
    });
    count('ready',2,'Можно отплывать!')
 }
 function run(start){
   byId('app').inert=true;
   const boot=async()=>{
     try{
       await preload()
     }catch(e){console.warn('Opening',e.message);showError(boot);return}
     wait.hidden=true;byId('app').inert=false;opening=true;start();started=true;mixer.syncScore();firstResolve(true);redraw()
   };
   boot()
 }
 function scene(n){
   if(!opening)return false;
   const epoch=++changing;
   const tag=warm[n];
   if(loaded.has(tag)&&group[tag].every(id=>nodes[id]?.naturalWidth)){
     wait.hidden=true;return true
   }
   wait.hidden=false;note.textContent=n===2?'Разворачиваем карту…':'Открываем таверну…';
   images(tag).then(()=>{if(epoch===changing)routeScene(n)},()=>{if(epoch===changing)showError(()=>routeScene(n))});
   return false
 }

 let routeScene;
 function resolveEnd(html){
   if(!cache.has(5))return html;
   for(const k of group.ending)html=html.replaceAll('@@'+k+'@@',()=>cache.get(5).pics[k].src);
   return html
 }
 function cancel(slot){
   slot.closed=true;slot.controller.abort();
   for(const url of slot.links||[])URL.revokeObjectURL(url);
   slot.worker?.terminate();slot.worker=null;
   slot.image?.close();slot.image=null;slot.cancel?.();
 }
 function release(index){
   const tag=tags[index],slot=cache.get(index);if(!slot)return;
   cancel(slot);cache.delete(index);
   if(slot.local&&slot.cost!==undefined)return;
   loaded.delete(tag);
   for(const key of group[tag]){decoded.delete(key);nodes[key]?.removeAttribute('src')}
 }
 const managers=[];
 const fallbacks=async(i,slot)=>{
    if(slot.closed)return;
    slot.local=true;
    if(slot.pics){
      await Promise.all(Object.entries(slot.pics).map(async([k,raw])=>{
        if(nodes[k]?.naturalWidth)return;
        const url=URL.createObjectURL(raw);
        try{nodes[k].src=url;await nodes[k].decode()}finally{URL.revokeObjectURL(url)}
      }));
    }else await images(tags[i]);
    if(slot.closed)return;
    if(i===0){await seaRoom.ready;return}
    if(i===1)passEngine.warm(nodes.peakBase);
    if(i===2){await images('gears');coveTrain.init();coveEngine.warm(nodes.coveBase)}
    if(i===3)capeEngine.prepare();
    if(i===4)whaleEngine.prepare()
 };
 const idleArgs=i=>[[0],[0,Array(6).fill(100),1],[0,Array(7).fill(100),1,9,0,[0,0,1,0],false,0],[0,Array(10).fill(100),0],[0,Array(9).fill(100),2,0,0]][i];
 const offload=i=>!!cache.get(i)?.worker&&!!cache.get(i)?.image;
 async function launch(i,slot){
   const tag=tags[i];let url;
   const payload={...shaders,...slot.pics};
   let w;
   try{
    if(typeof Worker==='undefined'||!('OffscreenCanvas' in window)||typeof createImageBitmap==='undefined')throw Error('use inline');
    const script=url=URL.createObjectURL(new Blob([window.reviewHost.worker(tag)],{type:'text/javascript'}));
    if(slot.closed)return;
    w=slot.worker=new Worker(script);
    const ready=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('renderer timeout')),18000);
      const finish=()=>{clearTimeout(timer);resolve()};
      slot.cancel=finish;
      const fault=err=>{
        if(slot.closed)return;
        clearTimeout(timer);
        if(!slot.image){reject(err);return}
        w.terminate();slot.worker=null;slot.busy=false;slot.problem=err.message;console.warn('Rendering',tag,err.message);
        fallbacks(i,slot).then(redraw).catch(e=>{if(!slot.closed){console.warn('Recovery',e.message);if(view===4&&port===i){exitBay();$('hint').textContent='Выбери остров ещё раз'}release(i)}});
      };
      w.onerror=e=>{e.preventDefault();fault(Error(e.message||'worker startup'))};
      w.onmessage=({data})=>{
        if(slot.closed){data.bitmap?.close();return}
        if(data.fault)return fault(Error(data.fault));
        if(data.state&&!data.state.ready){data.bitmap?.close();return fault(Error('graphics unavailable'))}
        slot.busy=false;slot.image?.close();slot.image=data.bitmap;slot.phase=data.phase;slot.frames++;
        if(data.state){slot.state=data.state;finish()}
        if(quiet&&view===4&&port===i)redraw()
      }
    });
    ready.catch(()=>{});
    if(slot.closed)return;
    w.postMessage({init:true,background:i===3&&view===4&&port===2&&!travel,index:i,inputs:payload,moving:true,lite:innerWidth<690||matchMedia('(pointer:coarse)').matches,width:innerWidth,args:idleArgs(i)});
    await ready;
   }catch(e){
     w?.terminate();slot.worker=null;slot.cancel?.();if(slot.closed)return;
     slot.problem=e.message;console.warn('Inline scene '+tag,e.message);
     await fallbacks(i,slot)
   }finally{if(url)URL.revokeObjectURL(url);}
 }
 function prepare(i){
   if(cache.has(i)){const v=cache.get(i);cache.delete(i);cache.set(i,v);return v.ready}
   const slot={controller:new AbortController(),frames:0,busy:false,closed:false,phase:0},at=performance.now();
   cache.set(i,slot);
   const task=async()=>{
     const timer=setTimeout(()=>slot.controller.abort(),120000);
     try{
       const raw=await plates(tags[i],slot);if(slot.closed)return;
       if(i===5){
         slot.links=[];slot.pics={};
         await Promise.all(Object.entries(raw).map(async([key,blob])=>{
           const url=URL.createObjectURL(blob);slot.links.push(url);
           const img=new Image();img.src=url;await img.decode();slot.pics[key]=img
         }));

       }else slot.pics=raw;
     }finally{clearTimeout(timer)}
     if(slot.closed)return;
     if(i!==5){await launch(i,slot);}
     slot.cost=Math.round(performance.now()-at);log(tags[i],slot.cost)
   };
   slot.ready=task().catch(e=>{if(cache.get(i)===slot)release(i);throw e});return slot.ready
 }
 function clearHint(){pins.forEach(p=>p.classList.remove('waiting'))}
 function sail(leg,instant){

   const i=leg.to;if(i===3)cache.get(i)?.worker?.postMessage({urgent:true});
   const pause=setTimeout(()=>{
     if(travel!==leg||leg.loaded)return;
     pins[i].classList.add('waiting');$('hint').textContent='Готовим рисунок · '+names[i]+'…'
   },1250);
   prepare(i).then(()=>{
     clearTimeout(pause);clearHint();
     if(travel!==leg)return;
     leg.loaded=true;
     if(quiet||instant)arrive();
     redraw()
   },err=>{
     clearTimeout(pause);clearHint();if(travel!==leg)return;
     console.warn('Island',i,err.message);travel=null;mixer.syncScore();refresh();redraw();
     $('hint').textContent='Рисунок не загрузился. Выбери остров ещё раз';
   });
 }
 function connect(handle){
   routeScene=handle;
   managers.push(seaRoom,passEngine,coveEngine,capeEngine,whaleEngine);
   for(let i=0;i<5;i++){
     const engine=managers[i],draw=engine.draw,check=engine.check;
     engine.draw=(...args)=>{
        if(!offload(i))return draw(...args);
        const slot=cache.get(i);
        const frame=i===0?[args[0],args[1],args[2]?.canvas.width,args[2]?.canvas.height]:i===1||i===2?args.slice(1):args;
        const key=quiet?JSON.stringify(frame):null;
        // Leave time for the camera, curtains and text on a phone. Keep water moving underneath.
        const glide=i===0&&!quiet&&(voyage||backing)&&art?.vertical&&matchMedia("(pointer:coarse)").matches;
        const now=performance.now();
        const skip=glide&&now-slot.seaAt<(voyage?.elapsed>1500?125:185);
        if(!skip&&!slot.busy&&(!quiet||key!==slot.key)){
           slot.busy=true;slot.key=key;
           if(i===0)slot.seaAt=now;
           let clip;
           // Keep the full shoreline in memory. Refresh only what the portrait camera sees, plus filter margins.
           if(i===0&&!quiet&&art?.vertical&&!wide&&art.z>0){
              const left=Math.max(0,Math.floor(-art.ox/art.z)-40),right=Math.min(1672,Math.ceil((art.W-art.ox)/art.z)+40);
              if(right>left&&right-left<1500)clip=[left,right-left]
           }
           slot.worker.postMessage({args:frame,clip})
        }
        return slot.image
     };
     if(check)engine.check=()=>offload(i)?cache.get(i).state:check()
   }
   const cue=seaRoom.cue,desc=Object.getOwnPropertyDescriptor(seaRoom,'phase');
   seaRoom.cue=(...a)=>{
     if(!offload(0))return cue(...a);
     const slot=cache.get(0);slot.key=null;slot.worker.postMessage({control:'cue',value:a})
   };
   Object.defineProperty(seaRoom,'phase',{get(){return offload(0)?cache.get(0).phase:desc.get()},set(value){
     if(!offload(0)){desc.set(value);return}
     const slot=cache.get(0);slot.phase=value;slot.key=null;slot.worker.postMessage({control:'phase',value})
   }});
 }
 return {get started(){return started},cardImage:()=>images("inside"),first,scene,run,connect,resolveEnd,offload,clearHint,sail,media:id=>mediaUrls.get(id),status,get activity(){return activity.slice()}};
})();
