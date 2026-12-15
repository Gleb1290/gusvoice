const data=[
['Маяк',354,437,325,'','','',''],
['Перевал',820,365,301,'','','',''],
['Часовая бухта',1296,455,349,'','','',''],
['Гусиный мыс',390,788,310,'','','',''],
['Остров удачи',890,703,304,'','','',''],
['Бухта чудаков',1345,856,367,'','','',''],
];
const ports=[[476,451],[665,369],[1100,452],[580,779],[839,785],[1152,846],[768,805],[645,459],[650,747],[1060,846],[1070,708],[1098,620],[928,865]];
const edges=[[0,7],[1,7],[7,8],[8,3],[8,6],[6,4],[4,12],[12,9],[9,5],[9,10],[10,11],[11,2]];
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const channels=new Map();
function bearing(r,s){
 if(!r.total)return heading;
 const h=Math.min(.18,55/r.total),q=r.at(clamp(s-h)),d=r.at(clamp(s+h));
 return Math.atan2(1.33*(d[1]-q[1]),.63*(d[0]-q[0]))
}
function turnBy(x){return Math.atan2(Math.sin(x),Math.cos(x))}
function path(a,b){
let nodes=channels.get(a+':'+b);
if(!nodes){
let costs=ports.map(()=>Infinity),prev=[],open=new Set(ports.keys());costs[a]=0;
while(open.size){let n=[...open].sort((x,y)=>costs[x]-costs[y])[0];open.delete(n);for(const [x,y] of edges){let j=x===n?y:y===n?x:-1;if(!open.has(j))continue;let c=costs[n]+distance(ports[n],ports[j]);if(c<costs[j]){costs[j]=c;prev[j]=n}}}
nodes=[ports[b]];while(b!==a){b=prev[b];nodes.unshift(ports[b])}
for(let k=0;k<3;k++){let curve=[nodes[0]];for(let i=1;i<nodes.length;i++)curve.push(mix(nodes[i-1],nodes[i],.25),mix(nodes[i-1],nodes[i],.75));curve.push(nodes.at(-1));nodes=curve}}
let total=0;let dist=nodes.map((v,i)=>total+=i?distance(v,nodes[i-1]):0);
return {nodes,total,at:t=>{if(t>=1)return nodes.at(-1);let s=t*total,j=dist.findIndex(x=>x>=s);return j<1?nodes[0]:mix(nodes[j-1],nodes[j],(s-dist[j-1])/(dist[j]-dist[j-1]||1))}}}
const ctx=$('water').getContext('2d'),g=$('sky').getContext('2d'),sc=$('scroll'),dialog=$('card');
const visited=journal.seen,pins=[],reduced=matchMedia('(prefers-reduced-motion: reduce)');
let quiet=reduced.matches,sound=false,audio,view=0,port=6,travel=null,trail=null,hover=-1,mobile=false,scale=1,anim=0,last=0,frame=0,celebrating=false;
const prints=new WeakMap();
function yawArt(im){
 if(prints.has(im))return prints.get(im);
 const out=document.createElement('canvas');out.width=out.height=192;
 const c=out.getContext('2d');c.filter='contrast(1.33) saturate(1.62) brightness(1.02)';
 c.drawImage(im,0,0);c.drawImage(im,0,0);prints.set(im,out);return out;
}
let enlarged=false,hand=null;
function chartZoom(){
 if(view!==2||travel||dialog.open)return;
 const rect=$('paper').getBoundingClientRect(),at=sc.getBoundingClientRect();
 const x=(at.left+at.width/2-rect.left)/scale,y=(at.top+at.height/2-rect.top)/scale;
 enlarged=!enlarged;tideFx('scope');
 $('spyglass').setAttribute('aria-pressed',String(enlarged));
 $('spyglass').title=enlarged?'Вернуть масштаб':'Приблизить карту';
 $('spyglass').setAttribute('aria-label',$('spyglass').title);
 $('paper').classList.toggle('large',enlarged);layout();center(x,y);
}
$('spyglass').onclick=chartZoom;
sc.addEventListener('pointerdown',e=>{
 if(e.pointerType!=='mouse'||!e.isPrimary||e.button!==0||view!==2||travel||(!enlarged&&!mobile))return;
 hand={id:e.pointerId,x:e.clientX,y:e.clientY,u:sc.scrollLeft,v:sc.scrollTop};
});
sc.addEventListener('pointermove',e=>{
 if(!hand||hand.id!==e.pointerId||e.buttons!==1)return;
 let dx=e.clientX-hand.x,dy=e.clientY-hand.y;
 if(!hand.pan&&Math.hypot(dx,dy)>5){hand.pan=true;sc.setPointerCapture(hand.id);sc.classList.add('pan');hover=-1}
 if(hand.pan){sc.scrollLeft=hand.u-dx;sc.scrollTop=hand.v-dy}
});
function releaseHand(e){if(hand?.id===e.pointerId){hand=null;sc.classList.remove('pan')}}
for(const type of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(type,releaseHand);
addEventListener('keydown',e=>{
 if(view!==2||dialog.open||e.altKey||e.ctrlKey||e.metaKey)return;
 if(e.key==='+'&&!enlarged||e.key==='-'&&enlarged||e.key==='='&&!enlarged)chartZoom();
});
const hint=()=>$('hint').textContent=visited.size===6?'Все острова открыты':enlarged?'Передвигай карту и трогай рисунки':mobile?'Двигай карту пальцем и выбирай остров':'Выбери любой остров на карте';
const btn=(id,label,pic)=>{$(id).innerHTML=icon(pic);$(id).title=label;$(id).setAttribute('aria-label',label)};
function toggles(){btn('motion',quiet?'Включить движение':'Остановить движение',quiet?'play':'pause');mixer.refresh();document.body.classList.toggle('quiet',quiet)}
function chime(){if(!quiet)tideFx('turn')}

$('motion').onclick=()=>{quiet=!quiet;pauseScene(quiet);if(quiet)luckSound.mute();pulses.clear();document.querySelectorAll('.detail').forEach(b=>b.classList.remove('noted'));toggles();if(quiet&&travel)arrive();if(quiet&&voyage)finishBay();if(quiet&&backing)exitBay();redraw()};
const target=()=>data.findIndex((_,i)=>!visited.has(i));
function refresh(){
$('progress').textContent='Открыто '+visited.size+' из 6';$('dots').innerHTML=data.map((_,i)=>'<i class="'+(visited.has(i)?'done':'')+'"></i>').join('');
$('forward').innerHTML=(target()<0?'К команде':visited.size?'Дальше':'К маяку')+icon('right');hint();
$('app').classList.toggle('cruising',!!travel);pins.forEach((p,i)=>{p.classList.toggle('done',visited.has(i));p.setAttribute('aria-label',data[i][0]+(visited.has(i)?', уже открыто':''));p.classList.toggle('active',i===travel?.to||dialog.open&&i===port)})}
function center(x,y){sc.scrollLeft=x*scale-sc.clientWidth/2;sc.scrollTop=y*scale-sc.clientHeight/2}
function layout(){ if(view===4||voyage)fitBay();
let w=sc.clientWidth,h=sc.clientHeight;mobile=w<h;
scale=mobile?Math.min(h/940,Math.max(w/1672,.87)):Math.min(w/1672,h/940);
if(enlarged)scale=Math.max(scale*1.72,Math.min(1.45,w/340));
$('paper').style.cssText='width:'+1672*scale+'px;height:'+940*scale+'px;margin-top:'+Math.max(0,(h-940*scale)/2)+'px';
let i=travel?.to??(port===6?0:port);center(data[i][1],data[i][2]-150);hint();adjust();
let img=$(view?'inside':'outside');$('sky').width=Math.round(innerWidth);$('sky').height=Math.round(innerHeight);redraw()}
function scene(n){if(!sails.scene(n))return;if(voyage||view===4)exitBay();room(['outer','table','sea','table'][n]);if(n===1&&view===0)tideFx('enter');if(n===2&&view!==2)tideFx('unroll');document.body.dataset.view=n;
view=n;mixer.syncScore();hover=-1;travel=null;celebrating=n===3;document.body.classList.toggle('intro',n!==2);$('scene').hidden=n===2;$('sea').inert=$('mapControls').inert=n!==2;
$('outside').hidden=n!==0;$('inside').hidden=n===0;
$('over').textContent=n===0?edition.marker:'Итоги года · '+edition.marker;
$('headline').textContent=['Итоги года','За одним столом','','Спасибо, что были рядом'][n];
$('lead').textContent=['— И тут я даю гудок. Один. На всю бухту!','На старой карте осталось шесть историй. С какой начнём?','','Шесть остановок позади. До встречи в голосе!'][n];
$('enter').innerHTML=n===0?'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3.8a1 1 0 0 1 1.5-.85l13 8.2a1 1 0 0 1 0 1.7l-13 8.2a1 1 0 0 1-1.5-.85Z"/></svg>Смотреть мультик<small>0:45</small>':n===3?icon('save')+'Открытка':'Развернуть карту'+icon('right');
$('skip').hidden=n===1;$('skip').textContent=n===0?'Сразу к карте':'К карте';if(n===0&&visited.size){$('skip').textContent='Продолжить · '+visited.size+' из 6'}
if(n===0&&!window.reviewHost.media){
  $('lead').textContent='На карте шесть остановок. Вспомним, каким был этот год?';
  $('enter').innerHTML=(visited.size?'Продолжить · '+visited.size+' из 6':'Открыть карту')+icon('right');
  $('skip').hidden=true
}
refresh();layout();if(n===2){if(mobile)center(data[port===6?0:port][1],470);$('forward').focus({preventScroll:true})}else $('enter').focus({preventScroll:true});redraw()}
$('home').onclick=()=>scene(0);$('enter').onclick=()=>{if(view===0&&window.reviewHost.media)playIntro();else if(view===3)postcard();else openChart()};$('skip').onclick=openChart;

// The timeline follows presented frames. A stalled driver or a background
// tab cannot spend the whole passage before the next frame is painted.
function presented(leg,now,first){
 if(!leg)return now;
 const dt=leg.previous==null?0:Math.min(port===0&&view===4&&art?.vertical&&matchMedia("(pointer:coarse)").matches?83:50,Math.max(0,now-leg.previous));
 leg.previous=now;
 leg.elapsed=(leg.elapsed||0)+dt;
 return first+leg.elapsed;
}
// Delay LINK_STATUS until parallel compilation finishes. Querying even
// COMPILE_STATUS earlier can force the main thread to wait for the GPU.
function linkSceneProgram(gl,program,finish,fail,current){
 const parallel=gl.getExtension('KHR_parallel_shader_compile');
 gl.linkProgram(program);
 function complete(){
   if(!current()||gl.isContextLost())return;
   try{
     if(parallel&&!gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)){
       requestAnimationFrame(complete);return
     }
     if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)||'shader link');
     finish();
     if(typeof redraw==='function')redraw()
   }catch(e){fail(e)}
 }
 complete()
}
const homeFilm=document.createElement("dialog");homeFilm.id='returnWindow';homeFilm.setAttribute('aria-label','Бухта чудаков');document.body.appendChild(homeFilm);
 window.editionForFilm={marker:edition.marker,range:edition.range,summary:edition.summary,pier:edition.pier};
 window.markFinal=i=>{if(i===2){visited.add(5);journal.save(true)}};
 window.saveYearCard=async()=>{await sails.cardImage();postcard();tideFx('card')};
homeFilm.style.cssText="inset:0;position:fixed;max-height:none;max-width:none;width:100vw;height:100dvh;background:#081324;color:white;border:0;border-radius:0;padding:0;margin:0;overflow:hidden";
window.returnChart=(playAgain)=>{
 if(!homeFilm.open)return;closeSong();window.tourFx('silence');nowPlaying=false;room('sea');volumes();
 homeFilm.close();mixer.syncScore();homeFilm.replaceChildren();if(typeof playAgain==="boolean")quiet=!playAgain;pauseScene(quiet);
 last=0;toggles();refresh();layout();if(port>=0&&port<6)pins[port].focus({preventScroll:true});else $('forward').focus({preventScroll:true});redraw();
};
homeFilm.oncancel=e=>{e.preventDefault();window.returnChart()};
function homeComing(step){
 if(homeFilm.open)return;
 stopSceneFrames();
 const box=document.createElement('iframe');box.title='Возвращение в бухту';box.style.cssText="display:block;width:100%;height:100%;border:0";
 box.srcdoc=sails.resolveEnd(window.reviewHost.ending);
 box.onload=()=>window.reviewHost.playEnding(box,step,!quiet,['back','sea','glass'].map(k=>sails.resolveEnd('@@'+k+'@@')));
 homeFilm.append(box);homeFilm.showModal();mixer.enter();box.focus();
}

function go(i,lastPage=false){
if(i<0){homeComing(2);return}
if(view!==2||dialog.open||travel||voyage)return;

const r=path(port,i);if(quiet||port===i){center(data[i][1],data[i][2]-data[i][3]*.5)}
travel={to:i,lastPage,r,t0:performance.now(),yaw:heading,turn:Math.abs(turnBy(bearing(r,0)-heading))*175,ms:Math.min(3400,920+r.total*1.57),from:sc.scrollLeft,top:sc.scrollTop};mixer.syncScore();trail=null;hover=-1;refresh();
$('hint').textContent='Курс на '+['маяк','перевал','Часовую бухту','Гусиный мыс','Остров удачи','Бухту чудаков'][i];tideFx('sail');
sails.sail(travel,quiet||port===i);redraw()}
function adjust(){
let height=dialog.open&&mobile?Math.max(0,innerHeight-dialog.offsetHeight-9-$('sea').getBoundingClientRect().top):0;
let lift=height?Math.max(0,parseFloat($('paper').style.marginTop)-sc.scrollTop+(data[port][2]-data[port][3]*.56)*scale-height*.53):0;
$('paper').style.transform='translateY('+(-lift)+'px)'}
function arrive(){
if(!travel||!travel.loaded)return;
pulses.clear();
const lastPage=travel.lastPage;port=travel.to;trail=travel.r;travel=null;$('app').classList.remove('cruising');
if(port>=0&&port<=4){enterBay(lastPage);return}
if(port===5){room('');refresh();homeComing(0);return}
const [name,x,y,h,count,sub,story,note]=data[port];center(x,y-h/2);
$('name').textContent=name;$('number').textContent=count;$('subject').textContent=sub;$('story').textContent=story;
$('note').textContent=edition.range;
$('next').innerHTML=(target()<0?'К команде':'Дальше')+icon('right');dialog.classList.toggle('other',x<840);
dialog.showModal();adjust();refresh();chime([523,659,784]);redraw()}
function dismiss(){dialog.close();adjust();refresh();pins[port].focus({preventScroll:true});redraw()}
$('next').onclick=()=>{dismiss();go(target())};$('close').onclick=$('back').onclick=dismiss;
dialog.oncancel=e=>{e.preventDefault();dismiss()};dialog.onclick=e=>{if(e.target===dialog){let r=dialog.getBoundingClientRect();if(e.clientY<r.top||e.clientY>r.bottom||e.clientX<r.left||e.clientX>r.right)dismiss()}};
$('forward').onclick=()=>{if(!travel)go(target())};
data.forEach(([name,x,y,h],i)=>{let b=document.createElement('button');b.className='pin';b.innerHTML='<span>'+name+'</span>';b.style.cssText='left:'+x/16.72+'%;top:'+y/9.4+'%;height:'+h/9.4+'%;width:24%';
b.onpointerenter=e=>{if(e.pointerType!=='touch'){hover=i;redraw()}};b.onpointerleave=()=>{hover=-1;redraw()};
b.onfocus=()=>{if(b.matches(':focus-visible')&&(mobile||enlarged)&&!travel)center(x,y-h/2)};b.onclick=()=>go(i);$('pins').append(b);pins.push(b)});
addEventListener('keydown',e=>{if(e.key==='Escape'&&(view===4||voyage)){chartHome();return}if(dialog.open||view!==2||e.ctrlKey||e.altKey||e.metaKey)return;
if(e.key==='Escape'){travel=null;refresh();redraw()}if(!e.repeat&&/^[1-6]$/.test(e.key))go(Number(e.key)-1)});
addEventListener('resize',layout);
const tau=Math.PI*2;
function shape(c,d,fill,stroke,w=2){let p=new Path2D(d);if(fill){c.fillStyle=fill;c.fill(p)}if(stroke){c.lineWidth=w;c.strokeStyle=stroke;c.lineJoin='round';c.stroke(p)}}
function glow(c,x,y,r,color){let l=c.createRadialGradient(x,y,0,x,y,r);l.addColorStop(0,color);l.addColorStop(1,'#ffb32100');c.fillStyle=l;c.fillRect(x-r,y-r,r*2,r*2)}
function glitter(c,x,y,z){c.save();c.translate(x,y);c.scale(z,z);shape(c,'M0 -12Q1 -1 8 0 Q1 1 0 12 Q-1 1 -8 0 Q-1 -1 0 -12','#fff8b6','#ef9621',.7);c.restore()}
let heading=-.35,facing=false,stampTime=-1;
function boat(x,y,t,left){
 const c=ctx,w=105,h=heading;
 c.save();c.translate(x,y);
 const wind=Math.sin(t*1.76+x*.012),tilt=Math.cos(t*2.35);
 // Anisotropic wake off both bow shoulders, in the projected keel frame.
 c.save();c.scale(1.33,.63);c.rotate(h);
 c.lineCap='round';c.lineJoin='round';
 let sailing=travel&&performance.now()-travel.t0>travel.turn?1:0;
 for(let side of [-1,1]){
  for(let i=0;i<3;i++){
   let f=(i/3+t*(sailing?1:.32))%1;
   c.beginPath();let n=0;
   for(let j=0;j<=32;j++){
    let u=j/32,q=25-u*(48+26*sailing)-f*(13+sailing*13),d=2+8*Math.sin(u*2.86)+f*5+u*(8+sailing*7);
    d+=1.36*Math.sin(16*u-t*4.5+side+i*.42)+.72*Math.sin(58*u+f*2);
    if(Math.sin(j*.8-f*3+i*8)<-.74){n=0;continue}
    if(n)c.lineTo(q,d*side);else c.moveTo(q,d*side);n++;
   }
   c.globalAlpha=(.46+.47*sailing)*Math.sin(f*Math.PI);c.strokeStyle='#fffee3';c.lineWidth=2.86;c.stroke();
  }
 }
 c.restore();
 c.translate(0,.95*wind);c.rotate(.018*tilt+.005*wind);
 const im=$('yaw'+((Math.round(h/tau*48)%48+48)%48));
 if(im.naturalWidth){
   c.shadowColor='#172035bb';c.shadowBlur=2.7;c.shadowOffsetY=3;
   const sprite=yawArt(im);
   c.drawImage(sprite,-w*.5,-w*.73547,w,w);
 }
 c.restore()
}










function route(r,k){
let c=ctx;c.save();c.lineCap='round';c.beginPath();c.moveTo(...r.nodes[0]);let n=Math.ceil(r.total*k/6);for(let j=1;j<=n;j++)c.lineTo(...r.at(k*j/n));c.setLineDash([8,10]);c.lineWidth=5;c.strokeStyle='#fff0bbab';c.stroke();c.lineWidth=3.12;c.strokeStyle='#8d230d';c.stroke();c.restore();
}
let preview=null;
// Coordinates are in the same 1672 × 940 plane as the animated atlas.
// Cache a local patch so the sea creatures and other islands remain live.
let harbourLayer;
function buildHarbour(){
 const canvas=document.createElement('canvas'),s=1.5;
 canvas.width=600*s;canvas.height=460*s;
 const c=canvas.getContext('2d');c.scale(s,s);c.translate(-1020,-386);
 c.save();
 c.filter='blur(8px)';
 c.fill(new Path2D('M1034 723Q1040 696 1105 679 L1111 550 1195 522 1256 466 1476 470 1570 557 1598 685 1604 769 1500 812 1310 833 1124 809 1033 775Z'));
 c.filter='none';c.globalCompositeOperation='source-in';c.drawImage($('harbourWater'),0,0,1672,941);c.restore();
 // The silhouette includes its own inked wavelets. Keep the proportions
 // of the painting and the gap under the Clock Bay label.
 c.drawImage($('harbourArt'),1092,467,469,335);
 harbourLayer=canvas
}
function paintGalleon(c,t){
 c.drawImage(harbourLayer,1020,386,600,460);
 if(quiet)return;
 c.save();
 c.translate(1092,467);c.scale(469/1484,335/1060);
 for(const [x,y,r] of [[575,594,89],[914,588,85],[774,666,118],[574,751,95],[807,793,97],[1190,483,100]]){
   glow(c,x,y,r+6*Math.sin(x+t*2.6),'#ffb11a6e')
 }
 c.restore()
}

function water(now,t){
const c=ctx;c.clearRect(0,0,1672,940);
atlas.draw(c,t,pulses,quiet,travel?.to??hover);paintGalleon(c,t);








let p=ports[port],left=false;
if(travel){
let k=Math.max(0,Math.min(1,(now-travel.t0-travel.turn)/travel.ms));if(k===1&&travel.loaded){arrive();water(now,t);return}
let ease=k*k*(3-2*k);const r=travel.r;c.save();c.globalAlpha=.52;route(r,1);c.restore();route(r,ease);p=r.at(ease);left=r.at(Math.max(0,ease-.03))[0]>p[0];
if(mobile||enlarged){
const follow=smooth(k/.284),dock=smooth((k-.73)/.27);
const x=p[0]*(1-dock)+data[travel.to][1]*dock;
sc.scrollLeft=travel.from*(1-follow)+(x*scale-sc.clientWidth/2)*follow;
if(enlarged){let y=p[1]*(1-dock)+(data[travel.to][2]-data[travel.to][3]*.54)*dock;sc.scrollTop=travel.top*(1-follow)+(y*scale-sc.clientHeight/2)*follow}}
}else if(hover>=0&&port!==hover&&!dialog.open){if(preview?.i!==hover||preview.a!==port)preview={i:hover,a:port,r:path(port,hover)};c.globalAlpha=.55;route(preview.r,1);c.globalAlpha=1}



if(travel){
 const {r,yaw,turn,t0,ms}=travel,t=now-t0;
 if(turn&&t<turn)heading=yaw+turnBy(bearing(r,0)-yaw)*smooth(t/turn);
 else heading+=turnBy(bearing(r,smooth((t-turn)/ms))-heading);
 facing=Math.cos(heading)<0;
}






stampTime=now;boat(...p,t,left);}
function ambience(t){
let w=g.canvas.width,h=g.canvas.height;g.clearRect(0,0,w,h);let ph=$(view?'inside':'outside').clientHeight;
const img=$(view?'inside':'outside'),iw=img.naturalWidth||1671,ih=img.naturalHeight||941;
const z=Math.max(w/iw,ph/ih),[sx,sy]=getComputedStyle(img).objectPosition.split(' ').map(value=>parseFloat(value)/100);
const x0=(w-iw*z)*sx,y0=(ph-ih*z)*sy+img.offsetTop;
if(!view){
 for(let i=1;i<=112;i++){
   const x=(i*175.9+Math.sin(i+t*.48)*27+w)%w,y=(i*253+t*(14+i%26))%ph;
   if(((x-x0)/z-1059)**2/445**2+((y-y0)/z-453)**2/414**2<1)continue;
   g.beginPath();g.arc(x,y,.6+i%4*.39,0,tau);g.fillStyle='rgba(240,249,255,'+(.34+i%5*.1)+')';g.fill()
 }
}
g.save();g.translate(x0,y0);g.scale(z,z);
for(const [x,y] of view?[[142,419],[110,610],[382,145],[963,433],[1124,320],[1522,254]]:[[419,353],[886,700],[743,422],[1081,178],[1211,214]]){
 const pulse=Math.sin(t*2.7+x)+Math.sin(t*4.4+y)*.34;
 glow(g,x,y,(view?88:x===419?110:x===743?81:44)+pulse*9,'#ffb32963');
 if(view||x===419)glitter(g,x,y,.6+.26*Math.sin(y+t*2))
}
if(celebrating)for(let j=0;j<66;j++){g.save();g.translate((j*321+t*42)%1672,(j*545+t*(46+j%45))%940);g.rotate(t*2+j);g.fillStyle=['#ffd359','#f05435','#7bdfc9'][j%3];g.fillRect(0,0,5,11);g.restore()}g.restore()}
function stopSceneFrames(){cancelAnimationFrame(frame);frame=0;last=0}
function sceneCovered(){
 return document.hidden||document.getElementById('cinema')?.open||document.getElementById('returnWindow')?.open
}
function draw(now){frame=0;if(sceneCovered())return;if(!quiet)anim+=Math.min(.06,(now-(last||now))/1000);last=now;
if(view===2){water(travel?presented(travel,now,travel.t0):now,anim);if(view===2)voyageBook.paint(anim);}
else if(view!==4)ambience(anim);
if(voyage||view===4){
 const leg=voyage||backing;

 harbour(leg?presented(leg,now,leg.start):now,anim);
}
if(!quiet)redraw()}
function redraw(){if(!frame&&!sceneCovered())frame=requestAnimationFrame(draw)}
function postcard(){
const c=document.createElement('canvas');c.width=1672;c.height=1250;const b=c.getContext('2d');b.fillStyle='#091928';b.fillRect(0,0,c.width,c.height);b.drawImage($('inside'),0,0,1672,940);b.textAlign='center';b.fillStyle='#ffcf77';b.font='bold 64px Georgia';b.fillText(edition.marker,836,1032,1560);
b.fillStyle='#fff2dd';b.font='800 36px Manrope,Arial';b.fillText(edition.postcard,836,1113,1560);
b.fillStyle='#c8d1d2';b.font='500 29px Manrope,Arial';b.fillText('GusVoice · '+edition.range,836,1190,1560);
c.toBlob(blob=>{if(!blob)return;const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='Итоги · '+edition.year+'.png';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000)})}
const curios=[['Компас',120,449,196,[330,494,660,988],220],['Кит',1528,435,146,[147,220,294],103],['Косяк рыб',588,409,193,[440,554,659],72],['Кракен',179,801,294,[98,123,147,196],170],['Чайки',1449,122,218,[784,659,988],140],['Серебряные рыбы',943,796,147,[659,880,988],76]];
const pulses=new Map();
const clamp=x=>Math.min(1,Math.max(0,x)), smooth=x=>clamp(x)**2*(3-2*clamp(x));
function playDetail(i){if(travel||voyage||view!==2||dialog.open)return;if(anim-pulses.get(i)<atlas.scope[i]&&!quiet)return;tideFx(i);pulses.set(i,anim);redraw();if(quiet||!atlas.check().ready){let b=document.querySelectorAll('.detail')[i];b.classList.add('noted');clearTimeout(b.note);b.note=setTimeout(()=>{b.classList.remove('noted');pulses.delete(i);redraw()},800)}}
curios.forEach(([label,x,y,d,,h],i)=>{
let b=document.createElement('button');b.setAttribute('aria-label',label);b.title=label;b.className='detail';b.style.cssText='left:'+x/16.72+'%;top:'+y/9.4+'%;width:'+d/16.72+'%;height:'+h/9.4+'%';b.onfocus=()=>{if(b.matches(':focus-visible')&&(mobile||enlarged))center(x,y)};b.onclick=()=>playDetail(i);$('pins').append(b)});
let voyage=null,profile=0,selectedMonth=-1,signal=-10,origin=0,lit=false,art,openPort=6;
const mist=$('mist'),mc=mist.getContext('2d'),iris=$('iris'),ic=iris.getContext('2d');
const {months,dates,rows,firstVisits,profiles}=edition;
const fmt=x=>x.toLocaleString('ru-RU'),duration=m=>m>=60?Math.floor(m/60)+' ч '+m%60+' мин':m+' мин';


























function digits(k){
if(port===4&&view===4)return;
if(port===3&&view===4)return;
if(port===2&&view===4)return;
if(port===1&&view===4)return;
const p=profiles[profile];let result=!p.seconds?'—':p.seconds<60?'&lt; 1 мин':p.seconds>=360000?fmt(Math.round(p.seconds*k/3600))+' <small>ч</small>':edition.dur(Math.round(k*p.seconds));
if(result!==digits.last){digits.last=result;$('total').innerHTML=result}}
function monthlyStory(p,i){
 if(i===p.peak)return p.story;
 if(!p.days[i])return 'В этом месяце в истории нет минут.';
return 'В компании — '+edition.dur(p.together[i]*60)+'. В среднем за день в голосе — '+edition.dur(p.by[i]*60/p.days[i])+'.';
}
let storySize='';
function keepPlace(){
 const a=$('saying');if(!$('stats').offsetWidth||!a.offsetWidth)return;
 const style=getComputedStyle(a);
 const font=[style.fontFamily,style.fontSize,style.lineHeight,style.fontWeight];
 const key=[a.offsetWidth,...font,document.fonts.status].join('/');
 if(storySize===key)return;
 storySize=key;
 const m=document.createElement('span');
 Object.assign(m.style,{position:'absolute',display:'block',width:a.offsetWidth+'px',visibility:'hidden',left:'0',top:'0',pointerEvents:'none',fontFamily:font[0],fontSize:font[1],lineHeight:font[2],fontWeight:font[3]});
 m.setAttribute('aria-hidden','true');$('bay').appendChild(m);
 let max=0;
 for(const line of [...profiles.map(p=>p.story),...months.map((s,i)=>monthlyStory(profiles[0],i))]){
  m.textContent=line;max=Math.max(max,m.offsetHeight)
 }
 m.remove();a.style.minHeight=max+'px';
}
function chooseMonth(i){
const p=profiles[profile];selectedMonth=i;Array.from($('months').children).forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.month)===i)));
$('monthread').textContent=dates[i]+' · '+edition.dur(p.by[i]*60)+' · дней в голосе — '+p.days[i];
if(profile===0)$('saying').textContent=p.seconds?monthlyStory(p,i):p.story;
if(!voyage){tideFx('month');signal=anim;if(!quiet)seaRoom.cue(1,anim-origin)}fitBay();redraw()}
function firstGraph(){
 const grid=$('firstDays');grid.replaceChildren();
 const peak=Math.max(...firstVisits.map(r=>r[1]));
 for(const [stamp,sec] of firstVisits){
   const row=document.createElement('div'),day=document.createElement('span'),line=document.createElement('b'),value=document.createElement('strong');
day.textContent=edition.date(stamp);
   line.style.setProperty('--share',sec/peak);
   value.textContent=edition.dur(sec);row.append(day,line,value);grid.append(row);
 }
$('monthread').textContent=firstVisits.length===2?'Твои первые два дня в голосе':firstVisits.length?'Первая встреча в этом году':'Встречи ещё впереди';

}
function setProfile(i){
if(port===4&&view===4){islandOfLuck.choose(i);return}
if(port===3&&view===4){promontory.choose(i);return}
if(port===2&&view===4){dial.choose(i);return}
if(port===1&&view===4){summit.choose(i);return}
profile=i;let p=profiles[i];Array.from($('selectors').children).forEach((el,j)=>el.setAttribute('aria-pressed',String(i===j)));
$('stamp').textContent=edition.range+' · '+edition.label(i);$('stamp').title=$('stamp').textContent;
$('statline').textContent=p.sub;$('saying').textContent=p.story;digits(1);
$('months').replaceChildren();$('months').hidden=i===1;$('firstDays').hidden=i!==1;
if(i!==1&&p.seconds){months.forEach((s,j)=>{const b=document.createElement('button');b.dataset.month=j;b.style.setProperty('--h',Math.max(4,p.by[j]/Math.max(1,...p.by)*37)+'px');b.innerHTML='<b></b>'+s;b.setAttribute('aria-label',dates[j]+', '+edition.dur(p.by[j]*60));b.onclick=()=>chooseMonth(j);$('months').append(b)});chooseMonth(p.peak)}
else if(i===1)firstGraph();else {$('months').hidden=true;$('monthread').textContent=''}
fitBay();redraw()}
Array.from($('selectors').children).forEach((el,j)=>el.onclick=()=>setProfile(j));
let wide=false,angle=0,backing=null,drag=null;
const buttons=Array.from($('angles').children);
const placements=[['lens',1238,165,155,134],['wish',868,87,110,109],['fireplace',1003,369,106,119],['pines',1416,361,213,225],['decks',874,694,265,261]];
function fitBay(){
 if(port===4&&view===4){islandOfLuck.fit();return}
 if(port===3&&view===4){promontory.fit();return}
 if(port===2&&view===4){dial.fit();return}
 if(port===1&&view===4){summit.fit();return}
 const W=innerWidth,H=innerHeight;
 if(!W||!H)return;
 const vertical=W<=H;
 const factor=Math.min(devicePixelRatio||1,W<700?2:1.55,2250/W,1890/H);
 for(const canvas of [mist,iris]){
   const w=Math.round(W*factor),h=Math.round(H*factor);
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   canvas.getContext('2d').setTransform(w/W,0,0,h/H,0,0);
 }
 keepPlace();
 const top=$('stats').getBoundingClientRect().top;
 let hh=vertical&&!wide?Math.min(H*.66,Math.max(124,top+19)):H;
 let z,ox,oy;
 if(!wide){
  z=vertical?Math.max(W/1672,(hh-40)/940):H/940;
  ox=vertical?Math.max(W-1672*z,Math.min(0,W*.69-1238*z)):W>=1672*z?W-1672*z:(W-1672*z)*.681;
  oy=vertical?40:0;
 }else{
   const [cx,cy,w,h]=[[1102,465,1672,940],[1238,170,666,374],[873,680,654,491],[776,727,650,319]][angle];
   z=Math.max(W/1672,H/940,angle?(vertical?W/(angle===1?334:angle===2?447:431):Math.min(W/w,H/h)):0);
   ox=Math.min(0,Math.max(W-1672*z,W*(angle===0&&vertical?.46:.5)-cx*z));
   oy=Math.min(0,Math.max(H-940*z,H*.485-cy*z));
   if(angle===0&&vertical){
     z=Math.min(W/706,(H-73)/940);
     z=Math.max(W/1672,z);ox=Math.max(W-1672*z,Math.min(0,W*.5-1025*z));
     oy=Math.max(0,H-940*z-Math.min(60,H*.068));
   }
 }
 let bx=ox+1238*z,by=oy+164*z;
 art={W,H,z,ox,oy,bx,by,hh,vertical};
 for(const [id,x,y,w,h] of placements){
   const el=$(id),px=ox+x*z,py=oy+y*z;
   el.hidden=px<9||px>W-7||py<8||py>hh-10||(!wide&&!vertical&&px<W*.48&&py>H*.29);
   el.style.cssText='left:'+px+'px;top:'+py+'px;width:'+w*z+'px;height:'+h*z+'px';
 }
}
function look(i){
 if(!voyage&&(wide||i>=0))tideFx('scope');wide=i>=0;angle=wide?i:0;
 $('bay').classList.toggle('watch',wide);$('whole').setAttribute('aria-pressed',String(wide));
 $('stats').hidden=wide;$('angles').hidden=!wide;
 buttons.forEach((v,j)=>v.setAttribute('aria-pressed',String(j===angle)));
 fitBay();redraw();
}
buttons.forEach((button,j)=>button.onclick=()=>look(j===4?-1:j));
$('whole').onclick=()=>look(wide?-1:0);
function enterBay(lastPage=false){profile=2;room('i'+port);if(!quiet)tideFx('dock');
 if(lastPage)profile=0;view=4;summit.toggle(port===1);dial.toggle(port===2);promontory.toggle(port===3);islandOfLuck.toggle(port===4);voyage={start:performance.now()};origin=anim;lit=false;backing=null;
 $('app').classList.add('dock','sailing');$('sea').inert=$('mapControls').inert=true;
 $('bay').hidden=false;$('stats').style.opacity='';for(const el of $('stats').children)el.style.opacity=el.style.transform='';$('title').textContent=data[port][0];$('iris').hidden=false;
 $('stats').inert=true;look(-1);setProfile(profile);hover=-1;
 if(quiet)finishBay();redraw();
}
function finishBay(){
 voyage=null;$('iris').hidden=true;$('app').classList.remove('sailing');$('stats').inert=false;
 for(const el of $('stats').children)el.style.opacity=el.style.transform='';
 digits(1);voyageBook.remember();voyageBook.nav();
 redraw();
}
function exitBay(){sails.clearHint();room('sea');if(!quiet)tideFx('wake');
 voyage=null;backing=null;view=2;wide=false;islandOfLuck.toggle(false);promontory.toggle(false);dial.toggle(false);summit.toggle(false);$('iris').hidden=$('bay').hidden=true;
 $('app').classList.remove('dock','sailing');$('title').textContent='Бухта чудаков';$('sea').inert=$('mapControls').inert=false;
 refresh();layout();pins[port].focus({preventScroll:true});redraw();
}
function chartHome(){
 if(wide){look(-1);return}
 if(quiet||voyage||backing){exitBay();return}
 backing={start:performance.now()};$('app').classList.add('sailing');$('stats').inert=true;$('iris').hidden=false;redraw()
}
$('leave').onclick=chartHome;$('onward').onclick=()=>{exitBay();go(target())};
function trigger(i,direction){
 if(voyage||backing)return;
 seaRoom.cue(i,anim-origin,quiet,direction);
 tideFx('beacon'+i);redraw();
}
for(const [id,i] of [['wish',0],['pines',1],['decks',3]])$(id).onclick=()=>trigger(i);
for(const [id,n] of [['lens',2],['fireplace',4]]){
 const el=$(id);
 el.onpointerdown=e=>{
 if(voyage||backing||!e.isPrimary||e.button!==0)return;
 drag={id:e.pointerId,x:e.clientX,phase:seaRoom.phase};el.setPointerCapture(e.pointerId);
 };
 el.onpointermove=e=>{if(n===2&&drag?.id===e.pointerId){
   const dx=e.clientX-drag.x;
   if(Math.abs(dx)>3){tideFx('turn');seaRoom.phase=drag.phase+dx*6.28318/Math.min(620,.85*innerWidth);redraw()}
 }};
 el.onpointerup=e=>{
   if(drag?.id!==e.pointerId)return;
   const dx=e.clientX-drag.x;drag=null;
   if(n===4||Math.abs(dx)<5)trigger(n,dx>8?1:-1);
 };
 el.onclick=e=>{if(e.detail===0)trigger(n,-1)};
 el.onlostpointercapture=el.onpointercancel=()=>{drag=null};
}
function sweepToLight(u){
 const {W,H,bx,by,z}=art;
 const r=$('paper').getBoundingClientRect(),px=port===4?907:port===3?390:port===2?1296:358,py=port===4?520:port===3?600:port===2?210:154,rx=r.left+px*scale,ry=r.top+py*scale;
 const phase=smooth(u/.591),x=rx+(bx-rx)*phase,y=ry+(by-ry)*phase;
 // The lanterns have different sizes on the chart and at the shore.
 // Register their light centres and match the apparent aperture first.
 const size=scale*Math.pow(Math.max(.93,z*3.52)/scale,phase);
 ic.clearRect(0,0,W,H);
 if(u>=1.006)return;
 ic.save();
 ic.fillStyle='#061728';ic.fillRect(0,0,W,H);
 ic.translate(x,y);ic.rotate(-.038*Math.sin(Math.PI*phase));ic.scale(size,size);ic.translate(-px,-py);
 ic.drawImage($('water'),0,0,1672,940);ic.restore();
 const glow=Math.sin(Math.PI*smooth((u-.29)/.677))**2;
 const reveal=smooth((u-.455)/.526),aspect=port===4?1.48:port===3?1.18:port===2?1.024:1.62;
 // The light spreads from the Fresnel room across the ink. Everything
 // behind the advancing edge belongs to one scene, including the tower.
 if(reveal>0){
   const far=Math.hypot(Math.max(W-bx,bx)/aspect,Math.max(H-by,by));
   let radius=1+far*reveal*1.72;
   ic.save();ic.globalCompositeOperation='destination-out';ic.translate(bx,by);ic.scale(aspect,1);
   const iris=ic.createRadialGradient(0,0,0,0,0,radius);
   iris.addColorStop(0,'#000');iris.addColorStop(.59,'#000');iris.addColorStop(.8,'#0008');iris.addColorStop(1,'#0000');
   ic.fillStyle=iris;ic.fillRect(-W,-H,2*W,2*H);ic.restore();
 }
 if(glow>.0001){
   ic.save();ic.globalCompositeOperation='screen';ic.translate(x,y);ic.scale(aspect,1);
   const light=ic.createRadialGradient(0,0,0,0,0,Math.max(W,H)*(.24+.54*glow));
   light.addColorStop(0,'#fffada');light.addColorStop(.098,'#fff3c8ef');light.addColorStop(.27,'#ffd58290');light.addColorStop(.74,'#ffb03d20');light.addColorStop(1,'#f8934200');
   ic.globalAlpha=glow*.91;ic.fillStyle=light;ic.fillRect(-W,-H,2*W,2*H);
   ic.scale(1,.106);ic.globalAlpha=glow*.74;ic.fillRect(-W,-H*10,2*W,20*H);ic.restore();
 }
}
const highSky=document.createElement('canvas'),closePlate=document.createElement('canvas'),closeC=closePlate.getContext('2d',{alpha:false});
function harbour(now,t){
 if(port===4){islandOfLuck.render(now,t-origin);return}
 if(port===3){promontory.render(now,t-origin);return}
 if(port===2){dial.render(now,t-origin);return}
 if(port===1){summit.render(now,t-origin);return}
 let {W,H,z,ox,oy,bx,by,hh,vertical}=art;
 let k=quiet||!voyage?9:Math.max(0,(now-voyage.start)/1000);
 let age=t-origin;
 mc.fillStyle='#05152b';mc.fillRect(0,0,W,H);
 mc.save();mc.beginPath();mc.rect(0,0,W,hh);mc.clip();
 if(wide&&(angle>0||vertical)&&seaRoom.readyNow){
   if(closePlate.width!==mist.width||closePlate.height!==mist.height){closePlate.width=mist.width;closePlate.height=mist.height}
   closeC.fillStyle='#05152b';closeC.fillRect(0,0,closePlate.width,closePlate.height);
   mc.drawImage(seaRoom.draw(age,[-ox/z,-oy/z,W/z,H/z],closeC),0,0,W,H);
 }else{
   let push=voyage&&!quiet?.184*(1.-smooth((k-.38)/1.44)):0;
   if(push){mc.translate(bx,by);mc.scale(1+push,1+push);mc.translate(-bx,-by)}
   mc.drawImage(seaRoom.draw(age),ox,oy,1672*z,940*z);
 }
 mc.restore();
 if(vertical&&wide&&!angle){
   const cap=oy+Math.min(32,z*43),seaEdge=oy+940*z;
   mc.save();
   if(cap>0&&!seaRoom.readyNow){
    // Use the unoccluded star field left of the Moon for the extra sky.
    const stars=$('base'),targetH=Math.min(cap,W*.78);
    const layer=highSky;let p=layer.getContext('2d');
    if(layer.width!==W||layer.height!==Math.ceil(targetH)){
      layer.width=W;layer.height=Math.ceil(targetH);
      p.drawImage(stars,5,0,499,Math.max(28,targetH/W*319),0,0,W,targetH);
      let a=p.createLinearGradient(0,0,0,targetH);
      a.addColorStop(0,'#05152b');a.addColorStop(.48,'#04112e23');a.addColorStop(1,'#03122a99');
      p.fillStyle=a;p.fillRect(0,0,W,targetH);
      let m=p.createLinearGradient(0,0,0,targetH);m.addColorStop(0,'#000');m.addColorStop(1-(cap-oy)/targetH,'#000');m.addColorStop(1,'#0000');
      p.globalCompositeOperation='destination-in';p.fillStyle=m;p.fillRect(0,0,W,targetH);p.globalCompositeOperation='source-over';
    }
    mc.drawImage(layer,0,cap-targetH,W,targetH);
   }
   const shade=mc.createLinearGradient(0,seaEdge-53,0,seaEdge);
   shade.addColorStop(0,'#05152b00');shade.addColorStop(1,'#05152b');
   mc.fillStyle=shade;mc.fillRect(0,seaEdge-53,W,54);mc.restore();
 }
 if(!wide&&ox>1){
   let m=mc.createLinearGradient(ox-1,0,ox+220,0);m.addColorStop(0,'#05152b');m.addColorStop(1,'#05152b00');mc.fillStyle=m;mc.fillRect(0,0,ox+220,H);
 }
 if(vertical&&!wide){
   let fog=mc.createLinearGradient(0,29,0,58);fog.addColorStop(0,'#040f24');fog.addColorStop(1,'#040f2400');mc.fillStyle=fog;mc.fillRect(0,0,W,59);
   let m=mc.createLinearGradient(0,hh-44,0,hh);m.addColorStop(0,'#05152b00');m.addColorStop(1,'#05152b');mc.fillStyle=m;mc.fillRect(0,hh-45,W,48);
 }
 if(backing){
   const b=quiet?1:clamp((now-backing.start)/955);
   sweepToLight(1.-b);
   for(const el of $('stats').children)el.style.opacity=1-smooth(b*2.7);
   if(b>=1)exitBay();
   return;
 }
 if(!voyage)return;
 if(k>=3.21){finishBay();return}
 $('stats').inert=k<1.53;
 Array.from($('stats').children).forEach((el,i)=>{let r=smooth((k-.96-i*.112)/.59);el.style.opacity=r;el.style.transform='translateY('+((1-r)*12)+'px)'});
 digits(1-(1-clamp((k-1.42)/1.58))**3);
 if(!lit&&k>1.3){lit=true;tideFx('ignite')}
 sweepToLight(k/1.49);
}
window.ready.then(()=>{if(view===4){storySize='';fitBay()}redraw()});
document.addEventListener('visibilitychange',()=>{if(document.hidden){fadeCues();if(audio)audio.suspend()}else if(sound&&audio)audio.resume().catch(()=>{});last=0;for(const leg of [travel,voyage,backing])if(leg)leg.previous=null;redraw()});
const summit=(()=>{
 const ids=[['crest',1135,89,181,146],['spanLight',967,676,412,112],['stream',1156,495,183,220],['shelter',1542,234,184,125],['toll',1498,530,121,192]];
 const beaconAngles=buttons.map(el=>el.textContent),passAngles=['Перевал','Вершина','Колокол','Водопад','К итогам'];
 let hits=[-100,-100,-100,-100,-100],dir=1;
 const longDay=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',timeZone:'UTC'});
 const localDay=new Intl.DateTimeFormat('ru-RU',{weekday:'long',timeZone:'UTC'});
 const clock=secs=>secs<60?'меньше минуты':Math.round(secs/60)%60?duration(Math.round(secs/60)):Math.round(secs/3600)+' ч';







 function choose(i){
  profile=i;Array.from($('selectors').children).forEach((el,j)=>el.setAttribute('aria-pressed',String(i===j)));
$('passTitle').textContent='Перевал · '+edition.label(i);['passDate','passDay','passDetail','passNote'].forEach((id,j)=>$(id).textContent=edition.pass[i][j]);








  fit();redraw();
 }
 function toggle(on){
  $('stats').style.opacity='';if(!on){mute();down=null}for(const [id]of ids)$(id).classList.remove('noted');hits.fill(-100);$('bay').classList.toggle('pass',on);
  for(const [id]of placements)$(id).hidden=on;
  $('landmarks').hidden=$('medal').hidden=!on;
  $('bay').setAttribute('aria-label',on?'Перевал. Самый активный день':'Маяк. Итоги голосовых каналов');
  $('angles').setAttribute('aria-label',on?'Ракурс перевала':'Ракурс бухты');
  buttons.forEach((v,j)=>v.textContent=(on?passAngles:beaconAngles)[j]);
  $('whole').title=on?'Рассмотреть перевал':'Рассмотреть бухту';$('whole').setAttribute('aria-label',$('whole').title);
  digits.last=null;
 }
 function fit(){
  const W=innerWidth,H=innerHeight,vertical=W<=H;
  if(!W||!H)return;
  const factor=Math.min(devicePixelRatio||1,W<700?2:1.55,2250/W,1890/H);
  for(const canvas of [mist,iris]){
   const w=Math.round(W*factor),h=Math.round(H*factor);
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   canvas.getContext('2d').setTransform(w/W,0,0,h/H,0,0);
  }
  let z,ox,oy,hh=H;
  if(!wide){
   if(vertical){
    hh=Math.max(138,$('stats').getBoundingClientRect().top+16);
    z=Math.max(W/1672,Math.min(W/680,(hh-43)/881));
    ox=Math.max(W-1672*z,Math.min(0,W*.50-1291*z));oy=hh<179?Math.max(1,Math.min(15,hh-789*z)):Math.max(0,hh-917*z);
   }else{
    z=H/940;ox=Math.min(0,W-1672*z);oy=0;
    if(W>z*1672)ox=W-z*1672;
   }
  }else if(!angle){
    z=vertical?Math.max(W/1672,Math.min(W/541,(H-112)/940)):Math.max(H/940,Math.min(W/1672,H/877));
    ox=vertical?Math.max(W-1672*z,Math.min(0,W*.5-1330*z)):W-1672*z;oy=vertical?Math.max(0,H-940*z-57):0;
  }else{
    const [cx,cy,w,h,pw]=[[0],[1283,180,836,467,585],[1480,520,594,410,336],[1124,535,742,509,372]][angle];
    z=Math.max(W/1672,H/940,vertical?W/pw:Math.min(W/w,H/h));
    ox=Math.max(W-1672*z,Math.min(0,W*.5-cx*z));oy=Math.max(H-940*z,Math.min(0,H*.48-cy*z));
  }
  art={W,H,z,ox,oy,hh,vertical,bx:ox+1133*z,by:oy+37*z};
  for(const [id,x,y,w,h] of ids){
    const el=$(id),py=oy+y*z;
    let px=ox+x*z,ww=w*z;
    if(id==='spanLight'&&!vertical&&!wide){
      const right=ox+1164*z;
      const left=Math.max(W*.43,ox+756*z);
      px=(right+left)*.5;ww=Math.max(42,right-left);
    }
    el.hidden=px<9||px>W-7||py<8||py>hh-10||(!wide&&!vertical&&px<W*.40&&py>H*.29);
    el.style.cssText='left:'+px+'px;top:'+py+'px;width:'+ww+'px;height:'+h*z+'px';
  }
 }
 function render(now,t){
  const {W,H,z,ox,oy,hh,vertical,bx,by}=art;
  const k=quiet||!voyage?9:Math.max(0,(now-voyage.start)/1000);
  mc.fillStyle='#05152b';mc.fillRect(0,0,W,H);
  mc.save();mc.beginPath();mc.rect(0,0,W,hh);mc.clip();
  const master=$('peakBase');if(master.naturalWidth){
    const push=voyage&&!quiet?.172*(1.-smooth((k-.35)/1.62)):0;
    if(push){mc.translate(bx,by);mc.scale(1+push,1+push);mc.translate(-bx,-by)}
    mc.drawImage(passEngine.draw(master,t,hits.map(a=>t-a),dir),ox,oy,z*1672,z*940);
  }
  mc.restore();
  if(vertical&&oy>0){
    if(oy>41&&master.naturalWidth){
      mc.save();
      const depth=oy+.25;
      mc.drawImage(master,0,0,491,Math.min(460,491*depth/W),0,0,W,depth);
      const veil=mc.createLinearGradient(0,0,0,depth);
      veil.addColorStop(0,'#05152b26');veil.addColorStop(.71,'#05152b80');veil.addColorStop(1,'#05152b');mc.fillStyle=veil;mc.fillRect(0,0,W,depth);mc.restore();
    }
    const g=mc.createLinearGradient(0,oy-1,0,oy+Math.min(28,z*36));g.addColorStop(0,'#05152b');g.addColorStop(1,'#05152b00');mc.fillStyle=g;mc.fillRect(0,oy-1,W,37);
  }
  if(ox>0){
    const g=mc.createLinearGradient(ox-1,0,ox+220,0);g.addColorStop(0,'#05152b');g.addColorStop(1,'#05152b00');mc.fillStyle=g;mc.fillRect(ox-1,0,221,H)
  }
  if(vertical&&(!wide||!angle)){
    const end=Math.min(hh,oy+z*940);
    const g=mc.createLinearGradient(0,end-Math.min(69,z*134),0,end);g.addColorStop(0,'#05152b00');g.addColorStop(1,'#05152b');mc.fillStyle=g;mc.fillRect(0,end-70,W,71);
  }
  if(backing||voyage)arrival(now,t,k);
 }
 let voice=null;
 function toll(){tideFx('toll')}















 function touch(i,way=1){
  if(voyage||backing||view!==4||port!==1)return;
  const age=anim-origin;
  if(!quiet&&age-hits[i]<[4.4,2.9,3.3,3.4,1.56][i])return;
  if(!quiet){hits[i]=age;if(i===4)dir=way}
  const el=$(ids[i][0]);
  if(quiet){el.classList.toggle('noted');el.onblur=()=>el.classList.remove('noted')}
  if(i===4)toll();else tideFx('pass'+i);
  redraw()
 }
 let down=null;
 ids.forEach(([id],i)=>{
    const el=$(id);
    if(i===4){
     el.onpointerdown=e=>{if(e.isPrimary&&e.button===0){down=[e.pointerId,e.clientX];el.setPointerCapture(e.pointerId)}};
     el.onpointerup=e=>{if(e.pointerId===down?.[0]){const rect=el.getBoundingClientRect();const dx=e.clientX-down[1];
       touch(4,Math.abs(dx)>5?(dx>0?-1:1):(down[1]>rect.left+rect.width/2?-1:1));down=null}};
     el.onlostpointercapture=el.onpointercancel=()=>{down=null};
     el.onclick=e=>{if(e.detail===0)touch(4)};
    }else el.onclick=()=>touch(i);
 });
 function mute(){if(voice&&audio)voice.gain.setTargetAtTime(0,audio.currentTime,.017)}
 const dissolve=document.createElement('canvas'),dc=dissolve.getContext('2d');
 let fieldKey='',clouds,alpha;
 function prepareMist(){
    const {W,H,z,bx,by}=art;
    const key=[W,H,z,bx,by].join();
    const w=336,h=Math.ceil(w*H/W);
    if(fieldKey!==key){
      dissolve.width=w;dissolve.height=h;alpha=dc.createImageData(w,h);
      fieldKey=key;clouds=new Float32Array(w*h);
      const far=Math.hypot(Math.max(W-bx,bx)*.66,Math.max(H-by,by));
      let n=0;
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const dx=(i+.5)*W/w-bx,dy=(j+.5)*H/h-by;
        const fog=Math.sin((dy+.29*dx)*.045)*.011+Math.sin(dx*.072+dy*.06)*.009+Math.cos(dy*.127-dx*.051)*.006;
        const ridge=.107*Math.sin(5.2*Math.atan2(dy,dx)+.27);
        const sweep=Math.hypot(dx*.66,dy)/far;
        clouds[n++]=Math.min(1.,Math.max(0.,sweep*(1.+ridge)+fog));
      }
    }
 }
 function passage(u){
    const {W,H,z,bx,by}=art;
    ic.clearRect(0,0,W,H);if(u>1)return;
    const rect=$('paper').getBoundingClientRect(),rx=rect.left+815*scale,ry=rect.top+59*scale;
    const ease=smooth(u/.755);
    const x=rx+(bx-rx)*ease,y=ry+(by-ry)*ease;
    const magnify=scale*Math.pow(Math.max(1.15,z*2.85/scale),ease);
    ic.save();ic.fillStyle='#061728';ic.fillRect(0,0,W,H);
    ic.translate(x,y);ic.scale(magnify,magnify);ic.translate(-815,-59);
    ic.drawImage($('water'),0,0,1672,940);ic.restore();
    // Open along the ridge and cascade toward the bridge, with a feathered
    // broken boundary. Compute arrival times once for this specific lens.
    if(u===0)prepareMist();
    if(u<.23)return;
    prepareMist();
    const edge=smooth((u-.23)/.77)*1.44-.22;
    for(let i=0;i<clouds.length;i++){
       let s=clamp(.5+(clouds[i]-edge)/.425);
       alpha.data[4*i+3]=255*s*s*(3.-2.*s);
    }
    dc.putImageData(alpha,0,0);ic.save();ic.globalCompositeOperation='destination-in';ic.drawImage(dissolve,0,0,W,H);ic.restore();
 }
 function arrival(now,t,k){
   if(backing){
     let b=quiet?1:clamp((now-backing.start)/1010);
     passage(1-b);$('stats').style.opacity=1-smooth(b*2.8);
     if(b>=1)exitBay();return;
   }
   if(!voyage)return;
   if(k>=2.89){finishBay();return}
   $('stats').inert=k<1.6;
   let j=0;for(const el of [$('selectors'),$('medal'),$('leave').parentElement]){
    const f=smooth((k-1.10-j++*.17)/.64);
    el.style.opacity=f;el.style.transform='translateY('+((1-f)*11)+'px)'
   }
   if(!lit&&k>.54){lit=true;hits[0]=t;hits[1]=t-.05;tideFx('dawn')}
   passage(k/1.82);
 }
 return {toggle,fit,choose,render,touch,mute,toll}
})();
const dial=(()=>{
 const ids=[["windDial",1101,406,132,128],["bridgeLight",1115,501,244,56],["moored",1230,307,244,99],["redSeal",854,873,246,88],["chirp",1343,678,239,272],["cogs",1550,128,172,198],["wickGlass",593,770,143,225],["brassKey",1159,863,221,90],["cutter",1119,605,168,109]];
 const angles=['Часы','Рейд','Попугай','Лампа','К итогам'];
 let hits=Array(7).fill(-100),dir=1,postscript=false;
 // The personal tracks are illustrative and labelled as such. The public hour
 // is the sum of connected person-minutes per Moscow hour, not a head count.
 const eve=edition.eve;




 const now=()=>Math.max(0,anim-origin);
 // Hours use the same local clock as the selected statistic. Interpolation
 // belongs to the scene, never to the measured (whole-hour) bucket.
 const stops=[[0,3],[5,3],[7,0],[11,1],[16,1],[20,2],[21,2],[23,3],[24,3]];
 const tour=[1,7,13,21];
 const mod=(x,n)=>(x%n+n)%n;
 const ease=x=>x*x*x*(10+x*(6*x-15));
 function sunlight(hour) {
   const h=mod(hour,24),i=stops.findIndex(([end])=>end>h);
   const [a,u]=stops[i-1],[b,v]=stops[i],q=ease(clamp((h-a)/(b-a)));
   const color=[0,0,0,0];color[u]=1-q;color[v]+=q;
   return color
 }
 const fixed=h=>({h:mod(h,12),m:0,light:sunlight(h)});
 let tourHour=null,turn={from:fixed(21),to:fixed(21),start:-100,duration:1,dh:0,dm:0};
 function pose(t){
   const {from,to,dh,dm,winding,start,duration}=turn;
   // Once motion is disabled, keep the selected result even after resume.
   if(quiet&&t<start+duration)turn.start=t-duration-1;
   const q=quiet?1:clamp((t-start)/duration);
   if(q>=1)return to;
   if(q<=0)return from;
   const v=ease(q);
   const h=from.h+dh*v+(winding?.036*Math.sin(v*Math.PI*2):0);
   return {h:mod(h,12),m:mod(from.m+dm*v,60),light:from.light.map((x,i)=>x+(to.light[i]-x)*v)}
 }
 function aim(hour,enter=false,wind=false){
   const t=now();
   const to=fixed(hour),from=quiet?to:enter?fixed(hour-1):pose(t);
   let dh=mod(to.h-from.h+6,12)-6;
   if(Math.abs(dh+6)<1e-8&&hour>=12)dh=6;
   const direction=wind||dh>=0?1:-1;
   let dm=direction>0?60-from.m:-from.m;
   if(Math.abs(dm)<8)dm+=direction*60;
   const duration=wind?1.62:enter?1.44:1.75+Math.abs(dh)*.081;
   // Changing direction mid-flight starts from this exact exposure and
   // both current hand angles, including when a winding is interrupted.
   turn={from,to,dh,dm,winding:wind,start:quiet?t-duration:t+(enter?.74:0),duration}
 }
 // Record unwrapped tooth travel, independently of the clock angles. Both
 // wheels share one drive. A new press never snaps a half-turned wheel home.
 let drive={origin:0,target:0,at:0,span:1};
 function position(t){
   if(quiet){drive.origin=drive.target;return drive.target}
   return coveTrain.sample(drive,t)
 }
 function advance(t,steps,span){
   if(quiet)return;
   drive=coveTrain.motion(position(t),t,steps,span);
   hits[5]=t
 }
 function hands(t){const {h,m}=pose(t);return [h,m]}
 function labelDial(){
   const pivot=$('windDial');
   pivot.title=wide?'Сменить время суток':'Завести часы';
   pivot.setAttribute('aria-label',pivot.title)
 }
 const footnotes=['По Москве · '+edition.range,'По Москве · '+edition.year,...eve.map(x=>x.ps)];
 // Stack alternatives in the same intrinsic grid cell. Only one goes to
 // speech, selection or paint. Font, orientation and width can all change.
 function line(id,variants,active){
   const el=$(id);
   el.replaceChildren(...variants.map((copy,i)=>{
     const item=document.createElement('span');
     item.textContent=copy;
     if(i!==active){item.style.visibility='hidden';item.inert=true;item.setAttribute('aria-hidden','true')}
     return item
   }))
 }
 function note(){
   line('passNote',footnotes,postscript?2+profile:0);
   $('redSeal').setAttribute('aria-pressed',String(postscript))
 }
 function choose(i){
   const starting=!!voyage;
   profile=i;tourHour=null;postscript=false;
   for(const [j,el] of [...$('selectors').children].entries())el.setAttribute('aria-pressed',String(i===j));
   const summary=eve[i];
$('passTitle').textContent='Часовая бухта · '+edition.label(i);
   $('passDate').textContent=summary.none?'—':String(summary.hour).padStart(2,'0')+':00';line('passDay',eve.map(x=>x.lead),i);
   line('passDetail',eve.map(x=>x.text),i);
   note();aim(summary.hour,starting);if(!starting){advance(now(),3,turn.duration)}
   fit();redraw()
 }
 function toggle(on){
   $('clockSpots').hidden=!on;$('bay').classList.toggle('dial',on);postscript=false;
   for(const [id]of ids)$(id).classList.remove('noted');
   tourHour=null;if(!on)return;
   hits.fill(-100);dir=1;drive={origin:0,target:0,at:0,span:1};
   $('bay').classList.add('pass');
   for(const [id]of placements)$(id).hidden=true;
   $('medal').hidden=false;
   $('bay').setAttribute('aria-label','Часовая бухта. Время в голосе');
   $('angles').setAttribute('aria-label','Что рассмотреть в часах');
   buttons.forEach((v,j)=>v.textContent=angles[j]);
   $('whole').title='Рассмотреть часы';$('whole').setAttribute('aria-label',$('whole').title)
 }
 function fit(){
  if(!wide&&tourHour!==null){tourHour=null;aim(eve[profile].hour)}
  labelDial();
  const W=innerWidth,H=innerHeight,vertical=W<=H;
  if(!W||!H)return;
  const factor=Math.min(devicePixelRatio||1,W<700?2:1.55,2250/W,1890/H);
  for(const canvas of [mist,iris]){
   const w=Math.round(W*factor),h=Math.round(H*factor);
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   canvas.getContext('2d').setTransform(w/W,0,0,h/H,0,0);
  }
  let z,ox,oy,hh=H;
  if(!wide){
   if(vertical){
    hh=Math.max(109,$('stats').getBoundingClientRect().top+14);
    z=Math.max(W/1672,Math.min(W/860,(hh-38)/940));
    ox=Math.max(W-1672*z,Math.min(0,W*.50-(W/z>=1050?1028:1108)*z));
    oy=Math.max(0,(hh-940*z)*.715)
   }else{
    z=Math.min(H/940,W/1400);ox=W-1672*z;oy=(H-z*940)*.5
   }
  }else if(!angle){
    z=vertical?Math.max(W/1672,Math.min(W/1010,(H-107)/940)):Math.min(H/940,W/1146);
    ox=vertical?Math.max(W-1672*z,Math.min(0,W*.5-1082*z)):W-1672*z;oy=(H-z*940)*.5;
  }else{
    const [cx,cy,w,h,pw]=[[0],[1214,280,716,370,446],[1354,671,710,462,407],[701,696,930,515,421]][angle];
    z=Math.max(W/1672,H/940,vertical?W/pw:Math.min(W/w,H/h));
    ox=Math.max(W-1672*z,Math.min(0,W*.5-cx*z));oy=Math.max(H-940*z,Math.min(0,H*.48-cy*z));
  }
  art={W,H,z,ox,oy,hh,vertical,bx:ox+1101*z,by:oy+404*z};
  for(let [id,x,y,w,h] of ids){
    let el=$(id),px=ox+x*z,py=oy+y*z,ww=w*z,he=h*z;
    let left=0,right=W;
    if(id==='moored'&&wide&&angle===1)ww=350*z;
    if(!vertical&&!wide&&py>H*.27){const rect=$('stats').getBoundingClientRect();if(py<rect.bottom-6)left=Math.max(0,rect.right-10)}
    const l=Math.max(left,px-ww*.5),r=Math.min(right,px+ww*.5);
    el.hidden=r-l<13||py<8||py>hh-5||(!wide&&!vertical&&px<left-10);
    el.style.cssText='left:'+(l+r)*.5+'px;top:'+py+'px;width:'+Math.max(0,r-l)+'px;height:'+he+'px';
  }
 }
 function render(nowMS,t){
  const {W,H,z,ox,oy,hh,vertical,bx,by}=art;
  const k=quiet||!voyage?9:Math.max(0,(nowMS-voyage.start)/1000);
  mc.fillStyle='#061329';mc.fillRect(0,0,W,H);
  mc.save();mc.beginPath();mc.rect(0,0,W,hh);mc.clip();
  const master=$('coveBase');if(sails.offload(2)||master.naturalWidth&&$('coveBackground').naturalWidth&&$('coveClear').naturalWidth&&$('coveNoon').naturalWidth){
    const push=voyage&&!quiet?.196*(1.-smooth((k-.47)/1.999)):0;
    if(push){mc.translate(bx,by);mc.scale(1+push,1+push);mc.translate(-bx,-by)}
    const ages=hits.map(a=>t-a);
    const {h,m,light}=pose(t);
    const boat=coveFleet.course(t),spot=$('cutter');spot.style.left=(ox+boat[0]*z)+'px';spot.style.top=(oy+(boat[1]-33*boat[2])*z)+'px';spot.style.width=Math.max(38,z*78*boat[2])+'px';spot.style.height=Math.max(36,z*84*boat[2])+'px';
    mc.drawImage(coveEngine.draw(master,Math.max(0,t),ages,dir,h,m,light,false,position(t)),ox,oy,z*1672,z*940);
  }
  mc.restore();
  if(ox>0){
    const g=mc.createLinearGradient(ox-1,0,ox+220,0);g.addColorStop(0,'#061329');g.addColorStop(1,'#06132900');mc.fillStyle=g;mc.fillRect(ox-1,0,221,H)
  }
  if(oy>0||vertical&&(!wide||!angle)){
    let g=mc.createLinearGradient(0,oy-1,0,oy+15);g.addColorStop(0,'#061329');g.addColorStop(1,'#06132900');mc.fillStyle=g;mc.fillRect(0,oy-1,W,17);
    const edge=oy+940*z,v=mc.createLinearGradient(0,edge-16,0,edge);v.addColorStop(0,'#06132900');v.addColorStop(1,'#061329');mc.fillStyle=v;mc.fillRect(0,edge-19,W,21);
  }
  if(backing){
    const b=quiet?1:clamp((nowMS-backing.start)/1010);
    sweepToLight(1-b);$('stats').style.opacity=1-smooth(b*2.8);
    if(b>=1)exitBay();return
  }
  if(!voyage)return;
  if(k>=2.89){finishBay();return}
  $('stats').inert=k<1.6;
  let j=0;for(const el of [$('selectors'),$('medal'),$('leave').parentElement]){
    const f=smooth((k-1.10-j++*.17)/.64);
    el.style.opacity=f;el.style.transform='translateY('+((1-f)*11)+'px)'
  }
  if(!lit&&k>.92){lit=true;hits[1]=t;advance(t,2,1.31);cue(0)}
  sweepToLight(k/1.76)
 }
 function cue(i){tideFx('dial'+i)}



























 function touch(index,way=1){
   if(voyage||backing||view!==4||port!==2)return;
   const age=now(),i=index===8?2:index===7?0:index;
   if(index===0&&wide){
     const current=tourHour??eve[profile].hour;
     tourHour=tour.find(hour=>hour>current)??tour[0];
     aim(tourHour);
     if(!quiet){if(age-hits[5]>.4)cue(5);advance(age,3,turn.duration)}
     redraw();return
   }
   if(!quiet&&age-hits[i]<[1.88,2.91,2.38,1.26,.91,1.26,1.72][i])return;
   if(!quiet){
     hits[i]=age;
     if(i===4)dir=way;
     if(i===5)advance(age,2,1.12);
     if(i===0){advance(age,4,1.62);aim(tourHour??eve[profile].hour,false,true)}
   }
   if(i===3){postscript=!postscript;note();fit()}
   const el=$(ids[index][0]);
   if(quiet){el.classList.toggle('noted');el.onblur=()=>el.classList.remove('noted')}
   cue(index);redraw()
 }
 ids.forEach(([id],i)=>{
    const el=$(id);
    el.onclick=e=>{const r=el.getBoundingClientRect();touch(i,e.detail&&e.clientX>r.left+r.width*.5?-1:1)};
 });
 return {toggle,fit,choose,render,touch,hands,cue,pose,sunlight,position}
})();
const promontory=(()=>{
 const places=[
  [1292,585,455,574],[563,565,371,188],[536,354,280,213],[1472,212,142,238],[1207,151,257,209],
  [806,746,271,141],[985,638,138,246],[1068,859,165,89],[1057,337,157,200],[559,766,113,80]
 ];
 const views=['Мыс','Бочка','Бриг','Вышка','К итогам'];
 const hits=Array(8).fill(-100);
 const now=()=>Math.max(0,anim-origin);
 // Individual fixtures never stand in for the account of the person reviewing the art.
 const cards=edition.cape;





 function toggle(on){
   $('capeSpots').hidden=!on;$('bay').classList.toggle('cape',on);
   hits.fill(-100);sailingIn=false;
   for(let j=0;j<places.length;j++)$('find'+j).classList.remove('noted');
   if(!on)return;
   $('bay').classList.add('pass');
   for(const [id]of placements)$(id).hidden=true;
   $('medal').hidden=false;
   $('bay').setAttribute('aria-label','Гусиный мыс. Поимки гусей');
   $('angles').setAttribute('aria-label','Что рассмотреть на мысе');
   buttons.forEach((v,j)=>v.textContent=views[j]);
   $('whole').title='Рассмотреть мыс';$('whole').setAttribute('aria-label',$('whole').title)
 }
 function choose(i){
   const initial=!!voyage;
   profile=i;
   for(const [j,el] of [...$('selectors').children].entries())el.setAttribute('aria-pressed',String(i===j));
$('passTitle').textContent='Гусиный мыс · '+edition.label(i);
   $('passDate').textContent=cards[i][0];
   for(const [j,id] of ['passDay','passDetail','passNote'].entries()){
     $(id).replaceChildren(...cards.map((row,k)=>{
       const item=document.createElement('span');
       item.textContent=row[j+1];
       if(i!==k){item.inert=true;item.style.visibility='hidden';item.setAttribute('aria-hidden','true')}
       return item
     }))
   }
   if(!initial&&!quiet){hits[7]=now();cue(7)}
   fit();redraw()
 }
 function fit(){
  const W=innerWidth,H=innerHeight,vertical=W<=H;
  if(!W||!H)return;
  const factor=Math.min(devicePixelRatio||1,W<700?2:1.55,2250/W,1890/H);
  for(const canvas of [mist,iris]){
   const w=Math.round(W*factor),h=Math.round(H*factor);
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   canvas.getContext('2d').setTransform(w/W,0,0,h/H,0,0);
  }
  let z,ox,oy,hh=H;
  const box=$('stats').getBoundingClientRect();
  const spare=box.left+Math.min(324,box.width)+15;
  if(!wide){
    hh=vertical?Math.max(94,box.top+14):H;
    const near=vertical&&(hh-58)*.997>W;
    z=vertical?Math.max(W/1672,Math.min(W/(near?942:1250),(hh-48)/940)):Math.min((H-50)/940,W/1825,(W-spare)/1250);
    ox=vertical?Math.min(0,Math.max(W-1672*z,W*.5-(near?1150:994)*z)):W-z*1672;
    oy=vertical?Math.max(0, Math.min(hh-940*z, Math.max(46,(hh-z*940)*.618))):Math.max((H-940*z)*.5,Math.min(44,59-22*z));
  }else if(!angle){
    z=vertical?Math.min(W/1248,(H-124)/940):Math.min((H-82)/940,W/1672);
    ox=vertical?Math.max(W-1672*z,Math.min(0,W*.5-997*z)):(W-1672*z)*.5;
    oy=(H-z*940)*.5;
  }else{
    const [cx,cy,w,h,pw]=[[0],[1266,501,826,571,525],[574,392,812,472,448],[1124,258,854,416,473]][angle];
    z=vertical?Math.min(W/pw,(H-81)/h):Math.min(W/w,(H-40)/h);
    ox=Math.max(W-1672*z,Math.min(0,W*.5-cx*z));
    if(z*1672<W)ox=(W-z*1672)*.5;
    oy=Math.min(0,Math.max(H-940*z,H*.48-cy*z));
    if(vertical&&angle===2&&oy+cy*z<H*.36)oy=H*.42-cy*z;
    if(angle===3)oy=vertical?Math.max(32, Math.min(H*.12, (H-600*z)*.43)):Math.max(42-33*z,oy);
  }
  art={W,H,z,ox,oy,hh,vertical,bx:ox+1044*z,by:oy+297*z,spare};
  for(let j=0;j<places.length;j++){
    const [x,y,w,h]=places[j],el=$('find'+j),px=ox+x*z,py=oy+y*z;
    let left=0,right=W,minY=0,maxY=hh;
    if(!vertical&&!wide&&py>box.top-7&&py<box.bottom+7)left=spare-9;
    if(!wide&&vertical)maxY=box.top-4;
    if(wide)maxY=$('angles').getBoundingClientRect().top-4;
    const l=Math.max(left,px-w*z*.5),r=Math.min(right,px+w*z*.5),u=Math.max(minY,py-h*z*.5),b=Math.min(maxY,py+h*z*.5);
    el.hidden=r-l<13||b-u<13||px<left-10||py>maxY+10||px>right+20||py<0;
    el.style.cssText='left:'+(l+r)*.5+'px;top:'+(u+b)*.5+'px;width:'+Math.max(0,r-l)+'px;height:'+Math.max(0,b-u)+'px';
  }
 }
 function render(nowMS,t){
   const {W,H,z,ox,oy,hh,vertical,bx,by,spare}=art;
   const k=quiet||!voyage?9:Math.max(0,(nowMS-voyage.start)/1000);
   mc.fillStyle='#061329';mc.fillRect(0,0,W,H);
   mc.save();mc.beginPath();mc.rect(0,0,W,hh);mc.clip();
   const push=voyage&&!quiet?.244*(1.-smooth((k-.47)/1.999)):0;
   if(push){mc.translate(bx,by);mc.scale(1+push,1+push);mc.translate(-bx,-by)}
   const ages=hits.map(a=>quiet?99:t-a);
   if(ages[6]>=1.16&&ages[6]<4.11&&ages[0]>3.005)ages[0]=ages[6]-1.16;
   const src=capeEngine.draw(Math.max(0,t),ages,k);
   mc.drawImage(src,ox,oy,z*1672,z*940);
   mc.restore();
   if(ox>0){
     let a=mc.createLinearGradient(ox-1,0,ox+72,0);a.addColorStop(0,'#061329');a.addColorStop(1,'#06132900');
     mc.fillStyle=a;mc.fillRect(ox-1,0,73,H);
     if(ox+1672*z<W-.5){const r=ox+1672*z;let e=mc.createLinearGradient(r-24,0,r,0);e.addColorStop(1,'#061329');e.addColorStop(0,'#06132900');mc.fillStyle=e;mc.fillRect(r-25,0,27,H)}
   }
   if(!vertical&&!wide){
     const shade=mc.createLinearGradient(0,0,Math.max(W*.349,spare+60),0);
     shade.addColorStop(0,'#04112791');shade.addColorStop(.51,'#071632c2');shade.addColorStop(.745,'#0716329b');shade.addColorStop(1,'#07163200');
     mc.fillStyle=shade;mc.fillRect(0,0,Math.max(W*.35,spare+62),H)
   }
   if(oy>0){
    let g=mc.createLinearGradient(0,oy-1,0,oy+(vertical?15:23));g.addColorStop(0,'#061329');g.addColorStop(.51,'#06132977');g.addColorStop(1,'#06132900');mc.fillStyle=g;mc.fillRect(0,oy-1,W,25);
   }
   const edge=oy+940*z;
   if(edge<=H+.5){
    const v=mc.createLinearGradient(0,edge-(vertical?23:34),0,edge);v.addColorStop(0,'#06132900');v.addColorStop(1,'#061329');mc.fillStyle=v;mc.fillRect(0,edge-38,W,42)
   }
   if(backing){
     const b=quiet?1:clamp((nowMS-backing.start)/1010);
     sweepToLight(1-b);$('stats').style.opacity=1-smooth(b*2.8);
     if(b>=1)exitBay();return
   }
   if(!voyage)return;
   if(k>=2.89){finishBay();return}
   $('stats').inert=k<1.6;
   let j=0;for(const el of [$('selectors'),$('medal'),$('leave').parentElement]){
    const f=smooth((k-1.10-j++*.17)/.64);
    el.style.opacity=f;el.style.transform='translateY('+((1-f)*11)+'px)'
   }
   if(!lit&&k>.92){lit=true;hits[4]=t;cue(4)}
   sweepToLight(k/1.76)
 }
// Short, quiet Foley cues. No time-based callbacks, including on an offline mix.
 function cue(i){tideFx('cape'+i)}


































 function touch(index){
   if(voyage||backing||view!==4||port!==3)return;
   const t=now(),i=index===8?4:index===9?7:index;
   if(!quiet&&t-hits[i]<[2.956,3.10,2.38,1.255,2.16,2.184,4.223,1.39][i])return;
   if((i===0||i===6)&&!quiet&&(t-hits[0]<2.96||t-hits[6]<4.17))return;
   const el=$('find'+index);
   if(quiet||(!capeEngine.check().ready&&[1,3,4,6,7].includes(i))){el.classList.toggle('noted');el.onblur=()=>el.classList.remove('noted')}
   if(!quiet){hits[i]=t;if(i===6){hits[0]=t+1.16}}
   cue(index);redraw()
 }
 places.forEach((p,i)=>{$('find'+i).onclick=()=>touch(i)});
 return {toggle,fit,choose,render,touch,cue};
})();
const islandOfLuck=(()=>{
 const places=[
   [1344,588,588,215],[1155,372,208,156],[960,804,1185,205],[792,135,364,143],[1340,272,151,117],[517,504,145,116],
   [625,644,572,112],[1135,193,288,142]
 ];
 const views=['Остров','Кит','Клад','Бриг','К итогам'];
 const hits=Array(6).fill(-100);
 let pending=false;
 const now=()=>Math.max(0,anim-origin);
 // Individual fixtures never stand in for the account of the person reviewing the art.
 const cards=edition.luck;




 function toggle(on){
   $('luckSpots').hidden=!on;$('bay').classList.toggle('luck',on);
   hits.fill(-100);pending=on&&!quiet;if(!on)luckSound.mute();
   for(let j=0;j<places.length;j++)$('lucky'+j).classList.remove('noted');
   if(!on)return;
   $('bay').classList.add('pass');
   for(const [id]of placements)$(id).hidden=true;
   $('medal').hidden=false;
   $('bay').setAttribute('aria-label','Остров удачи. Колесо и джекпоты');
   $('angles').setAttribute('aria-label','Что рассмотреть на острове');
   buttons.forEach((v,j)=>v.textContent=views[j]);
   $('whole').title='Рассмотреть остров';$('whole').setAttribute('aria-label',$('whole').title)
 }
 function choose(i){
   const initial=!!voyage;
   profile=i;
   for(const [j,el] of [...$('selectors').children].entries())el.setAttribute('aria-pressed',String(i===j));
$('passTitle').textContent='Остров удачи · '+edition.label(i);
   $('passDate').textContent=cards[i][0];
   for(const [j,id] of ['passDay','passDetail','passNote'].entries()){
     $(id).replaceChildren(...cards.map((row,k)=>{
       const item=document.createElement('span');
       item.textContent=row[j+1];
       if(i!==k){item.inert=true;item.style.visibility='hidden';item.setAttribute('aria-hidden','true')}
       return item
     }))
   }
   if(!initial&&!quiet){hits[1]=hits[3]=now();cue(1)}
   fit();redraw()
 }
 function fit(){
  const W=innerWidth,H=innerHeight,vertical=W<=H;
  if(!W||!H)return;
  const factor=Math.min(devicePixelRatio||1,W<700?2:1.55,2250/W,1890/H);
  for(const canvas of [mist,iris]){
   const w=Math.round(W*factor),h=Math.round(H*factor);
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   canvas.getContext('2d').setTransform(w/W,0,0,h/H,0,0);
  }
  let z,ox,oy,hh=H;
  const box=$('stats').getBoundingClientRect();
  const spare=box.left+Math.min(324,box.width)+15;
  if(!wide){
    hh=vertical?Math.max(94,box.top+14):H;

    z=vertical?Math.max(W/1672,Math.min(W/1258,(hh-48)/940)):Math.min((H-50)/940,W/1820,(W-spare)/1250);
    ox=vertical?Math.min(0,Math.max(W-1672*z,W*.5-1043*z)):W-z*1672;
    oy=vertical?Math.max(0, Math.min(hh-940*z, Math.max(46,(hh-z*940)*.618))):Math.max((H-940*z)*.5,Math.min(44,59-22*z));
  }else if(!angle){
    z=vertical?Math.min(W/1289,(H-124)/940):Math.min((H-82)/940,W/1672);
    ox=vertical?Math.max(W-1672*z,Math.min(0,W*.5-1040*z)):(W-1672*z)*.5;
    oy=(H-z*940)*.5;
  }else{
    const [cx,cy,w,h,pw]=[[0],[1297,505,842,644,586],[1148,306,701,505,503],[592,456,622,515,450]][angle];
    z=vertical?Math.min(W/pw,(H-81)/h):Math.min(W/w,(H-40)/h);
    ox=Math.max(W-1672*z,Math.min(0,W*.5-cx*z));
    if(z*1672<W)ox=(W-z*1672)*.5;
    oy=Math.min(0,Math.max(H-940*z,H*.48-cy*z));
    if(vertical&&angle===3&&oy+cy*z<H*.36)oy=H*.45-cy*z;
    if(angle===2)oy=vertical?Math.max(28,Math.min(H*.12,(H-575*z)*.43)):Math.max(32-56*z,oy);
    if(angle===1){
      ox=Math.max(W-1672*z,Math.min(0,W*.5-(vertical?1371:1294)*z));
      if(vertical)oy=Math.min(H-835*z,Math.max(0,H*.46-cy*z));
    }
  }
  art={W,H,z,ox,oy,hh,vertical,bx:ox+1151*z,by:oy+362*z,spare};
  for(let j=0;j<places.length;j++){
    const [x,y,w,h]=places[j],el=$('lucky'+j),px=ox+x*z,py=oy+y*z;
    let left=0,right=W,minY=0,maxY=hh;
    if(!vertical&&!wide&&py>box.top-7&&py<box.bottom+7)left=spare-9;
    if(!wide&&vertical)maxY=box.top-4;
    if(wide)maxY=$('angles').getBoundingClientRect().top-4;
    const rw=Math.max(w*z,j===5||j===4?36:31),rh=Math.max(h*z,j===4||j===5?36:30);
    const l=Math.max(left,px-rw*.5),r=Math.min(right,px+rw*.5),u=Math.max(minY,py-rh*.5),b=Math.min(maxY,py+rh*.5);
    el.hidden=r-l<13||b-u<13||px<left-10||py>maxY+10||px>right+20||py<0;
    el.style.cssText='left:'+(l+r)*.5+'px;top:'+(u+b)*.5+'px;width:'+Math.max(0,r-l)+'px;height:'+Math.max(0,b-u)+'px';
  }
 }
 function render(nowMS,t){
   const {W,H,z,ox,oy,hh,vertical,bx,by,spare}=art;
   const k=quiet||!voyage?9:Math.max(0,(nowMS-voyage.start)/1000);
   mc.fillStyle='#061329';mc.fillRect(0,0,W,H);
   mc.save();mc.beginPath();mc.rect(0,0,W,hh);mc.clip();
   const push=voyage&&!quiet?.42*(1.-smooth((k-.53)/2.31)):0;
   if(push){mc.translate(bx,by);mc.scale(1+push,1+push);mc.translate(-bx,-by)}
   if(pending&&!lit&&!voyage&&t>=.21&&t<3.88&&hits[1]<0&&hits[3]<0&&!backing&&!quiet){
      lit=true;hits[3]=t;hits[1]=t+.41;cue(3)
   }
   if(pending&&!quiet&&t>=3.88&&t<6.95&&!backing){
      if(hits[0]<0){hits[0]=t;cue(0)}
      pending=false;
   }
   const ages=hits.map(a=>quiet?99:t-a);
   const portrait=vertical&&!quiet;
   const north=portrait?Math.max(0,Math.min(540,Math.ceil((oy+1)/z))):0;
   const south=portrait?Math.max(0,Math.min(337,Math.ceil((hh-oy-z*940+1)/z))):0;
   const src=quiet?$('turtleArt'):whaleEngine.draw(Math.max(0,t),ages,profile,north,south);
   const expanded=src?.tagName==='CANVAS'||(!quiet&&sails.offload(4));
   const density=z*940/941;
   const start=oy-(expanded?north:0)*density, end=oy+z*940+(expanded?south:0)*density;
   if(src?.naturalWidth!==0)mc.drawImage(src,ox,start,z*1672,end-start);
   mc.restore();
   if(ox>0){
     let a=mc.createLinearGradient(ox-1,0,ox+72,0);a.addColorStop(0,'#061329');a.addColorStop(1,'#06132900');
     mc.fillStyle=a;mc.fillRect(ox-1,0,73,H);
     if(ox+1672*z<W-.5){const r=ox+1672*z;let e=mc.createLinearGradient(r-24,0,r,0);e.addColorStop(1,'#061329');e.addColorStop(0,'#06132900');mc.fillStyle=e;mc.fillRect(r-25,0,27,H)}
   }
   if(!vertical&&!wide){
     const shade=mc.createLinearGradient(0,0,Math.max(W*.349,spare+60),0);
     shade.addColorStop(0,'#04112791');shade.addColorStop(.51,'#071632c2');shade.addColorStop(.745,'#0716329b');shade.addColorStop(1,'#07163200');
     mc.fillStyle=shade;mc.fillRect(0,0,Math.max(W*.35,spare+62),H)
   }
   if(start>0||portrait&&expanded){
    const y=Math.max(0,start);
    let g=mc.createLinearGradient(0,y-1,0,y+(vertical?49:23));g.addColorStop(0,'#061329');g.addColorStop(.51,'#06132977');g.addColorStop(1,'#06132900');mc.fillStyle=g;mc.fillRect(0,y-1,W,vertical?51:25);
   }
   const edge=Math.min(hh,end),fadeY=portrait&&expanded?Math.max(22,Math.min(95,edge-oy-z*770)):vertical?23:34;
   if(edge<=H+.5){
    const v=mc.createLinearGradient(0,edge-fadeY,0,edge);v.addColorStop(0,'#06132900');v.addColorStop(1,'#061329');mc.fillStyle=v;mc.fillRect(0,edge-fadeY-1,W,fadeY+3)
   }
   if(backing){
     const b=quiet?1:clamp((nowMS-backing.start)/1010);
     sweepToLight(1-b);$('stats').style.opacity=1-smooth(b*2.8);
     if(b>=1)exitBay();return
   }
   if(!voyage)return;
   if(k>=2.89){finishBay();return}
   $('stats').inert=k<1.6;
   let j=0;for(const el of [$('selectors'),$('medal'),$('leave').parentElement]){
    const f=smooth((k-1.10-j++*.17)/.64);
    el.style.opacity=f;el.style.transform='translateY('+((1-f)*11)+'px)'
   }
   if(!lit&&k>.81){lit=true;hits[3]=t;hits[1]=t+.41;cue(3)}
   sweepToLight(k/1.76)
 }

 function cue(i){tideFx('luck'+i)}
 function touch(j){
   if(voyage||backing||view!==4||port!==4)return false;
   const i=j===6?0:j===7?4:j,t=now(),el=$('lucky'+j);
   if(!quiet&&t-hits[i]<[4.34,1.59,3.55,1.71,3.55,2.55][i])return false;
   if(i===0)pending=false;
   if(quiet||!whaleEngine.check().ready){el.classList.toggle('noted');el.onblur=()=>el.classList.remove('noted')}
   if(!quiet){hits[i]=t;if(i===1)hits[3]=t}
   cue(j);redraw();return true
 }
 places.forEach((v,i)=>$('lucky'+i).onclick=()=>touch(i));
 return {toggle,choose,fit,render,touch,cue,ages:()=>hits.map(k=>now()-k)}
})();
