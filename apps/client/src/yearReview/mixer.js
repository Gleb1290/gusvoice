// Decode silently before entry. Only the user's gesture starts the real mixer.
let decoder;
const cues={
 scope:'scope',dock:'dock',wake:'wake',month:'step',ignite:'lightup',dawn:'wind star@0.32',
 trace:'glass',drop:'waterdrop',row:'oar',burst:'spark',feather:'flap~0.92',glow:'lightup~0.81',book:'logbook',
 open:'wind reveal@0.28',sail:'sail',enter:'door',turn:'wood',page:'paper',unroll:'paper lights@0.34',
 0:'compass',1:'splash',2:'shoal',3:'kraken',4:'gull',5:'shoal~1.25',
 beacon0:'star',beacon1:'lights',beacon2:'lens',beacon3:'horn',beacon4:'flame',
 pass0:'wind star@0.4',pass1:'lights~0.87',pass2:'river',pass3:'wood lights@0.25',toll:'bell@0.11',
 dial0:'windup',dial1:'lights',dial2:'horn~1.18',dial3:'seal',dial4:'bird',dial5:'gears',dial6:'flame',dial7:'jingle',dial8:'horn~0.82',
 cape0:'drum drum@0.19~0.82',cape1:'splash',cape2:'canvas',cape3:'lightup',cape4:'lights',cape5:'flap',cape6:'foot drum@1.16',cape7:'coins',cape8:'step step@0.13~1.15 lights@0.28',cape9:'coins~1.22',
 luck0:'whale',luck1:'chest coins@0.61',luck2:'splash',luck3:'star',luck4:'canvas',luck5:'horn',luck6:'whale~0.83',luck7:'snow',
 plug:'plug@0.25 plug@1.5 ring@1.88',bell:'ring',wave:'flap parrot@0.25',hand:'flap~0.87',sky:'sky@0.68 spark@1.56 spark@2.53~1.2',heart:'glass@0.16 heart@0.74 waterdrop@2.4',lines:'plug plug@1.29 ring@1.63',port:'splash gull@0.63',card:'sealcard paper@0.16',fog:'wind~1.24'
};
const beds={outer:['coast',.15],table:['hearth',.18],sea:['coast',.12],i0:['coast',.19],i1:['summit',.14],i2:['clock',.085],i3:['coast',.14],i4:['coast',.18],h0:['radio',.042],h1:['pier',.15],h2:['hearth',.135]};
let nowPlaying=false,duckForBook=false,roomName='',knob=46,fader=null,ambient=null,fx=null,loading,epoch=0,scenePaused=false;
const buffers=new Map(),layers=new Set(),recent=new Map();
const logSound={hits:0,fails:0,late:0,bed:'',keys:new Set()};
function masterBus(){
 if(!fader){
   fader=audio.createGain();fx=audio.createGain();
   const limiter=audio.createDynamicsCompressor();limiter.threshold.value=-16;limiter.ratio.value=8;limiter.knee.value=9;limiter.attack.value=.004;limiter.release.value=.25;
   fx.connect(fader);fader.connect(limiter).connect(audio.destination);volumes()
 }
 return fader
}
function volumes(){
 if(!fader)return;
 fader.gain.setTargetAtTime(sound?(knob/74)*(nowPlaying?.34:1):0,audio.currentTime,.034);
 if(ambient)ambient.volume.gain.setTargetAtTime((duckForBook?.28:1)*(nowPlaying?.18:1)*ambient.level,audio.currentTime,.12)
}
function library(){
 if(!loading)loading=window.reviewHost.files('effects',window.reviewHost.assets.soundNames).catch(error=>{loading=null;throw error});
 return loading
}
function sample(name){
 if(!buffers.has(name)){
  const c=audio||(decoder??=new OfflineAudioContext(1,1,44100));
  const task=library().then(bank=>{
    if(!bank[name])throw Error('missing sound');
    return bank[name].arrayBuffer().then(data=>c.decodeAudioData(data))
  });
  buffers.set(name,task);
  task.catch(()=>{buffers.delete(name);logSound.fails++})
 }
 return buffers.get(name)
}
function clearVoice(node,fade=.045){
 if(!node)return;
 const t=audio.currentTime;
 node.volume.gain.cancelScheduledValues(t);node.volume.gain.setTargetAtTime(0,t,fade/4);
 try{node.src.stop(t+fade)}catch{}
 layers.delete(node)
}
function fadeCues(){epoch++;recent.clear();for(const node of layers)clearVoice(node)}
function dropBed(){clearVoice(ambient,.26);ambient=null;logSound.bed=''}
function silenceRoom(){fadeCues();dropBed();volumes()}
function isPlaying(){return sound&&audio&&!document.hidden&&audio.state!=='closed'}
function room(name){
 if(name!==roomName){silenceRoom();roomName=name}
 if(!isPlaying()||scenePaused||ambient||!beds[name])return;
 masterBus();const [id,level]=beds[name],token=epoch;
 sample(id).then(buffer=>{
  if(token!==epoch||ambient||!isPlaying()||scenePaused||name!==roomName)return;
  const src=audio.createBufferSource(),volume=audio.createGain();src.buffer=buffer;src.loop=true;
  volume.gain.value=0;src.connect(volume).connect(masterBus());src.onended=()=>{src.disconnect();volume.disconnect()};
  ambient={src,volume,level};logSound.bed=name;src.start(0,Math.random()*buffer.duration*.6);volumes()
 }).catch(()=>{})
}
function pauseScene(value){
 scenePaused=value;
 if(value)silenceRoom();else room(roomName)
}
function tideFx(key){
 if(!isPlaying()||!Object.hasOwn(cues,key))return;
 if(scenePaused&&['lines','port','wave','sky','heart','hand','plug','bell','glow','row','burst','drop','trace','feather'].includes(key))return;
 const t=audio.currentTime,token=epoch;
 if(t-(recent.get(key)??-1)<(key==='turn'?.22:key==='month'?.12:.26))return;
 recent.set(key,t);masterBus();
 for(const part of cues[key].split(' ')){
   const [q,pitch]=part.split('~'),[id,delay]=q.split('@');
   sample(id).then(buffer=>{
     if(epoch!==token||!isPlaying())return;
     if(audio.currentTime-t>.55){logSound.late++;return}
     while(layers.size>=4)clearVoice(layers.values().next().value);
     const src=audio.createBufferSource(),volume=audio.createGain();
     src.buffer=buffer;src.playbackRate.value=(Number(pitch)||1)*(.975+Math.random()*.05);
     volume.gain.value=({parrot:.31,glass:.39,oar:.26,lightup:.38,step:.36,dock:.51,spark:.32,reveal:.42,sealcard:.53,jingle:.48,wake:.38,logbook:.45,waterdrop:.43,door:.28,ring:.33,sky:.46,star:.46,wind:.56,river:.54,lights:.44,wood:.43,flap:.47,gears:.43,flame:.5,paper:.47,canvas:.48,coins:.51,bird:.48}[id]||.69);
     src.connect(volume).connect(fx);const node={src,volume};layers.add(node);
     src.onended=()=>{layers.delete(node);src.disconnect();volume.disconnect()};
     src.start(Math.max(audio.currentTime,t+(Number(delay)||0)));logSound.hits++;logSound.keys.add(key)
   }).catch(()=>{})
 }
}
window.tourFx=key=>{
 if(['plug','wave','hand','heart','sky','bell'].includes(key))taps.set(key,beatTime);
 if(key==='silence'){duckForBook=false;room('');silenceRoom();return}
 if(key==='read'||key==='closeBook'){duckForBook=key==='read';if(duckForBook)fadeCues();volumes();tideFx('book');return}
 if(key==='pause'||key==='continue'){pauseScene(key==='pause');return}
 if(/^h[012]$/.test(key)){beatScene=+key[1];beatTime=0;taps.clear();room(key);if(key==='h0'&&!scenePaused)tideFx('enter');return}
 tideFx(key)
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)silenceRoom();else room(roomName)});
window.addEventListener('pagehide',silenceRoom);
window.addEventListener('pageshow',()=>room(roomName));
// Advance on the animation clock. Stopping motion, reading the log or hiding
// the tab freezes both the illustration and its sounds, without a timer backlog.
let beatScene=-1,beatTime=0;
const taps=new Map();
window.bayTick=(index,t)=>{
 if(index!==beatScene||t<beatTime){beatScene=index;beatTime=0;taps.clear()}
 const from=beatTime;beatTime=t;
 if(scenePaused||duckForBook||document.hidden||t<=from)return;
 const elapsed=name=>t-(taps.get(name)??-100);
 const cross=(offset,period=Infinity)=>{
   if(period===Infinity)return from<offset&&t>=offset;
   return Math.floor((from-offset)/period)!==Math.floor((t-offset)/period)
 };
 if(index===0){
   const plug=taps.get('plug')||0;
   if(cross(.25+plug,11.2)&&elapsed('plug')>2.2)tideFx('lines');
   if(cross(2.64))tideFx('glow');
 }else if(index===1){
   if(elapsed('sky')>=4&&[.17,1.05,2.02,5.47].some(u=>cross(u,10.7)))tideFx('burst');
   if(elapsed('wave')>3.6&&cross(.49,7.91))tideFx('feather');
   if(cross(.89,3.08))tideFx('row');
 }else if(index===2){
   if(elapsed('hand')>4.2&&cross(.37,9.5))tideFx('feather');
   if(!taps.has('heart')&&cross(1.58))tideFx('trace');
   if(!taps.has('heart')&&cross(3.82))tideFx('drop')
 }
};

scenePaused=quiet;

































































































































































// The page owns both players. The three illustrations in the final frame only control them.
// The journey has one continuous musical clock. Effects may be muted,
// suspended or replaced at every landing without touching this clock.
const voyageScore=(()=>{
 let buffer,context,player,gain,wanted=false,level=0;
 async function prepare(url){
   if(buffer)return;
   const data=await (await fetch(url)).arrayBuffer();
   buffer=await new OfflineAudioContext(2,1,32000).decodeAudioData(data)
 }
 function wake(){
   if(wanted&&context&&context.state!=='running')context.resume().catch(()=>{})
 }
 function set(volume,approach=false){
   if(approach&&!context)return;
   const on=!!buffer&&volume>0&&!document.hidden;
   const target=on&&!approach?volume*.68:0;
   if(on===wanted&&target===level)return;
   wanted=on;level=target;
   if(!on){
     if(!context)return;
     // Immediate stop at cinema and song handoff, even during a pending resume.
     gain.gain.cancelScheduledValues(context.currentTime);
     gain.gain.setValueAtTime(0,context.currentTime);
     context.suspend().catch(()=>{});
     return
   }
   if(!context){
     try{
       context=new AudioContext();
       gain=context.createGain();gain.gain.value=0;
       player=context.createBufferSource();player.buffer=buffer;player.loop=true;
       player.connect(gain).connect(context.destination);player.start();
       context.onstatechange=()=>mixer.refresh();
     }catch(e){wanted=false;console.warn('Music unavailable',e.message);return}
   }
   gain.gain.setTargetAtTime(target,context.currentTime,approach?.135:.086);
   wake()
 }
 for(const evt of ['pointerup','click','keydown'])addEventListener(evt,wake,{capture:true,passive:true});
 return {prepare,set,get playing(){return wanted&&level>0&&context?.state==='running'},
   get duration(){return buffer?.duration||0},get time(){return context?.currentTime||0}}
})();

const speakerUI=new Set();
const mixer=(()=>{
 const volumeSlot='gusvoice.recap.mix.v1';
 let prefs={};
 try{prefs=JSON.parse(localStorage.getItem(volumeSlot))||{}}catch{}
 const level=(v,fallback)=>Number.isInteger(v)&&v>0&&v<=100?v:fallback;
 let music=level(prefs.music,35), musicMuted=prefs.musicMuted===true, fxMuted=prefs.fxMuted===true;
 knob=level(prefs.effects,46);
 const save=()=>{try{localStorage.setItem(volumeSlot,JSON.stringify({music,musicMuted,effects:knob,fxMuted}))}catch{}};
 const track=new Audio();
 track.preload='none';
 let request=0,active=false,interrupted=false,failed=false,blocked=false;
 const refresh=()=>speakerUI.forEach(fn=>fn());
 function sync(){
    nowPlaying=active&&!track.paused&&!track.ended&&!track.muted&&!failed&&!blocked;
    volumes();refresh()
 }
 function syncScore(){
    if(!sails.started)return;
    const atSea=view===2||(view===4&&port<5);
    const open=atSea&&!musicMuted&&!active&&!homeFilm.open&&!cinema.open&&!document.hidden;
    voyageScore.set(open?music/100:0,travel?.to===5);
    refresh()
 }
 function levels(){
    track.volume=music/100;
    track.muted=musicMuted;
    syncScore();sync()
 }
 function enableFx(){
   if(fxMuted)return;
   try{
     audio??=new AudioContext();sound=true;
     if(!document.hidden&&audio.state!=='running')audio.resume().catch(()=>{});
     masterBus();room(roomName);volumes()
   }catch{sound=false}
   toggles();refresh()
 }
 function setEffects(on){
   fxMuted=!on;
   if(on)enableFx();
   else {sound=false;silenceRoom();audio?.suspend().catch(()=>{});toggles();refresh()}
   save()
 }
 async function start(){
   if(!active)return;
   if(document.hidden){interrupted=true;return}
   const token=++request;
   blocked=false;
   if(failed||!track.getAttribute('src')){failed=false;track.src=sails.media('song')}
   try{await track.play()}catch(err){
     if(token!==request||!active||err.name==='AbortError')return;
     blocked=err.name==='NotAllowedError';failed=!blocked;
   }
   if(token===request)sync()
 }
 function enter(){
   if(active||!window.reviewHost.media)return;
   active=true;interrupted=blocked=failed=false;levels();start()
 }
 function leave(){
   ++request;active=interrupted=failed=blocked=false;
   track.pause();track.removeAttribute('src');track.load();sync()
 }
 function toggle(){
    if(track.paused||failed||blocked){
       if(musicMuted){musicMuted=false;levels();save()}
       start()
    }else{++request;interrupted=false;track.pause();sync()}
 }
 for(const evt of ['playing','pause','ended'])track.addEventListener(evt,sync);
 track.addEventListener('error',()=>{if(active&&track.error){failed=true;sync()}});
 function suspend(){
   voyageScore.set(0);
   if(active&&!track.paused){interrupted=true;request++;track.pause();sync()}
   if(cinema.open)film.pause()
 }
 function resume(){
    syncScore();
    if(active&&interrupted&&!document.hidden){interrupted=false;start()}
 }
 document.addEventListener('visibilitychange',()=>document.hidden?suspend():resume());
 window.addEventListener('pagehide',suspend);
 window.addEventListener('pageshow',resume);
 const glyph=(d)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.85" aria-hidden="true"><path d="'+d+'"/></svg>';
 const speaker=(muted)=>glyph('M3 9h4l5-4v14l-5-4H3Z '+(muted?'M16 10l5 5m0-5-5 5':'M16 8q4 4 0 8M19 5q7 7 0 14'));
 const style=".gvMix[hidden]{display:none!important}\n.gvMix{position:fixed;z-index:102;top:calc(clamp(54px,7vw,80px) + env(safe-area-inset-top));right:max(12px,3vw,env(safe-area-inset-right));width:min(288px,calc(100vw - 24px));padding:14px 18px 12px 12px;color:#ffefcf;box-sizing:border-box;background:linear-gradient(135deg,#102b41fa,#07192bf7);border:1px solid #ffc96c70;border-radius:20px;box-shadow:0 12px 36px #00112ac4;font:700 14px Manrope,Arial,sans-serif;backdrop-filter:blur(16px);text-align:left}\n.gvMix>div{display:grid;grid-template-columns:44px auto 46px;grid-template-rows:24px 32px;align-items:center;gap:0 5px}\n.gvMix>div+div{border-top:1px solid #fff3; margin-top:8px;padding-top:12px}\n.gvMix output{text-align:right;font-size:13px;font-variant-numeric:tabular-nums;color:#ffda8b}\n.gvMix .gvMute{background:#ffcb7614;color:#ffdc97;grid-row:span 2;display:grid;place-items:center;min-height:42px;width:42px;border-radius:50%;border:0;cursor:pointer;padding:0}\n.gvMix svg,#soundFinal svg,#sound svg,#song svg{height:20px;width:20px;fill:none;stroke:currentColor;flex:none}\n.gvMix input{grid-column:2/4;width:100%;margin:0;height:32px;cursor:pointer;accent-color:#ffc86b;touch-action:none;appearance:none;background:transparent}\n.gvMix input::-webkit-slider-runnable-track{height:5px;border-radius:4px;background:linear-gradient(to right,#ffca72 var(--level),#fff3 var(--level))}\n.gvMix input::-webkit-slider-thumb{appearance:none;width:18px;height:18px;margin-top:-6px;background:#ffe2a8;border-radius:50%;box-shadow:0 1px 5px #071323}\n.gvMix input:focus-visible,.gvMix button:focus-visible{outline:2px solid #ffdc97;outline-offset:2px}\n#mast #song{margin-left:auto;display:inline-flex;align-items:center;gap:8px;background:#101d31c7;border-color:#ffc769a3;color:#ffdc97}\n#mast #song::after{content:none}\n#mast #song span{display:none}\n#mast #song[aria-pressed=true]{color:#1b1922;background:#ffd386}\n#mast #song[aria-pressed=true] svg{stroke-width:3.2px}\n#mast #song.needPlay{box-shadow:0 0 0 3px #ffd27b52}\n#mast #motion{margin-left:0}\n#mast #soundFinal{color:#ffdc97;background:#102338df}\n@media(min-width:850px){#mast #song{width:auto;aspect-ratio:auto;padding:0 16px;min-width:145px;border-radius:32px;font-size:14px;height:clamp(44px,3.55vw,64px)}#mast #song span{display:inline}}\n@media(max-width:849px){#mast #journal span{display:none}#mast #journal{width:44px;padding:0}}\n@media(max-width:430px){#mast{gap:4px;padding-inline:9px}#mast .icon,#mast #journal{width:40px;height:40px;min-width:0;padding:0}#mast .brand{font-size:14px;padding:0}}\n@media(max-width:359px){#mast .brand{font-size:0;gap:0;width:40px;justify-content:center}#mast .brand svg{width:24px;height:24px}}\n";
 function mount(doc,button){
    const child=doc!==document;
    const css=doc.createElement('style');css.textContent=style;doc.head.append(css);
    const panel=doc.createElement('section');
    panel.className='gvMix';panel.id='mix';panel.hidden=true;
    panel.setAttribute('aria-label','Громкость');
    const song=child&&window.reviewHost.media?doc.getElementById('song'):null;
    const fields=[];
    for(const [id,title] of [['music','Музыка'],['effects','Эффекты']]){
       const musicRow=id==='music';
       const row=doc.createElement('div');
       row.innerHTML='<button type="button" class="gvMute"></button><label for="'+id+'Level">'+title+'</label><output></output><input id="'+id+'Level" type="range" min="0" max="100" step="1" aria-label="Громкость '+(musicRow?'музыки':'эффектов')+'">';
       const mute=row.querySelector('button'),input=row.querySelector('input'),value=row.querySelector('output');
       value.setAttribute('for',input.id);
       mute.onclick=()=>{
         if(musicRow){musicMuted=!musicMuted;levels();if(!musicMuted&&blocked)start();save()}
         else setEffects(!sound)
       };
       input.oninput=()=>{
          const v=Number(input.value);
          if(musicRow){
             musicMuted=!v;if(v)music=v;levels();if(v&&blocked)start()
          }else{
             if(v)knob=v;
             if(!!v!==sound)setEffects(!!v);else{volumes();refresh()}
          }
          save()
       };
       fields.push(()=>{
          const off=musicRow?musicMuted:!sound;
          const v=off?0:musicRow?music:knob;
          input.value=v;input.style.setProperty('--level',v+'%');value.textContent=v+'%';
          input.setAttribute('aria-valuetext',v+'%');
          mute.title=(off?'Включить ':'Выключить ')+(musicRow?'музыку':'эффекты');
          mute.setAttribute('aria-label',mute.title);mute.innerHTML=speaker(off);
       });
       panel.append(row);
    }
    doc.body.append(panel);
    button.setAttribute('aria-controls',panel.id);
    button.setAttribute('aria-expanded','false');
    function hide(){panel.hidden=true;button.setAttribute('aria-expanded','false')}
    function paint(){
       const off=!sound&&!(child?nowPlaying:voyageScore.playing);
       button.innerHTML=speaker(off);
       button.title='Громкость музыки и эффектов';
       button.setAttribute('aria-label',button.title);
       button.removeAttribute('aria-pressed');
       fields.forEach(update=>update());
       if(song){
          const playing=!track.paused&&!blocked&&!failed&&!track.ended;
          const action=failed?'Повторить загрузку':playing?'Пауза':track.ended?'Слушать снова':'Включить песню';
          song.hidden=false;song.title=action+' · На минутку';
          song.setAttribute('aria-label',song.title);song.setAttribute('aria-pressed',String(playing));
          song.classList.toggle('needPlay',blocked||failed);
          song.innerHTML=glyph(playing?'M8 5v14M16 5v14':'M6 4l13 8-13 8Z')+'<span>'+(failed?'Повторить':blocked?'Включить песню':'На минутку')+'</span>';
       }
    }
    if(song) song.onclick=toggle;
    button.onclick=()=>{
       if(!panel.hidden){hide();return}
       if(!sound&&!fxMuted)enableFx();
       paint();panel.hidden=false;button.setAttribute('aria-expanded','true');
       if(button.matches(':focus-visible'))panel.querySelector('input').focus({preventScroll:true})
    };
    doc.addEventListener('pointerdown',e=>{if(!panel.contains(e.target)&&!button.contains(e.target))hide()},{passive:true});
    doc.addEventListener('keydown',e=>{
       if(panel.hidden)return;
       if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();hide();button.focus({preventScroll:true})}
       else if(panel.contains(e.target))e.stopPropagation()
    },true);
    doc.addEventListener('focusin',e=>{if(!panel.contains(e.target)&&e.target!==button)hide()});
    doc.addEventListener('visibilitychange',hide);
    speakerUI.add(paint);paint();
    const detach=()=>{speakerUI.delete(paint);hide()};
    if(child)doc.defaultView.addEventListener('pagehide',detach,{once:true});
    return detach
 }
 return {track,mount,enableFx,enter,leave,refresh,syncScore}
})();
mixer.mount(document,$('sound'));
let releaseBay;
window.mountSpeaker=doc=>{
 const el=doc.createElement('button');el.className='icon';el.id='soundFinal';el.type='button';
 doc.getElementById('motion').before(el);
 releaseBay=mixer.mount(doc,el)
};
function closeSong(){releaseBay?.();releaseBay=null;mixer.leave()}
const cinema=document.createElement('dialog');
cinema.id='cinema';cinema.setAttribute('aria-label','Мультфильм «На слух»');
cinema.innerHTML='<video playsinline controls preload="none" aria-label="На слух"></video><button type="button" class="mapNow">К карте '+icon('right')+'</button><button type="button" hidden class="playNow gold">Смотреть мультик</button><p hidden role="status">Не удалось открыть мультфильм. Можно сразу перейти к карте.</p>';
document.body.appendChild(cinema);
const film=cinema.querySelector('video'),manual=cinema.querySelector('.playNow'),failure=cinema.querySelector('p');
let introStart;
function cancelIntroStart(){
   if(!introStart)return;
   cancelAnimationFrame(introStart.frame);clearTimeout(introStart.timer);introStart=null
}
function startIntro(){
   cancelIntroStart();
   if(!cinema.open||document.hidden||film.error||!film.paused)return;
   film.play().catch(()=>{if(cinema.open&&failure.hidden&&film.paused)manual.hidden=false})
}
film.addEventListener('play',cancelIntroStart);
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelIntroStart()});
function openChart(){
   cancelIntroStart();
   if(cinema.open)cinema.close();
   // Release the decoder on both skip paths. The verified Blob is reusable.
   if(film.hasAttribute('src')){film.pause();film.removeAttribute('src');film.load()}
   mixer.enableFx();scene(2);
}
function playIntro(){
   if(cinema.open)return;
   stopSceneFrames();
   voyageScore.set(0);silenceRoom();roomName='';mixer.enableFx();manual.hidden=failure.hidden=true;
   const url=sails.media('film');
   if(film.getAttribute('src')!==url||film.error)film.src=url;
   film.volume=.65;
   cinema.showModal();film.focus();
   // Cold Windows Chromium can block compositing for several frames while promoting
   // the video and its controls. Present the paused first frame before the
   // audio clock runs. Mobile browsers need play() inside the user gesture.
   const webview=window.reviewHost.webview2;
   if(!webview&&!/Windows NT.*Chrome\//.test(navigator.userAgent))return startIntro();
   let paints=webview?5:8;
   const next=()=>{
      if(--paints===0)return startIntro();
      introStart.frame=requestAnimationFrame(next)
   };
   introStart={frame:requestAnimationFrame(next),timer:setTimeout(startIntro,350)}
}
manual.onclick=()=>film.play().catch(()=>{failure.hidden=false;manual.hidden=true});
film.onplaying=()=>{manual.hidden=true};
film.onerror=()=>{if(cinema.open){failure.hidden=false;manual.hidden=true}};
film.onended=openChart;
cinema.oncancel=e=>{e.preventDefault();openChart()};
