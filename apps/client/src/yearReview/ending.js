'use strict';
const by=id=>document.getElementById(id);
const art=[...document.querySelectorAll('img.plate')],links=[...document.querySelectorAll('nav button')];

const edition=parent.editionForFilm;
const steps=[
 ['Бухта чудаков',...edition.summary,'К причалу','Алло, Кракен!'],
 ['Бухта чудаков',...edition.pier,'К команде','У причала'],
 [edition.marker,'Спасибо, что были рядом!','','До встречи в голосе.','','Иллюминатор']
];
const entries=[
 ['Ошибка на линии','— Ты в какую ракушку говоришь?','— В левую. А что?','— Да я тебя и так слышу. Ты рядом сидишь.','Кракен подержал штекер на весу и всё-таки соединил их. Уж очень давно он не видел, чтобы на обоих концах провода так смеялись.',edition.summary[2]],
 ['Шарф на двоих','Голубой уже в третий раз ставил чайник, когда в проливе показалась лодка. Он выскочил на причал и замахал крылом.','— Вы хоть шарф взяли?','— Один!','— А второй?','— А второй мы тебе везём.',edition.pier[2]],
 ['Место у окна','Фотограф ушёл ставить таймер и велел всем замереть. На первом снимке кто-то моргнул. На втором в кадр влезло крыло. На третьем запотело стекло.','Капитан выбрал третий. На нём было видно, как с той стороны кто-то успел нарисовать сердечко.','Заглядывай в голос. Твоё место у окна.','На открытке только общие цифры сервера. Можешь сохранить её себе и сам решить, кому показать.']
];
const entry=by('entry');
function readEntry(){
 const [title,...lines]=entries[idx];
 by('entrytitle').textContent=title;
 by('entrybody').replaceChildren(...lines.map((s,i)=>{const p=document.createElement('p');p.textContent=s;if(i===lines.length-1)p.className='aside';return p}));
 entry.showModal();entry.scrollTop=0;sync()
}
by('journal').onclick=()=>{parent.tourFx('read');readEntry()};
by('shut').onclick=()=>entry.close();
entry.addEventListener('close',()=>{parent.tourFx('closeBook');sync()});

const song=by("song");
document.querySelector('footer:not(#footer)').textContent=edition.range;
 by('card').onclick=e=>{e.preventDefault();parent.saveYearCard()};
 parent.mountSpeaker(document);
 function toMap(){parent.returnChart(play)}
 by("toMap").onclick=toMap;
document.addEventListener("keydown",ev=>{if(!ev.defaultPrevented&&ev.key==='Escape'&&!entry.open&&!by("look").open){ev.preventDefault();toMap()}});
let idx=0;
function show(n){
 idx=Math.max(0,Math.min(steps.length-1,n));const [tag,title,line,sub,next,where]=steps[idx];
 document.body.dataset.index=idx;
 art.forEach((p,i)=>{p.hidden=i!==idx;links[i].setAttribute('aria-current',String(i===idx))});
 by('kicker').textContent=tag;by('kicker').title=idx===2?parent.recapInput.server:tag;by('title').textContent=title;by('line').textContent=line;by('line').hidden=!line;by('sub').textContent=sub;
 by('next').firstElementChild.textContent=next;by('where').textContent=where;if(window.lastCard!==idx){parent.tourFx('silence');window.lastCard=idx;parent.markFinal(idx)}
 const oldFocus=document.activeElement;
 by('back').hidden=false;by('back').title=idx?'Назад':'Назад · Остров удачи';by('back').setAttribute('aria-label',by('back').title);by('next').hidden=idx===2;by('card').hidden=idx!==2;
 if(oldFocus===by('card')&&idx<2)by('next').focus({preventScroll:true});
 if(oldFocus===by('next')&&idx===2)by('back').focus({preventScroll:true});
 if(window.redrawNow)window.redrawNow();if(by('look').open){const pic=by('look').querySelector('img');pic.src=art[idx].src;pic.alt=art[idx].alt}
}
function start(){show(window.initialStep)}
function move(n){if(n<0){if(!by('look').open)parent.backFromHarbour(play);return}if(n>2||idx===n)return;show(n);parent.tourFx('turn')}
function expand(){parent.tourFx("scope");by('look').showModal();dock();show(idx)}
by('expand').onclick=expand;by('exit').onclick=()=>by('look').close();by('look').querySelector('img').onclick=()=>by('look').close();
by('next').onclick=()=>move(idx+1);by('back').onclick=()=>move(idx-1);
links.forEach((b,j)=>b.onclick=()=>move(j));
window.addEventListener('keydown',e=>{
 if(e.target.closest?.('select,input')||entry.open||e.ctrlKey||e.altKey||e.metaKey||e.defaultPrevented)return;
 if(/^[123]$/.test(e.key))move(Number(e.key)-1);
 else if(e.key==='ArrowRight')move(idx+1);
 else if(e.key==='ArrowLeft')move(idx-1);
 else return;
 e.preventDefault();
});
let touch=null;
document.addEventListener('touchstart',ev=>{if(entry.open||ev.target.closest?.('select,input')){touch=null;return}touch=ev.touches.length===1?ev.touches[0]:null},{passive:true});
document.addEventListener('touchend',ev=>{if(!touch)return;const t=ev.changedTouches[0];const dx=t.clientX-touch.clientX,dy=t.clientY-touch.clientY;touch=null;if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.6)move(idx-Math.sign(dx))},{passive:true});
window.addEventListener('hashchange',start);start();
window.redrawNow=()=>{if(theatre)drawNow()};
function makeTheatre(photos,plates,screen,shader){
const W=1672,H=941,TAU=Math.PI*2,{sin,cos,exp,abs,max,min,pow}=Math;
const clamp=x=>max(0,min(1,x)),sm=x=>(x=clamp(x),x*x*(3-2*x)),step=(a,b,t)=>sm((t-a)/(b-a)),frac=x=>x-Math.floor(x),rnd=n=>frac(sin(n*483.71+7)*12345.641);
const canvas=()=>{let b=document.createElement("canvas");b.width=W;b.height=H;return b};
const c=screen.getContext("2d",{alpha:false});c.imageSmoothingQuality='high';
const layer=canvas();let gl=layer.getContext("webgl2",{alpha:false,antialias:false,preserveDrawingBuffer:false});
let prog,loc={},textures=[];
function setup(){
 const g=gl;
 prog=g.createProgram();
 function compile(type,src){
  const sh=g.createShader(type);g.shaderSource(sh,src);g.compileShader(sh);
  if(!g.getShaderParameter(sh,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(sh));
  g.attachShader(prog,sh)
 }
 compile(g.VERTEX_SHADER,'#version 300 es\nvoid main(){vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(2.*v-1.,0.,1.);}');
 compile(g.FRAGMENT_SHADER,shader);
 g.linkProgram(prog);if(!g.getProgramParameter(prog,g.LINK_STATUS))throw Error(g.getProgramInfoLog(prog));
 g.useProgram(prog);
 for(let k of ['time','stage','clean','photo','ride','event'])loc[k]=g.getUniformLocation(prog,k);
 g.uniform1i(loc.clean,0);g.uniform1i(loc.photo,1);
 textures=[...plates,...photos].map(im=>{let tex=g.createTexture();g.bindTexture(g.TEXTURE_2D,tex);
 for(const key of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,key,g.LINEAR);
 for(const key of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,key,g.CLAMP_TO_EDGE);
 g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,im);return tex});
}
if(gl)try{setup()}catch(err){console.error(err);gl=null}
layer.addEventListener("webglcontextlost",e=>e.preventDefault());
layer.addEventListener("webglcontextrestored",()=>{if(gl)setup()});
function seaRoom(n,t,x,y,a,s,h){
 if(!gl||gl.isContextLost()){c.drawImage(plates[n],0,0,W,H);return}
 const g=gl;
 g.uniform1f(loc.time,t);g.uniform1i(loc.stage,n);g.uniform4f(loc.ride,x,y,a,s);g.uniform2f(loc.event,h,0);
 for(let i=0;i<2;i++){g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,textures[n+i*3])}
 g.drawArrays(g.TRIANGLES,0,3);c.drawImage(layer,0,0)
}
const sprites=new Map();
function cut(n,path,box){
 if(!sprites.has(path)){
  const [x,y,w,h]=box,b=document.createElement("canvas");b.width=w;b.height=h;
  const g=b.getContext("2d");g.translate(-x,-y);g.clip(new Path2D(path),'evenodd');g.drawImage(photos[n],0,0,W,H);
  sprites.set(path,{b,x,y})
 }
 let {b,x,y}=sprites.get(path);c.drawImage(b,x,y)
}
function joint(x,y,turn,tilt,f,flap=0){ // Orthographic projection of a hinged solid with two out-of-plane rotations.
 const a=cos(turn),b=sin(turn),d=cos(tilt),e=cos(flap),k=sin(tilt)*sin(flap);
 c.save();c.translate(x,y);c.transform(a*d,b*d,k*a-b*e,k*b+a*e,0,0);c.translate(-x,-y);f();c.restore()
}
const glowCache={};
function glow(x,y,r,p,col='255,173,58'){
 if(p<=.001)return;
 if(!glowCache[col]){
  let s=document.createElement('canvas');s.width=s.height=192;
  let g=s.getContext('2d'),v=g.createRadialGradient(96,96,0,96,96,96);
  for(let [t,a] of [[0,1],[.12,.8],[.31,.45],[.57,.14],[1,0]])v.addColorStop(t,'rgba('+col+','+a+')');
  g.fillStyle=v;g.fillRect(0,0,192,192);glowCache[col]=s
 }
 c.save();c.globalAlpha=clamp(p);c.globalCompositeOperation="lighter";c.drawImage(glowCache[col],x-r,y-r,r*2,r*2);c.restore()
}
function flash(x,y,r,p){glow(x,y,r,p*.55);glow(x,y,r*.25,p,'255,233,163')}
function line(x,y,u,v,size,color){
 c.lineWidth=size;c.strokeStyle=color;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke()
}
function blink(x,y,rx,ry,angle,t,period,shade='#ffeacd',ink='#301525',dur=.24){
 const z=frac(t/period)*period;
 if(z>=dur)return;
 let v=sm(min(1,z/(dur*.33),(dur-z)/(dur*.46)));
 c.save();c.translate(x,y);c.rotate(angle);
 c.beginPath();c.ellipse(0,0,rx,ry,0,0,TAU);c.clip();
 const top=-ry-6+(ry+6)*1.2*v,low=ry+6-(ry+6)*.8*v;
 const grad=c.createLinearGradient(0,-ry,0,ry);grad.addColorStop(0,shade);grad.addColorStop(1,shade);c.fillStyle=grad;
 c.beginPath();c.moveTo(-rx-1,top);c.quadraticCurveTo(0,top-v*ry*.54,rx+1,top);c.lineTo(rx+1,-ry-4);c.lineTo(-rx-1,-ry-4);c.fill();
 c.beginPath();c.moveTo(-rx-1,low);c.quadraticCurveTo(0,low-v*ry*.54,rx+1,low);c.lineTo(rx+1,ry+4);c.lineTo(-rx-1,ry+4);c.fill();
 c.strokeStyle=ink;c.lineWidth=max(1.7,ry*.117);c.beginPath();c.moveTo(-rx-1,top);c.quadraticCurveTo(0,top-v*ry*.54,rx+1,top);c.stroke();
 if(v>.55){c.globalAlpha=.48*v;c.fillStyle=ink;c.beginPath();c.moveTo(-rx,top);c.quadraticCurveTo(0,top-v*ry*.69,rx,top);c.quadraticCurveTo(0,top-v*ry*.39,-rx,top);c.fill()}c.restore()
}
function flurry(t,scene){
 c.save();c.lineCap="round";
 for(let j=0;j<(scene==2?182:100);j++){
 let z=rnd(j+1),speed=18+z*z*71;
 let x=(rnd(j+351)*2020+t*speed*.32+18*sin(t*(.4+z*.55)+j))%1910-130;
 let y=(rnd(j+143)*1080+t*speed+7*sin(t*.71+j))%1030-44;
 if(scene==0&&!(x>1294&&x<1631&&y<366||x>883&&x<1208&&y<118))continue;
 if(scene==2&&Math.hypot((x-1068)*.93,y-470)<380&&z<.93)continue;
 c.globalAlpha=(.28+.51*z)*(.71+.29*sin(t*1.7+j));
 line(x,y,x-1.6*z,y+2.35*z,1+z*z*2.7,'#ebf5ff')
 }
 c.restore()
}
let touchTime=-90,part='',lastAction=-100;
function hit(x,y,n,t){
 if(t>=touchTime&&t-touchTime<.36)return;
 if(n===0&&part==='plug'&&t-touchTime<1.58)return;
 touchTime=t;lastAction=t;part=n===0?(x>1160&&y<374?'bell':'plug'):n===1?(x>1050&&y<547?'wave':'sky'):(x>1150&&y<485&&Math.hypot(x-1425,y-442)>62?'hand':'heart');parent.tourFx(part);
}
function reset(){touchTime=-90;lastAction=-100;part=''}

// Braided jumper. A physical cable from the lower middle jack to the tail of the plug.
// Its slack settles after the gold tip enters the lit socket.
function jumper(t,a,release){
 const run=[];
 function bez(p,q,r,s,count){
   for(let j=0;j<count;j++){
    const u=j/count,v=1-u;
    run.push([0,1,2].map(i=>p[i]*v*v*v+3*q[i]*u*v*v+3*r[i]*v*u*u+s[i]*u*u*u))
   }
 }
 const b=release*(1+.1*sin(t*4.2)),k=sin(t*3.1)*.62+release*2;
 const x=906+9*cos(a)*cos(.39*release)-14*sin(a),y=549+9*sin(a)*cos(.39*release)+14*cos(a),theta=1.001+a;
 const A=[x,y,30],B=[883+b*2,589+b*3,45],C=[996+k,859-b*3,51],D=[1071,721,11];
 bez(A,[x-42*cos(theta),y-42*sin(theta),35],[840+b*3,550,41],B,32);
 bez(B,[955-b*8,644,58],[872+9*b,864-b*3,47],C,74);
 bez(C,[1082+k,856-b*6,55],[1086,775,32],D,42);run.push(D);
 c.save();c.lineCap='round';c.lineJoin='round';
 function stroke(offset,w,style,dx=0,dy=0){
 c.strokeStyle=style;c.lineWidth=w;c.beginPath();for(let j=0;j<run.length;j++){
  const p=run[j],q=run[max(0,j-1)],r=run[min(j+1,run.length-1)],v=Math.atan2(r[1]-q[1],r[0]-q[0]);c.lineTo(p[0]-sin(v)*offset+dx,p[1]+cos(v)*offset+dy)
 }c.stroke()}
 stroke(0,20,'#1b080782',4,7);stroke(0,16.5,'#1c1028');stroke(0,13,'#4c1d73');stroke(-1,9,'#8641ae');stroke(-2.2,5,'#ad66dc');
 let length=0;
 for(let j=1;j<run.length;j++){
   let [px,py,pz]=run[j-1],[u,v,w]=run[j];
   let dist=Math.hypot(u-px,v-py,w-pz);length+=dist;
   if(length<9)continue;length-=9;
   c.save();c.translate(u,v);c.rotate(Math.atan2(v-py,u-px));
   c.beginPath();c.moveTo(-2,-6.8);c.quadraticCurveTo(6,0,-1.7,6.8);c.strokeStyle='#251033';c.lineWidth=1.9;c.stroke();
   line(-2.3,-4.9,.1,-1.1,2.1,'#ffb4f2');line(-1.3,1.3,-2.5,4.7,1.2,'#d78ccb');
   c.restore()
 }
 // Metal strain relief at the fixed end, inset into the original brass bezel.
 const ferrule=(x,y,r)=>{
  c.save();c.translate(x,y);c.rotate(r);
  let brass=c.createLinearGradient(-13,0,13,0);
  for(let [v,s] of [[0,'#2d0b08'],[.11,'#aa4507'],[.28,'#ffb933'],[.38,'#ffffcb'],[.51,'#f69d25'],[.74,'#8e360d'],[.94,'#e78a19'],[1,'#461306']])brass.addColorStop(v,s);
  for(let [w,y,h] of [[12,-7,11],[10,4,10],[13,-3,4],[11,10,4]]){
   c.fillStyle=brass;c.strokeStyle='#340e0a';c.lineWidth=1.4;c.beginPath();c.roundRect(-w,y,2*w,h,2);c.fill();c.stroke()
  }
  c.restore()
 };
 ferrule(1071,722,-.086);ferrule(x,y,theta-Math.PI/2);
 c.restore()
}
const bell='M1344 141Q1330 153 1341 162Q1308 168 1309 196L1293 235Q1286 254 1346 255Q1410 253 1409 236L1391 193Q1386 167 1361 162Q1368 146 1353 140Z';
const tassel='M1342 239L1354 238L1355 267Q1368 276 1354 295L1366 319L1358 325L1346 313L1339 326L1329 322L1337 296Q1328 280 1343 267Z';
const tip='M915 574L929 566L939 564L949 581L948 584L957 596L962 597L971 618L968 621L982 645L981 650L988 663L980 668L971 653L966 652L951 631L945 630L931 612L928 603L916 595L909 581Z';
function radio(t){
 const time=part==='plug'?t-touchTime:99,local=part==='plug'?time%11.2:t%11.2;
 const release=step(.16,.76,local)*(1-step(1.05,1.57,local));
 const bend=step(.24,.92,release);
 const a=(-.199+.022*sin(local*11))*bend;
 const pull=step(.0,.48,release);
 const click=local-1.54,pulse=click<0?0:exp(-click*3.4);
 const lit=1-step(.012,.29,release);
 const strike=part==='bell'&&t-touchTime<3.6?t-touchTime:part==='plug'?(time+9.32)%11.2:(t+9.32)%11.2;
 const swing=sin(strike*11.35)*exp(-strike*1.35)*.39+.017*sin(1.8*t);
 c.save();c.clip(new Path2D('M746 137L883 75L973 8L1109 0L1196 63L1119 174L990 111L893 131L823 158ZM1310 80L1452 43L1442 336L1373 351L1293 355L1294 180ZM1479 7L1608 15L1621 385L1480 394Z'));flurry(t,0);c.restore();
 joint(1348,144,swing,0,()=>{
  cut(0,bell,[1288,138,130,124]);
  joint(1348,244,-swing*.61+.18*exp(-strike)*sin(16*strike),0,()=>cut(0,tassel,[1320,232,57,102]));
  glow(1328,175,38,.22+.6*abs(swing));
 });
 for(let i=0;i<6;i++){
  const x=[814,895,999,1083,1173,1258][i],y=[627,627,622,621,621,622][i];
  let e=.26+.12*sin(t*2.7+i)+.63*max(0,1-abs((click-.14*i)*5));
  if(i===2)e=lit*.92;
  glow(x,y,48,e,i===0||i===3||i===4?'96,192,255':'255,142,38')
 }
 flash(981,666,90,(.85+pulse)*lit);glow(981,666,37,lit,'255,193,35');
 jumper(t,a,release);

 joint(906,549,a,.39*release,()=>{
  c.translate(-6.2*pull,-10.9*pull);
  cut(0,tip,[896,532,99,144]);flash(949,601,23,.21+.18*release)
 });
 // The gripping suckers pass in front of the upper side of the connector.
 c.save();c.clip(new Path2D("M894 520L930 513L931 537Q926 570 905 573Q888 573 879 552L871 539L870 494Z"));c.drawImage(plates[0],850,490,85,90,850,490,85,90);c.restore();
 glow(981,666,31,lit*(.9+pulse));
 for(let k=0;k<8&&pulse>.14;k++){let r=1+click*120;let th=k*2.4;line(981+cos(th)*r,666+sin(th)*r,981+cos(th)*(r+6),666+sin(th)*(r+6),1.6,'rgba(255,230,150,'+pulse+')')}
 blink(969,321,42,33,-.24,t+1.3,5.75,'#bf4141','#420f1a');
 blink(1080,281,22,32,-.34,t+1.3,5.75,'#cd4a34','#420f1a');
 blink(490,593,26,17,-.28,t+2.7,4.39);blink(544,564,14,16,-.5,t+2.7,4.39);
 blink(1333,445,21,17,.4,t+.66,3.54);blink(1384,474,13,15,.45,t+.66,3.54);
 blink(1535,602,24,17,-.08,t+3.01,4.8);blink(1473,575,13,16,.22,t+3.01,4.8);
 for(let [x,y,delay]of [[579,592,.23],[1443,613,1.07]]){
  const voice=lit*pow(max(0,sin((t-delay)*2.52)),2)*(.54+.32*sin(16*t)+.08*sin(31*t));flash(x,y,98,voice)
 }
 const m=(t%7)*242-57;if(m>525&&m<733)glow(m,781+(m-525)*.18,20,.34*sin(Math.PI*(m-525)/208))
}

// The destination remains fixed. Perspective moves the boat toward the stairs,
// with oars rotating around the two oarlocks, not the boat centre.
const skiff='M428 674Q430 640 461 621L475 614L516 605L597 612L590 622Q637 605 663 606L850 610L897 635Q957 651 998 695Q1036 738 1024 789L960 907L889 896L842 893L747 904L668 915Q486 884 448 766Q427 713 428 674Z';
const pair='M574 685Q562 676 576 640L590 620L602 603Q597 595 606 586L615 576Q611 556 630 553L644 551Q624 527 644 519L652 522Q666 500 682 498C631 511 613 464 679 474C628 451 671 421 707 453C695 421 752 436 742 490Q764 497 769 529L784 516C769 467 847 439 824 478L810 494C864 454 885 515 836 505Q863 505 873 531Q894 524 888 560Q919 575 922 614L889 674L911 733Q883 739 842 729Q776 741 756 664L725 714L673 724L614 766L579 760Q581 740 531 746L526 737L595 694Q574 715 574 685Z';
const tass='M902 603Q916 619 944 618L947 624Q997 629 960 644Q989 664 955 660Q978 688 950 674Q964 698 941 689Q944 705 931 693Q923 715 915 697Q896 710 890 686L876 650Z';
const hook='M442 612Q440 587 455 585Q457 548 465 523L465 510L471 491L483 460C507 395 584 421 565 457Q559 470 547 470L545 461Q562 456 546 437Q517 427 502 462L488 506L478 578L479 584L504 584L517 605L529 652L500 664L481 617Q467 623 446 629L448 618L442 618Z';
const boatLamp='M535 460L534 473Q510 481 521 493L503 503L495 513L501 518Q488 553 506 574L502 580L515 587L522 596L565 598L575 586L585 580L581 575Q598 550 584 519L590 511L566 493Q574 477 549 474L548 461Z';
const blueWing='M1198 406Q1167 387 1177 365C1177 311 1153 334 1160 358C1140 323 1134 352 1152 370C1121 334 1127 378 1149 385C1119 368 1127 399 1146 402C1124 405 1153 417 1160 415Q1147 427 1172 424Q1166 434 1180 430Q1186 437 1204 430Z';
const sitter='M1177 365Q1191 333 1228 337C1240 300 1280 298 1261 320C1291 314 1294 333 1264 339C1289 340 1296 358 1260 352Q1280 388 1255 410Q1289 420 1292 445L1310 455L1292 459L1294 465L1253 465C1222 470 1247 490 1230 489L1217 482L1216 469L1206 479Q1183 497 1185 472L1193 460L1206 456Q1186 434 1197 409Q1164 396 1177 365Z';
function splash(x,y,s,t,key){
 c.save();c.translate(x,y);
 for(let j=1;j<=48;j++){
 const life=frac(t*(1.16+.31*rnd(j))+rnd(j+57));
 const vel=9+42*rnd(j+93);
 const px=s*(vel*life+rnd(j+9)*57-26),py=life*(life*67-vel*1.6)+4*sin(t*4.4+j);
 c.globalAlpha=clamp(key*(1-life*life)*(.4+rnd(j+89)));line(px,py,px+1.6*s,py+.5*life,1+2*rnd(j+106),'#d6f6ff')
 }
 c.restore()
}
function burst(t,x,y,size,seed){
 const dt=t-.68;
 if(t<0||dt>2.66)return;
 c.save();c.globalCompositeOperation="lighter";
 if(dt<0){
 const h=355-(355-y)*pow(t/.68,.67);
 line(x,h+12,x+.5,h,1.3,'#ffb04e');glow(x,h,17,.67);c.restore();return
 }
 const tail=.155+.174*dt;
 flash(x,y,102,exp(-dt*4.2));
 for(let j=0;j<68;j++){
 const a=j*2.39996+seed,r=size*(.35+.68*rnd(seed+j*31)),dx=r*cos(a),dy=r*sin(a)*.89;
 const end=1.25+rnd(seed+j)*1.3;if(dt>end)continue;
 const life=1-step(end-.86,end,dt);
 const p=u=>[x+dx*(1-exp(-u*2.5)),y+dy*(1-exp(-u*2.5))+16.3*u*u];
 let [X,Y]=p(dt);
 for(let k=1;k<6;k++){
  const [A,B]=p(max(0,dt-tail*k*.2));c.globalAlpha=life*(1-k*.146)*.9;
  line(X,Y,A,B,1.75+(k===1?.8:0),k<2?'#ffdb7c':'#d07626');X=A;Y=B
 }
 c.globalAlpha=1;
 if(sin(dt*32+j*5)>-.38){const [A,B]=p(dt);glow(A,B,10,.88*life)}
 }
 c.restore()
}
function landing(t){
 const x=86*(1-exp(-t*.185))+4*sin(t*.71),z=.893+.107*exp(-t*.185);
 const y=-71*(1-exp(-t*.185))+5.1*sin(t*1.83)+1.4*cos(t*3.1),a=.014*sin(t*1.91)+.008*sin(t*.92);
 const now=t-touchTime;
 const sky=part==='sky'&&now<4?now:(t+.51)%10.7;
 seaRoom(1,t,x,y,a,z,.75*exp(-abs(sky-.71)*2.6)+.61*exp(-abs(sky-1.6)*2.5));
 c.save();c.clip(new Path2D('M0 0H458L474 165L465 211L431 223L393 275L0 242Z'));
 burst(sky,329,145,86,33);burst(sky-.88,397,97,77,69);burst(sky-1.85,246,131,69,123);burst(sky-5.3,338,117,94,112);
 c.restore();
 const hi=part==='wave'&&now<3.6?now:(t+.06)%7.91;
 const beat=step(0,.35,hi)*(1-step(2.42,3.32,hi));
 const wink=sin(hi*6.8-.5)*beat;
 const reach=-.92*(1-beat)-.08+.31*wink;
 c.save();c.translate(0,-beat*(2+2*sin(hi*6.8)));
 joint(1216,463,.026*sin(t*2.1)-.047*beat,0,()=>{
  joint(1204,409,reach,.18+.18*wink,()=>cut(1,blueWing,[1115,323,96,118]),.17*(1-wink));
  cut(1,sitter,[1157,296,160,209]);
  blink(1198,361,9,10,.4,t+2.06,5.1);blink(1229,379,11,9,.35,t+2.06,5.1);
 });c.restore();
 c.save();c.translate(741+x,760+y);c.rotate(a);c.scale(z,z);c.translate(-741,-760);
 cut(1,skiff,[409,594,643,332]);
 // The two shafts sit behind the overlapping oarlocks.
 const sweep=.067*sin(2.04*t-.71)+.011*sin(4.08*t);
 joint(502,719,sweep,.18*sin(2.04*t),()=>{
  cut(1,'M513 720L409 811Q389 847 351 876L266 875L354 802L391 793L501 703Z',[255,685,270,204]);
  splash(309,868,-1,t,.64+.34*sin(t*2))
 });
 joint(996,699,-sweep*.9,.16*sin(2.04*t),()=>{
  cut(1,'M984 699L1100 813L1118 852L1199 871L1176 842L1135 805L1115 800L1003 683Z',[977,672,239,222]);
  splash(1166,857,1,t+.4,.68+.31*sin(t*2))
 });
 cut(1,'M477 703L499 685L525 700L527 722L518 731L502 707L489 718ZM967 686L997 673L1016 686L1015 697L1001 695L983 710L983 721L964 703Z',[472,660,559,83]);
 cut(1,hook,[437,409,134,264]);
 joint(542,463,-a*2+.046*sin(t*1.73+.8),0,()=>{
   cut(1,boatLamp,[485,458,119,150]);flash(542,546,96,.46+.11*sin(t*5.6)+.13*sin(t*2.15))
 });
 joint(755,699,.007*sin(2*t+.45),.02*sin(t),()=>{
   joint(889,631,-.075+.115*sin(3.2*t)+.06*sin(4.7*t),.17*sin(t*2.9),()=>cut(1,tass,[869,598,126,133]));
   cut(1,pair,[518,419,424,357]);
 });
 // The sculling wake is behind the gunwale. Lift moving white caps in front of the hull.
 for(let j=0;j<122;j++){
  const p=rnd(j+159)*2-1,h=frac(t*1.31+rnd(j+612));
  const X=744+p*255,Y=908-52*p*p+sin(p*30-3.1*t)*4-h*(1-h)*(18+61*rnd(317+j));
  c.globalAlpha=.72*(1-h);line(X,Y,X+2*p,Y+2*h,1.4+rnd(j)*3,'#e1faff')
 }
 c.restore();flurry(t,1)
}

const lampOutside='M415 165Q407 175 410 180Q400 183 404 193Q383 192 372 215Q365 230 392 235Q339 251 334 293Q332 307 348 305L340 346L331 360L334 371L345 371Q355 405 366 412L350 422L355 432L350 451L409 456Q418 490 428 456Q475 454 483 447L478 429L485 420L470 410Q490 390 495 369L504 364L500 354L496 349Q498 324 490 304Q506 294 492 275Q483 251 445 240L450 232Q473 230 459 208Q457 202 434 193Q435 181 425 178L423 167Z';
const salute='M1153 463C1157 444 1199 411 1211 362Q1228 318 1271 274C1401 153 1465 216 1334 288C1451 223 1490 298 1368 333C1458 313 1429 379 1357 392C1407 408 1352 459 1312 436C1350 467 1311 491 1272 465C1278 475 1277 482 1271 486Q1254 480 1235 482C1221 482 1224 474 1217 470Q1213 469 1210 470Q1198 465 1174 481Q1155 478 1153 463Z';
// The upper two primary feathers are partially covered by the frost on the static glass.
// Composite recessed satin feather tips, then frost in window coordinates.
const rimCrystal=document.createElement("canvas");rimCrystal.width=150;rimCrystal.height=204;
const rim=rimCrystal.getContext("2d");
rim.filter="grayscale(100%) brightness(68%) contrast(430%)";rim.drawImage(photos[2],1351,150,150,204,0,0,150,204);
const shoulder='M1132 440L1172 401L1194 390L1206 411L1225 427C1228 436 1222 444 1228 453Q1239 477 1230 487L1225 500L1191 502L1162 506L1133 487Z';
const shoulderEdge=document.createElement('canvas');shoulderEdge.width=151;shoulderEdge.height=124;
{const g=shoulderEdge.getContext('2d');g.translate(-1129,-386);g.clip(new Path2D(shoulder));g.drawImage(photos[2],0,0,W,H);
 const fade=g.createLinearGradient(1192,477,1217,433);fade.addColorStop(0,'black');fade.addColorStop(.24,'rgba(0,0,0,.91)');fade.addColorStop(.83,'rgba(0,0,0,.04)');fade.addColorStop(1,'transparent');
 g.globalCompositeOperation='destination-in';g.fillStyle=fade;g.fillRect(1129,386,151,124)}
function wingArt(){
 cut(2,salute,[1140,188,325,342]);
 c.save();
 const shadow=new Path2D(salute);c.clip(shadow);
 c.globalCompositeOperation="darken";
 let tipTones=c.createLinearGradient(1378,211,1415,301);
 for(const [x,color] of [[0,'#805060'],[.2,'#674056'],[.4,'#452943'],[.57,'#604056'],[.86,'#50334a'],[1,'#291e35']])tipTones.addColorStop(x,color);
 c.fillStyle=tipTones;
 c.fill(new Path2D("M1373 201Q1404 219 1357 261L1335 278L1418 270Q1398 273 1401 282Q1403 302 1340 335L1450 314L1465 200Z"));
 c.fill(new Path2D("M1398 235L1420 316L1462 322L1471 234Z"));
 c.globalCompositeOperation='source-over';
 c.save();c.beginPath();c.rect(1250,180,254,369);c.clip();c.strokeStyle='#33182d';c.lineWidth=2.3;c.stroke(shadow);c.restore();
 let trim=c.createLinearGradient(1260,271,1411,234);
 trim.addColorStop(0,'#ffe9db');trim.addColorStop(.79,'#fff6c1');trim.addColorStop(1,'#ffc25238');
 c.strokeStyle=trim;c.lineWidth=3.3;c.stroke(new Path2D("M1228 318Q1241 302 1271 274C1317 230 1353 210 1378 207"));
 c.strokeStyle='#9957518c';c.lineWidth=2.5;
 c.stroke(new Path2D("M1334 288C1451 223 1490 298 1368 333"));
 c.restore()
}const heart='M1425 477C1416 465 1375 441 1394 420C1405 408 1418 414 1425 431C1430 412 1447 405 1455 419C1470 447 1433 459 1425 477';
const frost=document.createElement('canvas');frost.width=108;frost.height=99;
const ice=frost.getContext('2d'),signature=new Path2D(heart);
function trace(progress){
 if(progress<=0)return;
 ice.save();ice.clearRect(0,0,108,99);ice.translate(-1370,-396);ice.lineCap='round';
 ice.lineWidth=15;ice.setLineDash([256*progress,512]);ice.stroke(signature);
 ice.globalCompositeOperation='source-in';ice.drawImage(photos[2],0,0,W,H);ice.restore();c.drawImage(frost,1370,396)
}
function porthole(t){
 const now=t-touchTime, stroke=part==='heart'?now:t-1.42;
 const val=step(.16,1.71,stroke);
 const hi=part==='hand'&&now<4.2?now:(t+.19)%9.5;
 const amt=step(.02,.42,hi)*(1-step(2.7,3.8,hi));
 const wave=amt*(sin(hi*6.7)*.133-.026*sin(hi*13.4));
 const pend=.044*sin(t*1.83+.24)+.013*sin(t*2.19)+.004*sin(t*4.83);
 seaRoom(2,t,0,0,0,1,0);
 const lum=.5+.09*sin(t*3.1)+.047*sin(t*10)+.04*sin(t*16.1);
 glow(418-pend*160,351,281,lum,'255,119,12');
 joint(418,171,pend,.037*sin(t),()=>{
  cut(2,lampOutside,[326,159,187,324]);flash(418,349,109,lum+.29);
  glow(417,315+5*sin(t*8),41,lum)
 });
 c.save();
 cut(2,shoulder,[1129,386,151,124]);
 // Foreground matte keeps the captain's cheek and the red bird's crest in front.
 c.clip(new Path2D('M1151 475Q1148 455 1175 425C1197 400 1219 368 1206 330L1190 311L1175 305L1205 266L1231 201L1290 112L1417 192L1460 318L1442 409L1390 414L1382 474L1360 463L1332 486L1333 514L1302 502L1282 500Q1252 470 1198 493C1238 463 1198 467 1167 490Q1154 484 1151 475Z'));
 joint(1166,469,wave-.075*amt,.035+.27*amt+.095*sin(hi*6.7)*amt,()=>{
   wingArt();
 },.19*amt*sin(hi*6.7+.3));
 c.restore();
 c.drawImage(shoulderEdge,1129,386);
 // The crest is in front of both the flight feathers and the shoulder.
 cut(2,'M1166 493C1188 471 1213 468 1215 476Q1217 481 1202 491Q1255 473 1288 503L1280 520L1166 517Z',[1162,465,130,58]);
 c.save();
 c.beginPath();c.ellipse(1068,461,423,422,0,0,TAU);c.clip();
 c.globalCompositeOperation="lighten";
 c.clip(new Path2D('M1377 175L1470 221L1482 310L1451 349L1433 305L1421 284L1408 300L1412 282L1413 270L1427 250L1401 238L1391 207L1375 198Z'));
 c.drawImage(rimCrystal,1351,150);c.restore();
 blink(996,360,41,37,.31,t+1.93,5.24,'#ffe7ce');
 blink(1026,721,22,18,.29,t+2.35,4.14);blink(1126,754,24,14,.2,t+2.35,4.14);
 blink(1245,548,30,31,1.42,t+.91,5.33);blink(1227,721,27,24,1.25,t+.91,5.33);
 trace(val);
 if(val>0){
  flash(1426,475,29,exp(-abs(stroke-1.73)*5.5));
  const drop=step(1.7,2.77,stroke),y=480+drop*28;
  c.save();c.globalAlpha=step(1.42,1.77,stroke)*(1-step(2.03,2.75,stroke));
  c.fillStyle='#774428';c.beginPath();c.ellipse(1426,y,2.8,4+drop*1.5,0,0,TAU);c.fill();
  line(1427,y+1,1426,y+3,1.3,'#fffada');c.restore()
 }
 for(let [x,y,j] of [[707,339,0],[1283,187,1],[1178,114,2],[904,19,3],[638,255,4],[728,778,5],[1291,860,6],[1490,691,7]]){
  flash(x,y,j<3?66:34,j<3?lum*.64:pow(max(0,sin(.93*t+j)),12)*.77)
 }
 flurry(t,2);
}

function draw(n,t){
 c.save();c.lineCap='round';c.lineJoin='round';
 if(n===0){seaRoom(n,t,0,0,0,1,0);radio(t)}
 if(n===1)landing(t);
 if(n===2)porthole(t);
 c.restore();
}
return {draw,reset,hit,quality:()=>gl&&!gl.isContextLost()?'webgl2':'fallback'};
}
const motion=by('motion'),gallery=by('look'),screen2=by('live'),system=matchMedia('(prefers-reduced-motion: reduce)');
let play=window.allowPlay&&!system.matches, time=0,prev=0,frame=0,stage=-1,theatre;
function mark(){
 motion.querySelector('use').setAttribute('href',play?'#pause':'#play');
 motion.title=play?'Пауза':'Оживить';motion.setAttribute('aria-label',motion.title);
 motion.setAttribute('aria-pressed',String(play));
}
function drawNow(){
 if(!theatre)return;
 if(stage!==idx){screen2.setAttribute("aria-label",art[idx].alt);time=play?0:[2.24,1.57,4.2][idx];stage=idx;parent.tourFx(play?'continue':'pause');theatre.reset();prev=0;pierHint(idx);parent.tourFx('h'+idx);if(play&&idx===1)parent.tourFx('port')}
 theatre.draw(idx,time)
}
function tick(now){
 frame=0;if(!play||entry.open||document.hidden||!theatre)return;
 if(prev)time+=Math.min(.068,(now-prev)/1000);prev=now;drawNow();parent.bayTick(idx,time);
 frame=requestAnimationFrame(tick)
}
function sync(){
 cancelAnimationFrame(frame);frame=0;prev=0;
 if(theatre)drawNow();if(play&&!entry.open&&!document.hidden)frame=requestAnimationFrame(tick);mark()
}
motion.onclick=()=>{play=!play;parent.tourFx(play?'continue':'pause');sync()};
system.addEventListener('change',()=>{play=!system.matches;parent.tourFx(play?'continue':'pause');sync()});
document.addEventListener('visibilitychange',sync);
function stagePos(e){
 const r=screen2.getBoundingClientRect(),cs=getComputedStyle(screen2);
 const z=(cs.objectFit==='cover'?Math.max:Math.min)(r.width/1672,r.height/941),[x,y]=cs.objectPosition.split(' ').map(el=>parseFloat(el)/100);
 return [(e.clientX-r.left-(r.width-1672*z)*x)/z,(e.clientY-r.top-(r.height-941*z)*y)/z]
}
// Brief gold reflection on a working part of each illustration.
const seenCues=new Set();
let pierLight,lightFrame;
function hideLight(){cancelAnimationFrame(lightFrame);pierLight?.remove();pierLight=null}
function pierHint(index){
 hideLight();
 if(!play||seenCues.has(index))return;
 lightFrame=requestAnimationFrame(()=>{
    if(index!==idx||!play||entry.open||gallery.open||document.hidden)return;
    const [x,y]=[[1346,217],[1172,400],[1425,443]][idx];
    const rect=screen2.getBoundingClientRect(),css=getComputedStyle(screen2);
    const scale=(css.objectFit==='cover'?Math.max:Math.min)(rect.width/1672,rect.height/941);
    const [ox,oy]=css.objectPosition.split(' ').map(value=>parseFloat(value)/100);
    const left=rect.left+(rect.width-scale*1672)*ox+x*scale;
    const top=rect.top+(rect.height-scale*941)*oy+y*scale;
    if(document.elementFromPoint(left,top)!==screen2)return;
    const tip=document.createElement('span');tip.setAttribute('aria-hidden','true');
    tip.style.cssText='position:fixed;z-index:4;pointer-events:none;color:#fff4ab;font:23px/1 Georgia;text-shadow:0 0 3px #8f4b00,0 0 10px #ffae00,0 0 14px #ffe989;opacity:0;left:'+Math.round(left+10)+'px;top:'+Math.round(top-24)+'px';
    tip.textContent='✦';document.body.append(tip);pierLight=tip;seenCues.add(index);
    const gleam=tip.animate([{opacity:0,transform:'scale(.33)'},{opacity:1,transform:'scale(1.09) rotate(45deg)',offset:.35},{opacity:.64,transform:'scale(.77) rotate(65deg)',offset:.64},{opacity:0,transform:'scale(.3) rotate(90deg)'}],{duration:1480,iterations:2,delay:920});
    gleam.onfinish=()=>{if(pierLight===tip)hideLight()};
 });
}
addEventListener('resize',hideLight);
document.addEventListener('pointerdown',hideLight,true);
document.addEventListener('keydown',hideLight,true);
let down;
screen2.onpointerdown=e=>{down=stagePos(e)};
screen2.onpointercancel=()=>{down=null};
screen2.onpointerup=e=>{
 const [x,y]=stagePos(e);if(!down||Math.hypot(x-down[0],y-down[1])>25||!play||!theatre)return;
 theatre.hit(x,y,idx,time);down=null
};
function dock(){
 if(!theatre)return;
 if(gallery.open){screen2.className='large';gallery.prepend(screen2)}else{screen2.className='plate';by('picture').append(screen2)}
}
gallery.addEventListener('close',dock);
const plates=window.backgrounds.map(s=>{let im=new Image();im.src=s;return im});
window.ready=Promise.all([document.fonts.ready,...art.concat(plates).map(el=>el.decode())]).then(()=>{
 screen2.setAttribute("role","img");
 theatre=makeTheatre(art,plates,screen2,document.getElementById('shader').textContent);document.body.classList.add("ready");dock();sync();return true
});
