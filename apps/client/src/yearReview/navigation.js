cinema.querySelector('.mapNow').onclick=openChart;



















































// Independent review edition. No server, personal storage or production changes.
const voyageBook=(()=>{
 const pin=pins[5],caption=pin.querySelector('span'), row=$('selectors'), tabs=[...row.children].reverse();
 const finalName=data[5][0],steps=['Все вместе','Как всё начиналось','Мой год'];
 const starts=['Первый заход','Первый день','Первый час','Первая охота','Первая игра'];
 const shown=()=>[0,1,2,3,4].filter(i=>visited.has(i)).length;
 const enough=()=>shown()===5;
 let clear=journal.lifted,dispersal=null,trailLight=-4,code=0,level=journal.taps,spread=[0,.177,.333][journal.taps];

 const map=$('paper'), veil=document.createElement('canvas');
 veil.setAttribute('aria-hidden','true');veil.id='seaHaze';veil.width=360;veil.height=252;
 veil.style.cssText='position:absolute;pointer-events:none;left:59.8086%;top:40.4255%;width:40.1914%;height:57.4468%;';
 map.insertBefore(veil,$('pins')); if(clear)veil.hidden=true;
 const msg=$('hint');
 const ctrl=$('forward');
 const cue=document.createElement('div'),spark=document.createElement('i');
 cue.id='islandTip';spark.id='islandGlimmer';
 for(let node of [cue,spark]){node.hidden=true;node.setAttribute('aria-hidden','true');document.body.append(node)}
 const suggestions=[
   [['lens','Коснись огня маяка'],['pines','Зажги гирлянды'],['wish','Коснись звезды'],['fireplace','Подуй на дым']],
   [['toll','Качни колокол'],['stream','Разбуди водопад'],['spanLight','Зажги огни моста'],['crest','Коснись вершины']],
   [['chirp','Позови попугая'],['windDial','Заведи часы'],['cogs','Поверни шестерни'],['brassKey','Поверни ключ']],
   [['find0','Постучи по бочке'],['find6','Иди по следам гуся'],['find3','Зажги фонарь'],['find5','Коснись пера']],
   [['lucky0','Разбуди кита'],['lucky1','Загляни в сундук'],['lucky3','Коснись звезды'],['lucky6','Коснись спины кита']]
 ];
 const discovered=new Set();let timer=0,raf=0;
 function dismissTip(){
   clearTimeout(timer);cancelAnimationFrame(raf);cue.hidden=spark.hidden=true
 }
 function suggest(){
   dismissTip();if(discovered.has(port)||wide||view!==4||backing||voyage)return;
   const safe=$('stats').getBoundingClientRect();
   for(const [id,line] of suggestions[port]||[]){
     const spot=$(id);if(!spot)continue;
     const r=spot.getBoundingClientRect();
     const x=r.left+r.width*.5,y=r.top+r.height*.5;
     if(!r.width||x<15||x>innerWidth-15||y<56||y>innerHeight-32||!spot.contains(document.elementFromPoint(x,y)))continue;
     cue.textContent=line;cue.hidden=false;
     const w=cue.offsetWidth,h=cue.offsetHeight;
     const left=Math.max(9,Math.min(innerWidth-w-9,x-w/2));
     const gap=Math.min(56,Math.max(24,r.height*.42));
     let top=[y+gap,y-gap-h].find(v=>v>54&&v+h<innerHeight-9&&(v+h<safe.top-5||left>safe.right+4||v>safe.bottom+5));
     if(top===undefined){cue.hidden=true;continue}
     cue.style.left=Math.round(left)+'px';cue.style.top=Math.round(top)+'px';
     spark.style.left=x+'px';spark.style.top=y+'px';spark.hidden=false;
     discovered.add(port);timer=setTimeout(dismissTip,5250);return;
   }
 }
 const doneHint=e=>{if(view===4&&e.target.closest?.('.relic,#lens,#whole,#selectors,#onward,#leave')){discovered.add(port);dismissTip()}};
 for(let kind of ['pointerdown','click'])document.addEventListener(kind,doneHint,true);
 addEventListener('resize',()=>{dismissTip();if(view===4&&!wide&&!backing&&!voyage)raf=requestAnimationFrame(suggest)});
 const instruction=()=>{
   if(clear)return visited.has(5)?'Можно вернуться на любой остров':'Впереди Бухта чудаков. Это финал истории';
   if(level===3)return 'Туман рассеивается…';
   if(quiet)return 'Коснись тумана, чтобы открыть бухту';
   return ['Коснись тумана трижды, чтобы открыть бухту','Ещё два касания, и покажется бухта','Ещё одно касание до бухты'][level]
 };
 const textFor=()=>{const left=5-shown();return left?'Открой ещё '+left+(left===1?' остров':left===5?' островов':' острова')+', чтобы развеять туман':instruction()};
 const remember=()=>{
   if(view!==4||port<0||port>4||backing)return;
   dismissTip();raf=requestAnimationFrame(suggest);
   if(!visited.has(port)){visited.add(port);journal.save();refresh()}
 };
 const mapHint=()=>{
   if(view!==2||travel)return;
   if(enough())msg.textContent=instruction();
   else if(!visited.size)msg.textContent=mobile?'Двигай карту. Рисунки тоже оживают':'Выбери остров. Рисунки на карте тоже оживают';
 };
 const fresh=()=>{
   const all=enough(), waiting=!clear;
   mapHint();
   $('progress').textContent=all?(visited.has(5)?'Все острова открыты':'Пять из пяти'):'Открыто '+shown()+' из 5';
   if(!visited.has(5))$('dots').lastElementChild?.remove();
   pin.classList.toggle('fogbank',waiting);
   pin.classList.toggle('liftFog',all&&waiting);
   caption.textContent=!waiting?finalName:!all?'За туманом':level===3?'Бухта чудаков':quiet?'Развей туман':'Развей туман · '+level+'/3';
   pin.title=waiting?textFor():'Бухта чудаков · Финал';
   pin.setAttribute('aria-label',waiting?'Остров в тумане. '+textFor():pin.title);markRoute();
   if(waiting)pin.classList.remove('active');
   ctrl.disabled=waiting&&level===3;
   if(!travel)ctrl.innerHTML=(all?(clear?(visited.has(5)?'В бухту':'К финалу'):level===3?'Открываем…':'Развеять') :shown()?'Дальше':'К маяку')+icon('right');
   ctrl.setAttribute('aria-label',all?(waiting?textFor():'Бухта чудаков. '+ctrl.textContent):'Плыть на остров. '+data[target()]?.[0]);
 };
 function listen(){
   if(view!==2||travel||clear||level===3)return;
   clearTimeout(code);pin.classList.remove('summoned');trailLight=anim;
   if(enough()){
     if(mobile||enlarged)center(1345,650);
     level=quiet?3:level+1;journal.save(level===3,level);
     dispersal={start:null,from:spread,goal:[0,.177,.333,1][level],duration:level===3?1.38:.6};
     if(!quiet)weather(level===3?'open':'fog');
     refresh();if(quiet)paint(anim);redraw();return;
   }
   msg.textContent=textFor();caption.textContent=shown()+' из 5';
   pin.classList.add('summoned');redraw();
   code=setTimeout(()=>{pin.classList.remove('summoned');if(!clear&&!enough())caption.textContent='За туманом';if(view===2&&!travel&&!clear){hint();fresh()}},3000);
 }
 function unveil(){
   if(view!==2||!enough()||clear)return;
   clearTimeout(code);pin.classList.remove('summoned');hover=-1;
   if(mobile||enlarged)center(1345,650);
   pin.focus({preventScroll:true});refresh();redraw()
 }
 function settle(){
   clear=true;journal.save(true);dispersal=null;veil.hidden=true;ctrl.disabled=false;refresh();
   if(document.activeElement===document.body||document.activeElement===ctrl||pins.includes(document.activeElement))ctrl.focus({preventScroll:true});
 }
 function paint(t){
   if(clear)return;
   if(dispersal){
     const d=dispersal;
     if(d.start===null)d.start=t;
     const progress=quiet?1:clamp((t-d.start)/d.duration);
     spread=d.from+(d.goal-d.from)*smooth(progress);
     if(progress>=1){dispersal=null;lastPaint=-1;if(level===3){settle();return}}
   }
   if(!quiet&&t-lastPaint<(dispersal?.032:.060)&&t!==trailLight)return;
   lastPaint=t; fogPaint(t,spread,trailLight);
 }
// The labels and course share the 1672 by 940 coordinate system of the original chart.
const course=document.createElementNS('http://www.w3.org/2000/svg','svg');
course.setAttribute('viewBox','0 0 1672 940');course.setAttribute('id','course');course.setAttribute('aria-hidden','true');
// The berths are also used by the free-navigation graph. Draw the
// chart from those exact endpoints, then sail its arc length in either direction.
const legs=[
 ['C520 411 537 293 635 328 Q652 334',.48],
 ['C727 328 791 341 890 341 C1010 339 1034 430',.70],
 ['C1032 452 964 369 876 380 S719 405 674 463 C594 552 686 700',.58],
 ['C650 768 683 674 765 681 Q818 687',.43],
 ['C891 694 924 682 979 742 S1055 831',.60]
];
const lines=legs.map(([curve,fraction],i)=>{
 const d='M'+ports[i].join(' ')+' '+curve+' '+ports[i+1].join(' ');
 const line=course.ownerDocument.createElementNS(course.namespaceURI,'g');
 line.innerHTML='<path d="'+d+'"/><path d="'+d+'"/><path d="M-10 -9 11 0 -10 9 -6 0Z"/>';
 course.append(line);
 const path=line.firstElementChild,at=path.getTotalLength()*fraction;
 const point=path.getPointAtLength(at),ahead=path.getPointAtLength(at+1);
 const angle=Math.atan2(ahead.y-point.y,ahead.x-point.x)*180/Math.PI;
 line.lastElementChild.setAttribute('transform','translate('+point.x+' '+point.y+') rotate('+angle+')');
 // A shared mooring marks the junction where the skipper changes course.
 for(const berth of i===0?[0,1]:[i+1]){
   const pin=course.ownerDocument.createElementNS(course.namespaceURI,'circle');
   pin.setAttribute('cx',ports[berth][0]);pin.setAttribute('cy',ports[berth][1]);
   pin.setAttribute('r',6);line.insertBefore(pin,line.lastElementChild)
 }
 return line
});
map.insertBefore(course,veil);
// A fresh viewport or a zoom only scales the chart, never its coordinates.
lines.forEach((g,i)=>{
 const svg=g.firstElementChild,length=svg.getTotalLength(),n=Math.ceil(length/3);
 const nodes=Array.from({length:n+1},(_,j)=>{
   if(!j)return ports[i];
   if(j===n)return ports[i+1];
   const p=svg.getPointAtLength(j*length/n);
   return [p.x,p.y]
 });
 channels.set(i+':'+(i+1),nodes);
 channels.set((i+1)+':'+i,nodes.slice().reverse())
});
pins.forEach((p,i)=>{p.querySelector('span').dataset.stop=String(i+1)});
function markRoute(){
 // The chart's SVG sits above the animated water. Clear the small portion
 // over the docked vessel, keeping its hull and sails in front of the ink.
 const [x,y]=ports[port];
 course.style.maskImage=port<6?'radial-gradient(ellipse '+(100*50/1672)+'% '+(100*49/940)+'% at '+(x*100/1672)+'% '+((y-28)*100/940)+'%,transparent 86%,black 100%)':'none';
 const next=target();
 pins.forEach((p,i)=>{
    p.classList.toggle('upcoming',i===next&&(i!==5||clear));
    if(i===next)p.setAttribute('aria-current','step');else p.removeAttribute('aria-current');
    p.setAttribute('aria-label',(i+1)+' из 6. '+(i===5&&!clear?p.getAttribute('aria-label'):data[i][0]+(visited.has(i)?', уже открыто':'')))
 });
 lines.forEach((line,i)=>{line.classList.toggle('passed',visited.has(i+1));line.classList.toggle('toward',next===i+1)});
 const prev=lastIsland();
 $('mapBack').disabled=!!travel||(!clear&&level===3);
 $('mapBack').title=prev<0?'К началу':'Вернуться на остров «'+data[prev][0]+'»';
 $('mapBack').setAttribute('aria-label',$('mapBack').title)
}
function lastIsland(){return port<5&&visited.has(port)?port:[...visited].reverse().find(i=>i<5)??-1}
function priorPage(){
 if(view!==4||wide||backing||$('stats').inert)return;
 if(profile<2){pick(1-profile);return}
 if(port===0){chartHome();return}
 const i=port-1;exitBay();go(i,true)
}
function nextIsland(){
 // Retrace consecutive islands after a step back. Keep the first unopened
 // stop as the default after a free choice on the chart.
 if(port<4&&visited.has(port+1))return port+1;
 return target()
}
$('prior').onclick=priorPage;
$('mapBack').onclick=()=>{
 if(view!==2||travel||homeFilm.open||dialog.open)return;
 const i=lastIsland();if(i<0)scene(0);else go(i,true)
};
window.backFromHarbour=playing=>{
 if(!homeFilm.open)return;
 window.returnChart(playing);go(4,true)
};

 function nav(){
   steps[1]=starts[port]||'Как всё начиналось';tabs[1].textContent=steps[1];
   const i=2-profile;
   const more=nextIsland();
   const label=i<2?steps[i+1]:more===5&&!clear?'К туману':more<0||more===5?'К финалу':['К маяку','К перевалу','К часам','К мысу','К острову удачи'][more];
   $('onward').innerHTML=label+icon('right');
   $('onward').setAttribute('aria-label',i<2?'Дальше. '+label:more>=0&&more<5?'Следующий остров. '+data[more][0]:label);$('prior').title=i?'Назад · '+steps[i-1]:port?'Назад · '+data[port-1][0]:'Вернуться на карту';$('prior').setAttribute('aria-label',$('prior').title);
   tabs.forEach((b,j)=>{b.setAttribute('aria-pressed',String(i===j));b.setAttribute('aria-label',steps[j]+'. '+(j+1)+' из 3')});
 }
 function pick(j,focus=false){
   if(view!==4||wide||backing||$('stats').inert||j<0||j>2)return;
   if(voyage)finishBay();
   if(profile!==2-j){dismissTip();tideFx('page');setProfile(2-j)}
   if(focus)tabs[j].focus({preventScroll:true});
 }
 row.replaceChildren(...tabs);row.setAttribute('role','group');row.setAttribute('aria-label','Три истории острова');
 tabs.forEach((b,j)=>{b.textContent=steps[j];b.onclick=()=>pick(j);});
 const oldProfile=setProfile;setProfile=function(i){tabs[1].textContent=starts[port]||steps[1];oldProfile(i);nav()};
 $('onward').onclick=()=>{
    if(view!==4||wide||backing||$('stats').inert)return;
    if(voyage)finishBay();
    if(profile>0){pick(3-profile);return}
    const i=nextIsland(),moreBeforeExit=clear;exitBay();
    if(i>=0&&i<5)go(i);else if(clear&&moreBeforeExit)go(5);
 };
 window.addEventListener('keydown',e=>{
   if(view!==4||wide||backing||e.ctrlKey||e.altKey||e.metaKey||e.defaultPrevented||!['ArrowRight','ArrowLeft'].includes(e.key))return;
   if(e.target.closest?.('#months,#angles, input,[contenteditable=true]'))return;
   e.preventDefault();if(e.key==='ArrowLeft')priorPage();else $('onward').click();
 });
 let swipe=null;
 const stats=$('stats');
 stats.addEventListener('touchstart',ev=>{
   swipe=ev.touches.length===1&&!ev.target.closest('button,input, a, #months')?ev.touches[0]:null;
 },{passive:true});
 stats.addEventListener('touchcancel',()=>{swipe=null},{passive:true});
 stats.addEventListener('touchend',ev=>{
   const t=swipe;swipe=null;
   if(!t||ev.touches.length||ev.changedTouches[0].identifier!==t.identifier)return;
   const dx=ev.changedTouches[0].clientX-t.clientX,dy=ev.changedTouches[0].clientY-t.clientY;
   if(Math.abs(dx)>44&&Math.abs(dx)>Math.abs(dy)*1.65){if(dx<0)$('onward').click();else priorPage()};
 },{passive:true});
 pin.onpointerenter=ev=>{if(clear&&ev.pointerType!=='touch'){hover=5;redraw()}};
 const oldLayout=layout;layout=function(){oldLayout();mapHint();if(view===2&&enough()&&!clear&&!travel&&(mobile||enlarged))center(1345,650)};
 const oldRefresh=refresh;refresh=function(){oldRefresh();fresh()};
 const oldExit=exitBay;exitBay=function(){dismissTip();oldExit();unveil()};
 const oldGo=go;go=function(i,lastPage=false){
   if(view!==2||homeFilm.open||dialog.open||travel||voyage||(!clear&&level===3))return;
   if(i<0||i===5){if(!clear||!enough()){listen();return}i=5}
   if(!Number.isInteger(i)||i<0||i>5)return;
   oldGo(i,lastPage);
 };
 const oldHome=homeComing;homeComing=function(step){
   if(!clear||!enough()||view!==2||travel||homeFilm.open)return;
   oldHome(step);
 };
 const oldScene=scene;scene=function(n){oldScene(n);if(n===2&&!clear&&enough())unveil()};


 const originalToggle=$('motion').onclick;
 $('motion').onclick=()=>{originalToggle();if(view===2&&!travel){refresh();if(quiet)paint(anim)}};
 msg.setAttribute('aria-live','polite');
 const weather=(id)=>{ if(sound&&audio)tideFx(id) };
 let lastPaint=-1;
 // A tonal bank of rolling mist in paper space, with a warm penumbra over the lights.
const w=veil.width,h=veil.height,vc=veil.getContext('2d'),img=vc.createImageData(w,h),pixels=img.data;
const ns=new Float32Array(65536),a=new Float32Array(w*h),b=new Float32Array(w*h),lod=new Float32Array(w*h);
let seed=262246;
for(let j=0;j<ns.length;j++){seed=Math.imul(seed,1664525)+1013904223|0;ns[j]=(seed>>>0)/4294967296}
function seaNoise(x,y){
 let xx=Math.floor(x),yy=Math.floor(y),p=x-xx,q=y-yy;
 p=p*p*(3-2*p);q=q*q*(3-2*q);
 const u=xx&255,v=(xx+1)&255,r=(yy&255)<<8,s=((yy+1)&255)<<8;
 return (ns[r+u]*(1-p)+ns[r+v]*p)*(1-q)+(ns[s+u]*(1-p)+ns[s+v]*p)*q
}
let bank=null;
function prepare(){
 const dim=512;bank=new Uint8ClampedArray(dim*dim);
 for(let y=0;y<dim;y++)for(let x=0;x<dim;x++){
    let p=x/77,q=y/36;
    const sx=p+seaNoise(p*1.35,q*1.35)*.97,sy=q+seaNoise(p*1.55+150,q*1.55)*1.25;
    let v=0,k=.46;
    for(let d=1;d<=32;d*=2){v+=seaNoise(sx*d,sy*d)*k;k*=.55}
    bank[x+y*dim]=v*255;
 }
 for(let y=0,j=0;y<h;y++)for(let x=0;x<w;x++,j++){
   const X=1000+x*672/w,Y=380+y*540/h;
   const ellipse=(rx,ry,cx,cy)=>Math.hypot((X-cx)/rx,(Y-cy)/ry);
   a[j]=Math.min(ellipse(262,174,1349,663),ellipse(165,127,1295,540),ellipse(108,105,1418,552),ellipse(128,101,1230,709),ellipse(96,98,1488,665));
   b[j]=smooth((1627-X)/56)*smooth((Y-422)/67)*smooth((882-Y)/71)*smooth((X-1012)/94);
   lod[j]=ellipse(301,228,1384,661);
 }
}
function tex(x,y){
 const i=x|0,j=y|0,f=x-i,g=y-j;
 const ix=i&511,nx=(i+1)&511,p=(j&511)<<9,q=((j+1)&511)<<9;
 return ((bank[p+ix]*(1-f)+bank[p+nx]*f)*(1-g)+(bank[q+ix]*(1-f)+bank[q+nx]*f)*g)/255
}
function fogPaint(t,spread,summon){
 if(!bank)prepare();
 const osc=3.1*Math.sin(t*.53), drift=17*Math.sin(.31*t)+.96*osc, sweep=spread*100;
 for(let y=0,j=0;y<h;y++)for(let x=0;x<w;x++,j++){
   const pix=j<<2, edge=b[j];if(edge===0||a[j]>1.48){pixels[pix+3]=0;continue}
   const x0=78+x+drift+(.5-x/w)*sweep,y0=34+1.24*y+osc;
   const v=tex(x0,y0),u=tex(448-x*.84+osc-sweep*.9,32+y*1.60+drift*.25+16*v);
   const p=v*.64+u*.36, height=1.94*p-.94;
   const ridge=1.19-a[j]+height*.47+.042*Math.sin(y*.28+v*11); const inside=smooth((ridge+.16)/.325);
   const part=smooth((lod[j]+.40+height*.48-spread*2.18)/.45);
   const alpha=Math.max(inside,smooth((1.09-a[j])/.2))*part*edge;
   let shade=clamp(.63+height*.94+(130-y)*.0011);
   const crest=(p-tex(x0,y0-2.7)*.64-u*.36)*204;
   const tier=13*Math.exp(-Math.abs(shade-.68)*28);
   const grain=(ns[(x*479+y*343)&65535]-.5)*8;
   const light=crest+tier+grain+29*Math.exp(-Math.abs(ridge-.07)*42)-26*Math.exp(-Math.abs(ridge-.026)*56);
   pixels[pix]=83+shade*169+light;pixels[pix+1]=136+shade*104+light;pixels[pix+2]=148+shade*62+light;
   pixels[pix+3]=alpha*255
 }
 vc.putImageData(img,0,0);
 const flicker=quiet?.6:.55+.14*Math.sin(t*2.08)+.055*Math.cos(t*4.85);
 const warmth=(flicker+Math.max(0,1-(t-summon)/1.8)*.6+Math.sin(spread*Math.PI)*.82)*(1-spread);
 vc.save();vc.globalCompositeOperation='source-over';
 for(const [x,y,size] of [[202,139,29],[242,120,16]]){
   let lum=vc.createRadialGradient(x,y,0,x,y,size);
   lum.addColorStop(0,'rgba(255,230,123,'+clamp(1.56*warmth)+')');lum.addColorStop(.24,'rgba(255,151,35,'+clamp(warmth*.93)+')');lum.addColorStop(1,'#ff760000');
   vc.fillStyle=lum;vc.fillRect(x-size,y-size,size*2,size*2)
 }vc.restore();
}
 return {paint,remember,nav,unveil,listen,get clear(){return clear},get part(){return spread},enough};
})();

sails.connect(scene);

// Layered dialogs and the island viewer consume Escape before the surrounding client.
addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!e.defaultPrevented&&!e.repeat&&!document.querySelector('dialog[open]')&&
    !voyage&&!travel&&(view===0||view===2||view===3)){
   e.preventDefault();window.reviewHost.close()
 }
},true);
sails.run(()=>{toggles();scene(0)});
