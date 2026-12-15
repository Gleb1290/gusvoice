// Night Watch v5. All mutable drawing state belongs to this canvas.
import { WHEEL_SECTORS as sectors, WHEEL_PICKS as picks } from '@gusvoice/shared';
import { spins, pathFor } from './motion';
import { lootBake } from './baked';
import { flightPose, paintTreasurer, tossedCoin, treasurerPose } from './treasurer.js';
import asset0 from './art/cabin.png';
import asset1 from './art/voyage.png';
import asset2 from './art/lantern.png';
import asset3 from './art/jack-crest.png';
import asset4 from './art/jack-title.png';
import { drawCaptain } from './captain';
import captainAtlas from './art/captain.svg';
const backgrounds = { cabin:asset0, voyage:asset1, lantern:asset2, 'jack-crest':asset3, 'jack-title':asset4, captainAtlas };
const mint = false;
const palette={
  1:['#fff1a4','#ffcb59','#d0781a','#7f3011','#5d280d'],
  3:['#7ffedd','#1fbf99','#06706a','#02394c','#023438'],
  5:['#95ddff','#2f99ec','#274dbe','#212968','#102358'],
  10:['#e8b3ff','#a25de7','#6a36af','#461477','#311248'],
  20:['#ffad78','#fb5340','#c31f38','#71152d','#650d1b']
};
function machine(){
const n=25,step=360/n;
const xy=(r,a)=>[+(Math.sin(a*Math.PI/180)*r).toFixed(2),+(-Math.cos(a*Math.PI/180)*r).toFixed(2)].join(' ');
const arc=(r,a,b)=>'M'+xy(r,a)+'A'+r+' '+r+' 0 0 1 '+xy(r,b);
const slab=(r,R,h)=>arc(R,-h,h)+' L'+xy(r,h)+'A'+r+' '+r+' 0 0 0 '+xy(r,-h)+'Z';
const rep=(count,fn)=>Array.from({length:count},(_,i)=>'<g transform="rotate('+i*360/count+')">'+fn(i)+'</g>').join('');
const circle=(r,fill,stroke='#150f22',s=3)=>`<circle r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${s}"/>`;
const stops=(a)=>a.map((s,i)=>`<stop offset="${i/(a.length-1)}" stop-color="${s}"/>`).join('');
const lin=(id,st,x=0)=>`<linearGradient id="${id}" x2="${x}" y2="1">${stops(st)}</linearGradient>`;
const brass=['#ffea94','#d06d19','#ffdc6b','#fff7ad','#ee922d','#ac4a13','#ffdf61'];
let defs=lin('brass',brass,.55)+lin('edge',['#fffbd9','#ffce46','#974316','#51212a','#e3911f'],.17)+lin('oak',mint?['#ee7944','#8d3926','#442332','#ad512d']:['#b45226','#7e2d17','#421522','#9b3d19'],1)+
'<radialGradient id="pin" cx=".35" cy=".2" r=".7">'+stops(['#fff9c9','#ffdf62','#f99920','#a54009'])+'</radialGradient>'+
'<radialGradient id="shade"><stop offset=".23" stop-color="#150729" stop-opacity=".45"/><stop offset=".48" stop-color="#310a2d" stop-opacity=".04"/><stop offset=".76" stop-color="#fff5c3" stop-opacity=".07"/><stop offset=".91" stop-color="#3b0d1a" stop-opacity=".06"/><stop offset="1" stop-color="#200d21" stop-opacity=".52"/></radialGradient>'+
picks.map(p=>lin('c'+p,palette[p].slice(0,4),.15)).join('');
const nail='<circle r="13" cy="-447" fill="#48131a" stroke="#250f19" stroke-width="5"/><circle r="11.5" cy="-451" fill="url(#pin)" stroke="#ffb02b" stroke-width="2"/><ellipse cy="-456" cx="-3" rx="4" ry="3" fill="#fffadf"/>';
let outer=mint?rep(25,()=>'<path d="M-39-458L-30-497H30L39-458Z" fill="#a14a2e" stroke="#221425" stroke-width="9"/><path d="M-34-460L-26-490H26L34-460" fill="url(#brass)"/>'):circle(491,'url(#edge)','#210e20',12);
outer+=circle(477,'url(#brass)','#361628',7)+circle(466,'url(#oak)','#582016',5)+circle(437,'none','#d07d29',2)+circle(428,'url(#brass)','#3a1820',4)+circle(417,'#1c1027','#ffcf62',3);
outer+=rep(25,i=>`<g transform="rotate(7.2)">${nail}</g><path d="${arc(455,-3.9,3.8)}" stroke="#ffb144" opacity=".6" stroke-width="2" fill="none"/><path d="M-12 -446 L0 -451 12 -446 0 -441Z" fill="#ffc360"/>`);
const parts=rep(25,i=>{
let p=sectors[i],c=palette[p];
return `<path d="${slab(93,415,7.2)}" fill="url(#c${p})" stroke="#251526" stroke-width="4"/><path d="${slab(140,403,6.32)}" stroke="${c[0]}" stroke-width="2.8" opacity=".67" fill="none"/>
<path d="M0 -139L-17 -217 0 -247 17 -217Z" fill="${c[0]}" opacity=".35"/><path d="M0 -147V-238L15-217Z" fill="${c[3]}" opacity=".36"/>
<path d="M-13 -379L0 -390 13 -379 0 -368Z" fill="${c[0]}" stroke="${c[3]}" stroke-width="2"/>
<path d="M-47 -403 Q0 -388 47 -403" fill="none" stroke="#fff9cd" stroke-width="3" opacity=".75"/>`;
});
const nums=rep(25,i=>{let p=sectors[i],c=palette[p];return `<g transform="translate(0,-309) rotate(${i>6&&i<19?180:0})"><text text-anchor="middle" y="21" font-family="Georgia,serif" font-size="${p<10?73:57}" letter-spacing="-2" font-weight="bold" fill="${p===1?'#522411':'#fff9de'}" stroke="${p===1?'#ffdf82':c[4]}" stroke-width="${p===1?3:7}" paint-order="stroke">${p}</text></g>`});
const hub=circle(144,'url(#edge)','#19102d',7)+circle(131,mint?'#492637':'#122d4a','#f7a530',4)+rep(12,()=>'<path d="M-8 -116L0 -126 8 -116 0 -106Z" fill="url(#brass)"/>')+circle(102,'url(#brass)','#100e22',5)+'<image href="assets/hub.png" width="1250" height="1250" x="-625" y="-625"/>';
const pointer=`<g stroke-linejoin="round"><path d="M-82-512Q-57-566-15-529L0-571 15-529Q57-566 82-512Q53-535 42-502L0-387-42-502Q-53-535-82-512Z" fill="url(#brass)" stroke="#221128" stroke-width="10"/>
<path d="M-37-496L0-399 37-496Z" fill="#f3a322" stroke="#6b2717" stroke-width="4"/><path d="M0-407L0-497H-32Z" fill="#fff3ac"/>
<path d="M0-574Q-62-565-26-523L-10-514 0-499 13-517 30-527Q61-557 0-574Z" fill="url(#edge)" stroke="#35172b" stroke-width="6"/><path d="M0-562V-515M-20-549L0-535 21-549" fill="none" stroke="#93400c" stroke-width="4"/>
<circle cy="-496" r="36" fill="url(#pin)" stroke="#2b1425" stroke-width="7"/><path d="M0-523L22-498 0-468-22-498Z" fill="#b31230" stroke="#79242c" stroke-width="4"/><path d="M0-519L19-498 0-493-17-498Z" fill="#ff6371"/><path d="M-15-498L0-516 0-493Z" fill="#fff1d2"/></g>`;
return `<svg viewBox="-500 -500 1000 1000" xmlns="http://www.w3.org/2000/svg" aria-label="Колесо из 25 секторов"><defs>${defs}</defs>${outer}${parts}${circle(416,'url(#shade)','none',0)}${nums}${hub}${pointer}</svg>`
}



export async function createWheel(canvas, cast) {
const urls = {...backgrounds, ...cast};
const ctx=canvas.getContext('2d',{alpha:false});
if (!ctx) throw new Error('Canvas 2D unavailable');
const lowMotion={matches:false};
let results, round=0, amount=0;
const fmt=n=>n.toLocaleString('ru-RU'),sumPicks=()=>amount;
let g=ctx;const PI=Math.PI, sin=Math.sin, cos=Math.cos, rad=PI/180, ink='#080e2a';
const A={},clamp=x=>Math.max(0,Math.min(1,x)),sm=x=>clamp(x)**2*(3-2*clamp(x)),ease=(t,a,b)=>sm((t-a)/(b-a)),ramp=(t,a,b,c,d)=>ease(t,a,b)-ease(t,c,d),bump=(t,a,b)=>sin(PI*clamp((t-a)/(b-a)))**2;
function keys(t,...p){for(let j=2;j<p.length;j+=2)if(t<=p[j])return p[j-1]+(p[j+1]-p[j-1])*ease(t,p[j-2],p[j]);return p.at(-1)}
function local(x,y,deg,s,fn){g.save();g.translate(x,y);g.rotate(deg*rad);g.scale(s,s);fn();g.restore()}
function pivot(x,y,deg,fn){local(x,y,deg,1,()=>{g.translate(-x,-y);fn()})}
function oval(x,y,w,h,fill){g.fillStyle=fill;g.beginPath();g.ellipse(x,y,w,h,0,0,PI*2);g.fill()}
function path(p,fill,stroke,width=1){let P=new Path2D(p);if(fill){g.fillStyle=fill;g.fill(P)}if(stroke){g.strokeStyle=stroke;g.lineWidth=width;g.lineJoin=g.lineCap='round';g.stroke(P)}}

function glow(x,y,r,color,k){if(k<=0)return;g.save();g.globalCompositeOperation='screen';g.globalAlpha=clamp(k);const h=g.createRadialGradient(x,y,0,x,y,r);h.addColorStop(0,color);h.addColorStop(1,color+'00');oval(x,y,r,r,h);g.restore()}
function star(x,y,r,a=0){if(r<.1)return;glow(x,y,r*1.7,'#ffb32f',.58);local(x,y,a,r/20,()=>path('M0 -25 Q1 -2 17 0 Q1 2 0 25 Q-1 2 -17 0 Q-1 -2 0 -25','#fffadd'))}
function coin(x,y,w,phase,a=0){const img=A['coin-spin'],n=12,seg=img.width/n;local(x,y,a,1,()=>g.drawImage(img,Math.floor(((phase%1+1)%1)*n)*seg,0,seg,img.height,-w/2,-w/2,w,w))}
async function loadArt(){
await Promise.all(Object.entries(urls).map(async ([name, url]) => {
  const image = new Image();
  image.src = url;
  await image.decode();
  A[name] = image;
}));
const svg=machine().replaceAll(') rotate(180)',') rotate(0)'),root=new DOMParser().parseFromString(svg,'image/svg+xml').documentElement;
const defs=root.querySelector('defs').outerHTML;
const face=svg.slice(svg.indexOf('</defs>')+7,svg.indexOf('<circle r="144"'));
const center=svg.slice(svg.indexOf('<circle r="144"'),svg.indexOf('<image href='));
async function raster(n,content){
let im=new Image(); im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1440" viewBox="-600 -600 1200 1200">'+defs+content+'</svg>');await im.decode();A[n]=im}
await Promise.all([raster('disc',face),raster('hub-ring',center)]);
// Decode the SVG layers once. Repainting filters and gradients on every
// rotation can exhaust an entire frame budget, even with a small canvas.
for(const n of ['disc','hub-ring','captainAtlas']){
 const buf=document.createElement('canvas');
 buf.width=A[n].naturalWidth;buf.height=A[n].naturalHeight;
 buf.getContext('2d').drawImage(A[n],0,0);
 A[n]=buf;
}
const hub=A['hub-ring'].getContext('2d');
hub.drawImage(A.hub,-30,-30,1500,1500);
const spinMaps=[A.disc];
for(const width of [1.5,3,4.5,6]){
 const buf=document.createElement('canvas');buf.width=buf.height=960;
 const brush=buf.getContext('2d');brush.translate(480,480);
 for(let i=0;i<7;i++){
  brush.save();brush.rotate((i/6-.5)*width*rad);brush.globalAlpha=1/(i+1);
  brush.drawImage(A.disc,-480,-480,960,960);brush.restore();
 }
 spinMaps.push(buf)
}
// Supply smaller source images when the phone downsamples the wheel by 3–5×.
function half(img){
 const buf=document.createElement('canvas');buf.width=img.width/2;buf.height=img.height/2;
 const c=buf.getContext('2d');c.imageSmoothingQuality='high';c.drawImage(img,0,0,buf.width,buf.height);
 return buf
}
A.blur=spinMaps;
A.small={disc:half(A.disc),centre:half(A['hub-ring'])};
return true
}
let pathIndex=0,fromSector=1;
const mix=(a,b,f)=>a+(b-a)*f;
function captain(t,mode,idle=0){
 local(217,1052,0,.68,()=>{
   g.translate(-265,-751);
   drawCaptain(g,A.captainAtlas,t,mode,lowMotion.matches?0:idle);
 });
}

function fly(q,height,spread,pose,jp,light){
 paintTreasurer(g,flightPose(pose,q,height,spread,jp,light))
}
function treasury(t,mode,idle=0){
const q=t-8.5,win=mode!=='miss',jp=mode==='jackpot',d=jp?q:-1;
const size=.54,base=1070;
oval(1193,base-19,183,26,'#140c27bb');
const tremble=ramp(d,.01,.64,1.24,1.56),shake=sin(46*d)*tremble;
const blast=d-1.69,light=ramp(d,.75,1.72,4.35,5);
glow(1187,846,326,'#ffb522',light*.77);
local(1180,base,shake*1.6,size,()=>{
g.translate(-429,-1120);
let chest=['closed','crack','half','open','burst','open'][[.8,1.32,1.54,1.69,2.07].filter(s=>d>=s).length];
g.drawImage(A['chest-'+chest],0,352,858,768);
if(d>.8)glow(434,651,368,'#ffd250',light*.4);
g.save();g.translate(429,1120);g.scale(1/size,1/size);g.rotate(-shake*1.6*rad);g.translate(-1180,-base);
if(jp){
for(let i=0;i<27;i++){
let u=blast-.053*i;
if(u<0||u>2.3)continue;
let vx=-33+142*sin(41*i),vy=-495-395*(.5+.5*cos(i*61)),x=1179+vx*u,y=807+vy*u+540*u*u;
if(y>1170||x<20)continue;
if(x<955&&y<948)continue;
coin(x,y,33+12*sin(i),u*2.7+i*.42,u*111);
star(x+12,y-11,13*bump(u,.3,.66))
}
}
g.restore();
const calm=lowMotion.matches;
const pose=treasurerPose(t,t < 8.5 ? null : win,calm,idle,g);
if(pose.loss === 1){
 g.drawImage(A['red-sad'],0,0);
}else if(win&&!calm&&q>=0){
 const hop=136*bump(q,.23,.79)+81*bump(q,.9,1.38);
 const spread=ramp(q,.10,.46,1.29,1.97);
 fly(q,hop,spread,pose,false,pose.light);
 star(225,416-hop,39*bump(q,.18,.84));star(683,349-hop,31*bump(q,.47,1.03));star(196,286-hop,24*bump(q,.99,1.36))
}else{
 paintTreasurer(g,pose,calm?undefined:tossedCoin(t))
}
});

}
// Night Watch: the hanging light and the sea use elapsed seconds, independent of the spin.
function shades(a,b,c,d,...colors){
 const grad=g.createLinearGradient(a,b,c,d);
 colors.forEach((v,i)=>grad.addColorStop(i/(colors.length-1),v));
 return grad
}
let behindLantern;
function backdrop(){
 if(behindLantern)return behindLantern;
 const o=document.createElement('canvas');o.width=640;o.height=690;
 const p=o.getContext('2d');p.scale(2,2);
 const shape=(d,fill,line,w=1)=>{const a=new Path2D(d);if(fill){p.fillStyle=fill;p.fill(a)}if(line){p.strokeStyle=line;p.lineWidth=w;p.stroke(a)}};
 shape('M101 146 Q111 95 141 87L143 51Q174 30 242 56L244 99Q272 102 284 140L289 177L265 185L271 258L239 345L130 345L106 269L98 185L91 164Z',shades(95,150,269,130,'#994522','#ed7924','#a94c15','#481d15','#392028','#62342a'));
 shape('M155 49L134 345L163 345L176 48Z','#49191699');
 for(let i=0;i<19;i++){const x=113+i*8,y=129-36*sin(.17*i);shape('M'+x+' '+y+'l-5 68 4 -14 -3 43 2 -49Z',i%3?'#220e3240':'#ffb54655')}
 shape('M156 345L150 272L158 212L177 197L190 200L204 196L226 202L256 199L290 205L268 262L263 345H156Z','#180f21');
 shape('M161 345L155 269L163 210L181 202L205 201L213 208L215 202L292 204L278 258L265 345Z',shades(157,256,247,259,'#f68917','#ffbe3d','#ffc751','#ffce5b'));
 shape('M163 331L168 315L166 308L173 265L169 212L221 212L171 219L177 254L174 318Z','#ce5a1866');
 p.setLineDash([6,4]);shape('M260 286Q182 268 205 245Q222 224 238 241',null,'#9b2516',4);
 p.setLineDash([]);shape('M229 232L247 249M245 231L231 252',null,'#a72e14',4);
 p.globalCompositeOperation='destination-in';
 p.fillStyle=shades(0,320,0,345,'#000','#0009','#0000');p.fillRect(0,0,320,345);
 p.fillStyle=shades(110,249,85,242,'#000','#0009','#0000');p.fillRect(0,0,320,345);
 p.fillStyle=shades(255,265,270,268,'#000','#0009','#0000');p.fillRect(0,0,320,345);
 return behindLantern=o
}
let lanternShadow;
function silhouette(){
 if(lanternShadow)return lanternShadow;
 const o=document.createElement('canvas');o.width=o.height=390;
 const p=o.getContext('2d');p.filter='blur(4px)';p.drawImage(A.lantern,15,15,360,360);
 p.globalCompositeOperation='source-in';p.fillStyle='#210b1cc9';p.fillRect(0,0,390,390);
 return lanternShadow=o
}
function watchLight(t,sway){
 const a=4.8*sin(1.72*t+.4)+1.4*sin(2.79*t)+sway*.65, x=188-205*sin(a*rad);
 const f=sin(5.4*t)+.64*sin(14*t)+.39*sin(24.4*t), wind=sin(8*t)*4-a*.7;
 g.drawImage(backdrop(),0,0,320,345);
 pivot(190,19,a,()=>{
   g.drawImage(silhouette(),-7-a*1.6,-6);
   g.drawImage(A.lantern,0,0,360,360);
   local(188,236,wind,1,()=>{
    g.scale(1,1+f*.08);
    path('M-16 0Q-26 -13 -14 -29Q-15 -19 -10 -19Q1 -29 -4 -43C13 -33 25 -11 11 0Z','#fff89a');
    path('M-9 0C-17 -11 -3 -12 -3 -26Q14 -15 7 0Z','#fff');
   });
   path('M180 185Q187 175 '+(184+wind)+' '+(161-f*3)+'Q198 175 198 185Z','#fffb93');
   glow(188,215,73,'#ffd43c',.66+.08*f);
   star(268,151,7+15*bump((t+1.6)%4,1.3,2.4),6*sin(t));
 });
 glow(x,219,237,'#ff9b0a',.36+.067*f);glow(x*1.4,309,151,'#ffca4c',.21+.047*f);
 for(let i=0;i<20;i++){
  const y=571-((i*73+21*t)%515),r=.95+.41*(i%4);
  oval(48+(i*79)%238+14*sin(i*3+t*1.25),y,r,r,'rgba(255,218,122,'+(.35+.29*sin(t*2+i))+')');
 }
 star(160,481,14*bump(t%5,1.3,2.1));
}
function breaker(x,y,size,t){
 const p=sin(t),q=cos(t);
 local(x+7*p,y+5*q,3*p,size,()=>{
  g.transform(1+.05*p,0,.13*q,1+.11*q,0,0);
  path('M-112 47 Q-66 37 -41 10 Q-20 -9 7 -6 Q36 -4 30 21 Q20 6 8 15 Q-9 26 9 44 Q22 55 80 61 L-110 98Z',shades(0,-6,0,63,'#11def4','#0084aa','#033c76','#052047'),'#051940',3);
  path('M-62 56Q-56 29 -21 18Q-41 33 -32 64L-18 72Q-44 19 -1 9Q-19 24 -7 44Q-22 8 13 9C-4 14 -11 38 19 52L49 61L-88 84Z','#00275a');
  path('M14 9C-16 7 -18 44 12 51C-8 39 -5 16 14 9M-19 16Q-39 28 -28 50Q-29 31 -19 16M-36 19Q-54 32 -55 46Z','#1bc5d1');
  path('M-95 43 Q-65 33 -51 20 Q-47 15 -37 14 Q-28 5 -34 4 Q-23 5 -19 0 Q-10 -7 3 -8 L-3 -12 Q7 -14 14 -9 Q25 -10 33 -5 L23 -5 Q42 0 39 15 Q36 10 32 11 Q40 22 31 27 Q34 17 26 19 Q24 27 19 28 Q27 17 18 12 Q15 9 11 11 Q12 4 2 6 L-9 10 Q-9 2 -22 14 Q-18 19 -24 22 Q-28 17 -35 20 L-52 28 L-57 37 L-61 34Z','#d4fcff');
  path('M-49 22 Q-3 -24 34 3 Q13 -6 -5 3Z M0 4 Q36 -3 31 21 Q22 2 0 4','#fff');
  for(let i=0;i<8;i++){
   const h=((t*.24+i*.137)%1+1)%1;
   oval(9+36*h+i*1.6,2-4*h*(1-h)*(18+i*1.3)+26*h*h,1.4-h,2.4-h,'#d7faff')
  }
 })
}
function ocean(t,sway){
 g.save();g.beginPath();g.arc(1230,177,140.8,0,PI*2);g.clip();
 for(let j=0;j<5;j++)star(1130+j*34,114-42*sin(j*.81),8*bump((t+1.6*j)%4,.12,1.6));
 const u=(t+2)%10/1.05;
 if(u<1){g.save();g.globalAlpha=bump(u,0,1);local(1140+132*u,44+73*u,29,1,()=>{path('M-57 0L1 -1L0 1Z',shades(-57,0,1,0,'#95f7ff00','#fff'));oval(0,0,2,2,'#fff')});g.restore()}
 path('M1210 205Q1213 184 1243 188Q1252 166 1273 175Q1289 149 1313 164Q1337 149 1347 175L1382 157V222H1210Z',shades(0,157,0,214,'#22cfff','#1478d2','#05348c'));
 path('M1216 203Q1225 185 1246 193Q1258 167 1276 183Q1292 153 1310 173Q1330 150 1343 186Q1354 172 1371 183L1376 216H1216Z',shades(0,171,0,217,'#056bcb','#06277c','#09459b'));
 path('M1081 219L1099 216L1117 205Q1137 186 1166 190Q1183 185 1206 198L1210 204L1238 210L1283 204L1325 208L1377 196V337H1081Z',shades(0,207,0,301,'#00235e','#07548c','#001741','#0c5588'));
 glow(1278,186,103,'#60dfff',.54);
 const a=2.1*t, sx=1291+24*sin(.23*t),sy=218.5+2.4*sin(a)+1.1*sin(a*.67);
 const j=Math.floor(t*40)%96;
 local(sx,sy,5.3*sin(a-.8)+1.6*sway,1,()=>{
  g.drawImage(A.voyage,j%12*256,Math.floor(j/12)*224,256,224,-45,-72,90,79);
 });
 for(let i=0;i<10;i++){
  const y=215+i*6+i*i*.44;
  g.beginPath();g.moveTo(1079,y);
  for(let k=0;k<=34;k++){
   let x=1080+k*9;
   g.lineTo(x,y+(1+i*.36)*sin(.105*x+i*2.7+a)+1.6*sin(.16*x-a+i))
  }
  g.lineTo(1386,y+44);g.lineTo(1080,y+44);g.closePath();
  g.fillStyle=i%2?'#04356a':'#001f50';g.fill();
  g.strokeStyle=i%3?'#0084b3':'#66e3ff';g.lineWidth=i%3?1:1.55;g.stroke();
  const r=9+11*cos(i*11+t*2.8)**2+i;
  local(1281+sin(a+i*4)*6,y+1,0,r*.05,()=>path('M-24 0L-10 -1L-5 -2L3 -1L6 -3L15 0L25 0L14 1L11 3L-2 2L-6 4L-9 1Z',i<4?'#ecffff':'#62c6f7'));
 }
 breaker(1166,207,.94,1.82*t);breaker(1348,264,.67,t*2+.2);
 breaker(1217,259,1.19,t*1.52-2);
 path('M1120 303Q1177 321 1210 306Q1250 287 1275 301Q1298 312 1335 286L1340 348H1140Z','#0a436c','#0daabc',2);
 local(1269+6*cos(2*t),297+2*sin(2*t),0,1,()=>path('M-51 9Q-25 -9 -7 0Q20 11 33 -1Q13 17 -17 5Q-39 17 -36 11Z','#1cbecf'));
 glow(1234,140,196,'#5797ff',.1+.05*sin(2*t));
 g.restore();
 star(1106,81,18*bump((t+.6)%6,0,1.1));
}
function receivers(t,m,mode){
 const on=ramp(m,0,1,7.8,8.9),signal=bump(m,8.65,11)*(mode==='jackpot'?1:.45);
 for(let i=0;i<2;i++){
  const x=i?1274:1202,y=i?481:485;
  const pulse=.47+.23*sin(12*t+i)+.18*sin(25*t-2*i)+.1*sin(6.7*t+i);
  const a=-34+8*pulse+on*(26+36*pulse)+signal*(45+28*pulse);
  local(x,y,-4,1,()=>{
   path('M-30 0L-30 -30Q-30 -37 -24 -37L23 -37Q30 -37 30 -28V0Z',shades(0,-37,0,0,'#006379','#12e6da','#8bfff6','#26eac4'));
   path('M-24 -12Q-2 -41 24 -12',null,'#025362',1.25);
   for(let j=-5;j<=5;j++)pivot(0,2,j*10.4,()=>path(j%2?'M0 -25V-30':'M0 -23V-32',null,j>=4?'#b32c30':'#01293d',1.45));
   pivot(0,1,a,()=>path('M-1 0L0 -32L1 0Z','#0b1128','#051229',.7));
   path('M-10 1C-10 -10 10 -10 10 1Z','#25142a','#120a1a',2);
   oval(-2,-4,2,1.1,'#fed885');
  });
  glow(x,y-16,50,'#42fffc',.08+.17*on*pulse+.25*signal)
 }
 const intensity=Math.max(on,signal);
 oval(1234,496,2,2,intensity>.3?'#a1ffd7':'#ffc04a');
 glow(1234,496,13,'#24ff92',intensity);
 star(1124,544,12*bump(m,1.1,2.3))
}
function cabinMotion(t,m,mode){
 const sway=sin(1.31*t+.3);
 watchLight(t,sway);ocean(t,sway);receivers(t,m,mode)
}
function scene(t,mode='jackpot',clock=t){
 if(mode==='jackpot'&&t>=8.5)return jackpotScene(t,clock);
 const w=canvas.width,h=canvas.height;
 g.setTransform(w/1400,0,0,h/1120,0,0);
 g.drawImage(A.cabin,0,0,1400,1120);
 cabinMotion(clock,t,mode);
 throwGold(-1,false,clock);
 const unit=Math.min(w/1040,h/1120);
 g.setTransform(unit,0,0,unit,w*.5-700*unit,h*.437-492*unit);
 wheel(t,mode,clock);
 const z=Math.min(w/1410,h/1120);
 g.setTransform(z,0,0,z,w*.005,h*.94-1052*z);
 captain(t,mode,t===.08?clock:0);
 const birdZ=z*.87;
 g.setTransform(birdZ,0,0,birdZ,w*.989-1400*birdZ,h*.944-1070*birdZ);
 treasury(t,mode,t===.08?clock:0);
 g.setTransform(w/1400,0,0,h/1120,0,0);throwGold(-1,true,clock)
}


function sample(t){
 const [x,a,v,j]=spins[pathIndex].state(t-2.5);
 return [x-fromSector*14.4,a,v,j]
}
function ring(r,color,w,start=0,end=2*PI){
 g.beginPath();g.arc(0,0,r,start,end);g.strokeStyle=color;g.lineWidth=w;g.stroke()
}
function sheet(w,h,paint,scale=1.6){
 const image=document.createElement('canvas');image.width=Math.ceil(w*scale);image.height=Math.ceil(h*scale);
 const old=g;g=image.getContext('2d');g.translate(image.width/2,image.height/2);g.scale(scale,scale);
 try{paint()}finally{g=old}
 const draw=()=>g.drawImage(image,-w*.5,-h*.5,w,h);draw.img=image;return draw
}
const trim='#251225';
function polish(y,h){return shades(0,y,0,y+h,'#fffada','#ffdf61','#f7a52c','#9e4414','#ffcb45','#fff6ae')}
function reflect(d,r,color,w){local(0,0,d,1,()=>{g.lineCap='round';ring(r,color,w,-.25,.25)})}
function makePin(){
 const wood=shades(0,-45,0,50,'#85361f','#4e1715','#351426');
 path('M-29 -9Q-57 -36 -96 -5Q-69 -8 -50 14L-22 26H22L50 14Q69 -8 96 -5Q57 -36 29 -9L0 -71Z',wood,trim,9);
 for(const side of [-1,1]){
  g.save();g.scale(side,1);
  path('M18 -17Q50 -49 94 -5Q64 -17 44 14L20 21Z',polish(-30,56),trim,5);
  path('M34 -22Q67 -34 91 -7Q55 -27 43 -6Z','#fff2a1');
  path('M20 -25Q50 -14 46 21L26 33L14 12Z',polish(-30,68),trim,4);
  g.restore()
 }
 path('M-15 -25Q-57 -67 0 -75Q57 -67 15 -25L0 0Z',polish(-73,69),trim,6);
 path('M0 -63L0 -27M-15 -53L0 -42L15 -53',null,'#933917',4);
 oval(0,3,39,39,trim);oval(0,0,35,35,polish(-34,69));oval(0,0,27,27,'#681b1b');
 path('M-22 0L0 -25L22 0L0 25Z','#ff2d3e','#260d2c',3);
 path('M-20 0L0 -22L0 4Z','#fff3b4');path('M0 4L0 -23L20 0Z','#ff9494');
 path('M0 4L20 0L0 23Z','#a80b26');path('M0 4L0 23L-20 0Z','#d8102c');
}
function makeTongue(){
 path('M-31 -6L31 -6Q32 37 0 112Q-32 37 -31 -6Z','#190f24',trim,8);
 path('M-28 1L28 1Q29 36 0 106Q-29 36 -28 1Z',polish(12,86),'#a34d1f',3);
 path('M-19 25L0 95L19 25Z','#f38419','#76301a',3);
 path('M-16 30L0 89V33Z','#fff9bd');path('M0 78L9 40L0 49Z','#c84318')
}
function prizeWing(){
 const d='M46 -59Q127 -33 267 -117Q264 -76 223 -54L238 -55Q220 -14 180 -13L194 -8Q164 30 92 20L65 3Z';
 path(d,polish(-99,145),trim,10);
 path('M101 -43Q172 -43 253 -103Q221 -53 127 -24Z','#fff6a2');
 path('M111 2Q184 4 216 -43Q171 -19 108 -19Z','#ffdd55');
 path('M108 -5Q152 8 175 -1Q152 26 97 10Z','#ffbc39');
 path('M125 -21Q174 -25 224 -54Q196 -28 125 -12ZM103 -1Q153 5 186 -15Q172 5 115 10Z','#964221');
 path('M114 -45Q206 -53 261 -112',null,'#fff8c6',4);
}
function ribbon(text,good,big){
 const color=big?['#ec5340','#991831','#520e29']:good?['#0f989c','#00576d','#002238']:['#425a7a','#222d4c','#0e193a'];
 const w=194;
 for(const side of [-1,1]){
  g.save();g.scale(side,1);
  path('M145 -30L265 -51L240 3L269 43L147 60Z',shades(144,0,251,0,color[2],color[1]),trim,9);
  path('M149 -28L258 -46L234 3L261 39L147 54Z',null,'#ffc54f',4);
  path('M145 58L193 25L149 12Z','#1d0b29',trim,4);
  g.restore()
 }
 const d='M-194 -48Q0 -17 194 -48L194 33Q0 68 -194 33Z';
 path(d,shades(0,-49,0,52,...color),trim,12);
 path(d,null,polish(-45,98),6);
 path('M-183 -36Q0 -5 183 -36',null,'#ffec9d79',2);
 g.textAlign='center';g.font='800 44px Manrope, sans-serif';g.lineJoin='round';g.lineWidth=5;g.strokeStyle='#1f1029';
 g.strokeText(text,0,23,342);g.fillStyle='#fff5cd';g.fillText(text,0,23,342);
}
function prizeDisc(n,good,big){
 const c=palette[n];
 oval(0,5,151,151,'#170e2a');
 oval(0,0,146,146,polish(-141,295));ring(136,'#6d3117',4);
 oval(0,0,130,130,'#221831');
 for(let i=0;i<24;i++)local(0,0,15*i,1,()=>path('M-5 -121L0 -128L5 -121L0 -115Z',i%2?'#ce7530':'#ffeba0'));
 ring(111,'#fece64',5);
 oval(0,0,107,107,shades(0,-106,0,106,c[1],c[2],c[3],c[4]));
 for(let i=0;i<12;i++)local(0,0,i*30,1,()=>path('M0 -106L15 -78L0 0L-8 -68Z','#fffbc115'));
 g.textAlign='center';g.font='bold '+(n>9?143:172)+'px Georgia,serif';g.lineJoin='round';g.lineWidth=13;g.strokeStyle='#2d1122';
 g.strokeText(n,0,49,185);g.fillStyle='#8c3c0d';g.fillText(n,0,49,185);
 g.fillStyle=shades(0,-68,0,48,'#fffdf0','#fffadc','#ffce54');g.fillText(n,0,43,185);
 if(big){
  path('M-68 -113L-94 -183L-40 -155L0 -207L40 -155L94 -183L68 -113Q0 -140 -68 -113Z',polish(-198,93),trim,9);
  path('M-55 -131L-71 -160L-34 -141L0 -185L34 -141L71 -160L55 -131Q0 -150 -55 -131Z','#b95914');
  path('M0 -192L20 -164L0 -145L-20 -164Z','#e12b31','#733023',4);
  path('M0 -188L-16 -165L0 -169Z','#fff5a8');
  for(const x of [-91,0,91]){const y=x?-182:-207;oval(x,y,12,12,trim);oval(x,y,8,8,'#ffdf67');oval(x-2,y-2,3,3,'#fff')}
 }
}
function makeSpokes(){
 for(let i=0;i<32;i++)local(0,0,i*11.25,1,()=>{
  const length=314+91*cos(31*i),w=12+(i%3)*7;
  path('M-9 -71L-'+w+' -'+length+'L'+w+' -'+length+'L9 -71Z',shades(0,-65,0,-length,'#fff4bfde','#ffc52a6b','#ffcc2300'))
 })
}
function wheelArt(){
 A.speedGlow=sheet(320,400,()=>glow(0,-36,151,'#ffbf56',1),.7);
 A.pin=sheet(220,176,makePin,2);
 A.tongue=sheet(86,248,makeTongue,2);
 A.arms=sheet(570,270,prizeWing);
 A.burst=sheet(840,840,makeSpokes,1);
 A.shadow=sheet(910,910,()=>{g.shadowBlur=13;g.shadowColor='#08041cdd';oval(0,0,405,405,'#1c1027')},.65);
 A.hotspot=sheet(84,84,()=>{glow(0,0,41,'#ffa420',.86);oval(0,0,10,10,'#fff6a5');oval(-3,-2,5,5,'#fff')}).img;
}
let trophy=null;
function prepareTrophy(n,mode){
 const big=mode==='jackpot',placed=sumPicks(),net=results.pay-placed,good=net>0;
 const name=big?'Джекпот!':!placed?'Выпало':good?'Победа!':net===0?'Без потерь':results.hit?'Возврат':'Мимо';
 const key=[name,n,good].join('/');
 if(trophy?.key===key)return;
 trophy={key,good,big,disc:sheet(322,454,()=>prizeDisc(n,good,big)),band:sheet(560,138,()=>ribbon(name,good,big))}
}
function sparks(q,big){
 const length=big?38:14;
 for(let i=0;i<length;i++){
  const t=q-.36-.023*i;
  if(t<=0||t>=1.55)continue;
  const vx=(i%2?1:-1)*(198+126*(.5+.5*cos(i*67)));
  const vy=-155-432*(.5+.5*sin(i*31.1));
  const x=vx*t,y=vy*t+417*t*t;
  const radius=Math.hypot(x,y);if(radius<128||radius>396)continue;
  const scale=1-ease(t,1.05,1.55);
  if(i%4===0)coin(x,y,scale*(42+16*cos(i*7)),i*.17+t*1.9,t*123);
  else if(i%4===1)star(x,y,19*scale*(.48+.52*sin(13*t+i)**2),i+t*165);
  else local(x,y,t*290+i*71,scale,()=>{
   g.scale(.35+.65*Math.abs(sin(14*t+i)),1);
   path('M-6 -11L6 -7L4 11L-6 7Z',i%3===0?'#64eeff':i%3===1?'#ff8752':'#ffe785')
  })
 }
}
function finale(q,mode,small){
 const {good,big,disc,band}=trophy;
 const flip=ease(q,.12,.43),swell=1+.09*bump(q,.32,.61)-.025*bump(q,.61,.8);
 const show=big||good;
 const w=ease(q,.31,.64),ending=ramp(q,.16,.51,big?2.45:1.55,big?3.7:2.55);
 if(show&&ending>0){
  g.save();g.globalAlpha=ending*(big?.82:.48);
  local(0,0,q*17,.95,A.burst);g.restore();
  glow(0,-6,306,'#ffb50c',ending*.6);
  sparks(q,big)
 }
 if(show&&w>0){
  for(const s of [-1,1])local(0,0,s*(1-w)*39,1,()=>{
    g.scale(s*w*(1+.05*bump(q,.57,.86)),w);A.arms()
  })
 }
 local(0,0,0,swell,()=>{
  const width=cos(PI*flip);
  g.scale(Math.max(.04,Math.abs(width)),1);
  if(width>0)drawBadge(small);
  else disc()
 });
 const f=ease(q,.39,.66);
 if(f>0)local(0,123+27*(1-f)-6*bump(q,.58,.86),0,1,()=>{
   g.scale(f*(1+.04*bump(q,.59,.79)),f);band()
 });
 if(show){
  star(-84,-93,26*bump(q,.47,1.06),21*q);
  star(193,-79,20*bump(q,.7,1.22));
  star(-171,86,17*bump(q,.93,1.48));
  if(big){star(0,-204,32*bump(q,.65,1.18),26);star(91,-183,22*bump(q,1.84,2.38))}
 }
}
function drawBadge(small){
 const image=small?A.small.centre:A['hub-ring'],pad=image.width*.5;
 g.drawImage(image,pad*.73,pad*.73,pad*.54,pad*.54,-162,-162,324,324)
}
function beacon(angle,speed,q,clock,mode){
 const hot=ease(speed,16,650);
 const lit=mode!=='miss'&&q>=0?ramp(q,0,.49,2.15,3.8):0;
 const tail=q>=0?ease(q,0,.55):0;
 g.save();
 if(hot<.74)for(let i=0;i<25;i++){
  const a=(angle+14.4*i+7.2)*rad;
  const z=Math.acos(cos(a));
  const after=lit*Math.max(0,1-2.1*Math.abs(z-4*(q-.05)));
  const c=q>=0?Math.max(after,.75*lit,.7*tail*clamp(1.7-z*6)):Math.max(hot*.28,Math.max(0,cos(a-clock*2.85))**12*.83);
  if(c<.04)continue;
  g.globalAlpha=c*.83;g.drawImage(A.hotspot,451*sin(a)-42,-451*cos(a)-42,84,84)
 }
 g.restore();
 if(hot>.01){
  g.save();g.globalAlpha=.6*hot;
  for(let i=0;i<8;i++){
   const a=angle*rad*(.37+(i%3)*.07)+2.4*i;
   ring(433+6*i,i%2?'#ffcc6c':'#fff4c9',2+i%4,a,a+.18+(i%3)*.21)
  }
  g.restore()
 }
}
function selectSector(q,mode){
 const bright=mode!=='miss',land=ease(q,0,.16);
 const spread=ease(q,.02,.28),end=-408+295*spread;
 const half=PI/25;
 g.save();g.globalAlpha=land;g.fillStyle=bright?'#0c092bb6':'#0e122680';
 g.beginPath();g.arc(0,0,415,-PI/2+half,PI*1.5-half);g.lineTo(0,0);g.fill();
 g.beginPath();g.arc(0,0,412,-PI/2-half,-PI/2+half);g.lineTo(0,0);g.closePath();
 g.strokeStyle=bright?'#fff39f':'#e4faff';g.lineWidth=6;
 g.stroke();g.clip();
 if(spread<1){
  g.fillStyle=shades(0,end-74,0,end,'#fff09300','#ffffd7a1','#ffffd700');
  g.fillRect(-57,end-74,114,74)
 }
 g.restore();
 glow(0,-310,93,'#fff1c1',.08+.36*bump(q,0,.41));
 if(bright&&q<.92){
  const u=ease(q,0,.91);
  g.save();g.globalAlpha=(1-u)*.87;ring(120+u*345,'#ffe091',10*(1-u)+1);g.restore()
 }
}
function wheel(t,mode,clock){
 const q=t-8.5,[angle,tip,speed,snap]=sample(t);
 const R=.825;
 path('M516 986L591 777H809L884 986Z','#823713','#200e1a',13);
 path('M534 980L601 796H799L866 980Z','#351a22','#f7a340',6);
 path('M561 970L616 823H784L839 970Z','#883915','#170d18',6);
 for(let i=-1;i<2;i++)oval(700+i*87,943,9,9,'#ffbf43');
 local(700,510,0,1,A.shadow);
 local(700,492,0,R,()=>{
  const small=canvas.height<840;
  const blur=Math.min(4,Math.round(speed*.0065/1.5));
  const disc=small&&!blur?A.small.disc:A.blur[blur];
  pivot(0,0,angle,()=>g.drawImage(disc,-600,-600,1200,1200));
  reflect(216,479,'#fff3b694',5);reflect(36,486,'#fff3b676',4);beacon(angle,speed,q,clock,mode);
  if(q>=0){
    selectSector(q,mode);
    if(mode==='jackpot')drawBadge(small);else finale(q,mode,small)
  }else{
    drawBadge(small);
    if(speed>20){g.save();g.globalAlpha=.12*ease(speed,20,390);A.speedGlow();g.restore()}
  }
  local(0,-496,0,1,()=>{
   local(0,0,-tip,1,A.tongue);
   A.pin();
   glow(0,0,63,'#ff5912',.13+.31*snap*(1-ease(speed,94,474))+.68*bump(q,-.05,.43));
   if(q<0&&snap>0&&speed<180)star(8,48,13*snap,23)
  });
 });
 star(718,79,17*bump(t,.9,1.52));star(648,149,25*bump(q,0,.57));star(748,163,16*bump(q,.18,.84));
}



// The Blender bake runs at 30 Hz. Interpolate the pose at the presentation time.
function unpackThrow(encoded){
 const b=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),v=new DataView(b.buffer),a=[];
 for(let i=0;i<b.length;i+=8)a.push([v.getInt16(i,true)/320,v.getInt16(i+2,true)/320,v.getInt16(i+4,true)/320,v.getInt8(i+6)/120,v.getInt8(i+7)/120]);
 return a
}
const rain=lootBake.coins.map(([start,size,spin,raw],id)=>({start,size,spin,id,poses:unpackThrow(raw)}));
const padlock=unpackThrow(lootBake.lock[1]);
const change=rain.filter(c=>{const [x,y,z]=c.poses.at(-1);return z>=0&&z<.18&&Math.abs(x)>1.65&&Math.abs(x)<6.65&&y<1.6}).sort((a,b)=>a.poses.at(-1)[0]-b.poses.at(-1)[0]);
const scatter=change.filter((c,i)=>!i||c.poses.at(-1)[0]-change[i-1].poses.at(-1)[0]>.12).slice(0,22);
let lootRound=-100;
function poseAt(a,t){
 const u=Math.min(a.length-1,Math.max(0,t*30)),j=Math.floor(u),p=a[j],b=a[Math.min(a.length-1,j+1)],f=u-j;
 return [mix(p[0],b[0],f),mix(p[1],b[1],f),mix(p[2],b[2],f),mix(p[3],b[3],f),mix(p[4],b[4],f)]
}
function streak(x,y,a,s,d){
 local(x,y,a,s,()=>path('M0 0L-4 5L-2 '+d+'L3 9Z',shades(0,0,0,d,'#fff6b8','#ffa92700')))
}
function deckCoin(x,y,w,alpha){
 g.save();g.globalAlpha=clamp(alpha);
 oval(x+2,y+5,w*.66,w*.19,'#230d2688');
 oval(x,y+3,w*.51,w*.19,'#8e3b15');oval(x,y,w*.5,w*.19,'#ffc01b');
 oval(x,y-1,w*.43,w*.139,'#fff195');oval(x,y-1,w*.36,w*.108,'#e88d14');oval(x-w*.1,y-2,w*.25,w*.056,'#ffe161');
 g.restore()
}
function throwGold(q,front,clock){
 const w=canvas.width,h=canvas.height,unit=Math.min(w/1410,h/1120);
 const kx=w*.989-220*.87*unit,ky=h*.944-350*.87*unit;
 const left=round-lootRound;
 const lay=q<0;
 if(lay&&(left<1||left>3))return;
 if(!lay&&q<2.6)return;
 const pile=lay?scatter:rain;
 for(const c of pile){
  const u=q-c.start;
  if(!lay&&u<0)continue;
  const near=c.id%14===1;
  if(front!==(near||c.id%5===0))continue;
  const [x,y,z,s,b]=lay?c.poses.at(-1):poseAt(c.poses,u);
  const blend=lay?1:ease(u,0,.92);
  const zoom=near?1/(Math.max(.22,1+y*.135)):1-.073*y;
  const px=mix(kx/w*1400+(x-4.92)*93,700+x*101,blend);
  const py=mix(ky/h*1120+222,1024,blend)-z*100*zoom-y*18*blend;
  if(px< -84||px>1484||py< -150||py>1200)continue;
  const keep=scatter.includes(c);
  const fade=lay?(left===3?.52:.94):keep?1:1-ease(u,Math.min(3.5,(c.poses.length-1)/30)-.6,Math.min(3.5,(c.poses.length-1)/30));
  if(fade<=0)continue;
  const diameter=247*c.size*zoom;
  if(lay||z<.095&&u>1.05){
   if(py<1108&&py>945){
    deckCoin(px,py,diameter,fade);
    if(keep)star(px-diameter*.17,py-4,9*bump((clock+c.id*.39)%6,0,.58))
   }
   continue
  }
  g.save();g.globalAlpha=fade;
  const phase=Math.atan2(s,b)/(PI*2);
  if(u<.55&&c.id%3===0)streak(px,py,(x-4.92)*-9,1,71);
  if(z<2&&z>0)oval(px,1024-18*y,diameter*.5,6,'rgba(40,8,36,'+(.35*(1-z/2))+')');
  coin(px,py,diameter,phase,c.id*51+u*c.spin*16);
  if(c.id%4===0&&fade>.6)star(px+diameter*.29,py-diameter*.23,diameter*.39*bump((u*1.6+.5)%1,0,.58),u*160);
  g.restore()
 }
}
function lastPiece(q){
 if(q<6.56)return;
 const t=q-6.56;
 const x=1172-185*(1-Math.exp(-t*1.48)),d=Math.max(0,1-t/2.95),y=1058-372*Math.max(0,1-(t/.75)**2)-Math.abs(sin((t-.75)*8))*Math.max(0,1-(t-.75)/1.28)*54*ease(t,.75,.9);
 local(x,y,0,1,()=>{
  oval(0,1066-y,34,8,'#2b0b2180');
  if(t>2.88)deckCoin(0,0,57,1);
  else{
   g.save();g.scale(1,.37+.63*ease(d,.02,.37));
   coin(0,0,58,(1-d*d)*7,35*sin(t*16)*d);g.restore()
  }
  star(11,-5,18*bump(t,2.94,3.35))
 })
}
function lockArt(){
 path('M-25 -9V-31C-25 -62 24 -62 24 -32V-12',null,ink,19);
 path('M-25 -9V-31C-25 -62 24 -62 24 -32V-12',null,polish(-55,52),12);
 path('M-42 -23L40 -23L36 24Q4 54 -38 24Z',polish(-27,66),ink,7);
 path('M-31 -13H30L26 19Q0 36 -29 18Z','#e8890c','#843114',3);
 oval(0,-2,10,10,ink);path('M-4 -1H5L9 16H-8Z',ink,null);
 oval(-23,2,4,4,'#fff587');oval(23,2,4,4,'#fff587')
}
function freedLock(q){
 const u=q-2.28;
 if(u<0||u>1.94)return;
 const [x,y,z]=poseAt(padlock,u);
 const size=.47*(1+.78*bump(u,0,.96));
 local(1180+(x-4.85)*134-57,1040-(z-.12)*108,568*u,size,()=>{
  g.globalAlpha=1-ease(u,1.49,1.89);A.hasp();star(-29,-19,23*bump(u,.03,.43))
 })
}
function locker(q){
 const angle=lootBake.lid, f=Math.min(299.99,Math.max(q,0)*30), i=Math.floor(f),a=mix(angle[i],angle[i+1],f-i);
 const jitter=ramp(q,.55,2.33,2.5,2.83);
 const light=ramp(q,.43,2.41,3.35,6.53);
 const kick=52*bump(q,1.79,2.18)+24*bump(q,2.18,2.4)+14*bump(q,2.4,2.54);
 const shake=(sin(55*q)+.5*sin(103*q))*jitter;
 const flight=ease(q,.81,1.57)-ease(q,7.48,8.48);
 oval(1193,1051,183-kick*.5,26,'#140c27bb');
 glow(1185,837,404,'#ffb42c',light*.71);
 local(1180+shake*3,1070-kick,1.9*shake,.54,()=>{
  g.translate(-429,-1120);
  const stage=a<.04?'closed':a<.45?'crack':a<1.11?'half':q<2.98?'burst':'open';
  const d=352;
  if(a<.04)g.drawImage(A['chest-closed'],0,d,858,768);
  else{
    // The painted rim is fixed while the hinged lid follows the spring track.
    g.save();g.clip(new Path2D('M0 298H858V769L645 811L54 766H0Z'));
    pivot(734,725,(a-1.69)*5*ease(a,.6,1.25),()=>g.drawImage(A['chest-'+stage],0,d,858,768));
    g.restore();
    g.save();g.clip(new Path2D('M0 764L645 809L858 766V1120H0Z'));
    g.drawImage(A['chest-'+stage],0,d,858,768);g.restore()
  }
  if(q<2.58){
    g.save();g.globalAlpha=light;
    path('M87 784L575 818L753 777',null,'#ffe437',12+3*sin(24*q));
    path('M87 784L575 818L753 777',null,'#fffde5',5);
    g.restore();
    glow(319,826,197,'#ffae00',light*.91);
    if(q<2.28)local(325,904,12*shake,.98*ease(q,.56,.81),A.hasp)
  }
  if(q>2.42)glow(408,658,362,'#ffdf55',light*.68);
 });
 g.save();g.translate(1180,1070);g.scale(.54,.54);g.translate(-429,-1120);
 const calm=lowMotion.matches;
 const high=calm?107:flight*402+107*ease(q,7.35,8.43);
 const pose=treasurerPose(8.5+q,true,calm);
 const warm=.3+.65*light;
 if(calm)paintTreasurer(g,{...pose,height:high,light:warm});
 else{
  const spread=ramp(q,.7,1.51,7.53,8.48);
  fly(q,high,spread,pose,true,warm)
 }
 g.restore();freedLock(q)
}
function flare(q,x,y,r){
 const b=q-2.53;
 if(b<-.3||b>4.5)return;
 const s=clamp(b/.71);
 const light=ramp(b,-.29,.17,1.52,4.42);
 glow(x,y,r*1.72,'#ffb522',.61*light);
 if(b>0&&s<1){
  g.save();g.globalAlpha=(1-s)**2;local(x,y,0,1,()=>{ring(18+r*2*s,'#fff3a1',13-12*s);ring(5+r*1.45*s,'#fff8d6',4)});g.restore()
 }
 if(b>-.14){
  g.save();g.globalAlpha=light*.95;
  local(x,y,17*q,1.22+1.85*ease(b,-.14,.42),A.burst);
  g.restore()
 }
}
function allocation(q){
 const p=ease(q,5.79,6.17),h=ramp(q,5.54,5.94,9.43,9.93);
 if(!h)return;
 const show=!!sumPicks(),full=results.oldPool;
 const value=show?results.share:full;
 const u=ease(q,6.26,7.99);
 const rotated=2.2*sin(3*q)*(1-p);
 g.save();g.globalAlpha=h;
 local(700,422-38*(1-p)+4*sin(q*2.7),rotated,(.46+.099*p+.029*bump(q,5.9,6.28)),()=>{
  g.translate(0,-450);
  g.drawImage(A['jack-crest'],-900,0,1800,900);
  g.drawImage(A['jack-title'],-689,276,1378,344.5);
  for(const [x,y,t] of [[-607,349,5.91],[0,30,6.28],[454,381,6.75],[-236,323,7.75],[648,464,8.48],[118,249,8.66]])star(x,y,52*bump(q,t,t+.63),38*q);
 });
 const tag=ease(q,6.02,6.34);
 if(tag>0)local(700,563+28*(1-tag)+2*sin(q*2.7),0,tag,()=>{
  A.sharePlate();
  g.textAlign='center';g.fillStyle='#ffdc8a';g.font='800 28px Manrope, sans-serif';
  g.fillText(show?'Твоя доля из сундука':'Выплачено всем',0,-20);
  g.font='800 70px Manrope, sans-serif';
  const display=fmt(Math.round(value*u)),s=(show?'+':'')+display;
  const w=Math.min(g.measureText(s).width,315);
  coin(-w*.5-10,23,56,u*3);
  g.textAlign='center';g.lineWidth=7;g.strokeStyle='#1b0a1e';
  g.strokeText(s,33,49,315);
  g.fillStyle=shades(0,-5,0,52,'#fffdf4','#fff0a9','#ffc141');g.fillText(s,33,49,315);
  star(w*.5+21,1,26*bump(q,7.9,8.48))
 });
 g.restore()
}
function hoardArt(){
 A.heads=sheet(320,320,()=>mintFace(false),1.7);A.tails=sheet(320,320,()=>mintFace(true),1.7);
 A.hasp=sheet(118,128,lockArt,2);
 A.sharePlate=sheet(550,191,()=>{
  const d='M-246 -44L-213 -73H213L246 -44V46L217 76H-217L-246 46Z';
  path(d,polish(-70,154),ink,10);
  path('M-235 -39L-208 -63H208L235 -39V41L212 65H-212L-235 41Z',shades(0,-70,0,66,'#431b35','#241635','#130d26','#392034'),outlinePrize(),4);
  for(const side of [-1,1]){
   g.save();g.scale(side,1);path('M215 -19L227 0L215 19L203 0Z','#f1a633','#83311b',3);path('M215 -16V3L205 0Z','#fff7a4',null);g.restore()
  }
 },1.6)
}
function outlinePrize(){return '#602213'}
function jackpotScene(t,clock){
 const w=canvas.width,h=canvas.height,unit=Math.min(w/1040,h/1120),z=Math.min(w/1410,h/1120),birdZ=z*.87;
 const calm=lowMotion.matches;
 const q=calm?8.7:t-8.5;
 const pulse=calm?0:ramp(q,2.52,2.61,2.68,3.06),push=ramp(q,.24,2.47,2.52,3.19);
 const zoom=1+.034*push+.018*pulse;
 const dx=(1-zoom)*w*.52+sin(68*q)*w*.005*pulse;
 const dy=(1-zoom)*h*.66+cos(57*q)*h*.009*pulse;
 function space(sx,sy,x=0,y=0){g.setTransform(sx*zoom,0,0,sy*zoom,x*zoom+dx,y*zoom+dy)}
 function whole(){space(w/1400,h/1120)}
 const bx=(w*.989-220*birdZ)*1400/w,by=(h*.944-350*birdZ)*1120/h;
 whole();
 g.drawImage(A.cabin,0,0,1400,1120);cabinMotion(clock,t,'jackpot');
 space(unit,unit,w*.5-700*unit,h*.437-492*unit);
 wheel(8.5+q,'jackpot',clock);
 whole();
 const night=.6*ramp(q,.08,.72,2.47,2.88)+.38*ramp(q,3.02,5.91,9.43,9.94);
 g.fillStyle='rgba(6,4,36,'+night+')';g.fillRect(0,0,1400,1120);
 if(q>2.65){
   g.save();g.globalAlpha=.72*ramp(q,2.65,3.28,8.86,9.9);
   local(700,456,11*q,1.59,A.burst);g.restore();
   glow(700,410,517,'#ff951f',.42*ramp(q,3,5.45,8.76,9.84))
 }
 flare(q,bx,by,505);
 const fire=ramp(q,1.54,2.68,3.42,5.71);
 glow(160,1057,398,'#ff7b12',fire*.58);
 glow(1220,395,447,'#ffae22',fire*.36);
 if(!calm)throwGold(q,false,clock);
 space(z,z,w*.005,h*.94-1052*z);
 captain(8.5+q,'jackpot');
 space(birdZ,birdZ,w*.989-1400*birdZ,h*.944-1070*birdZ);
 locker(q);
 whole();
 if(!calm){
  throwGold(q,true,clock);
  for(let i=0;i<60;i++){
    const s=q-2.53-(i%18)*.14;
    if(s<=0||s>2.54)continue;
    const x=bx-(83+i*67%620)*s,y=by-(315+i*79%545)*s+267*s*s;
    if(y<1080&&x>5)star(x,y,(7+i%15)*bump(s,0,2.54),s*121+i);
  }
  glow(bx,by,1100,'#ffdf48',pulse*.85);
  g.fillStyle='rgba(255,235,159,'+(.34*pulse)+')';g.fillRect(0,0,1400,1120);
  lastPiece(q);closePass(q,bx,by)
 }
 space(z,z,w/2-700*z,h*.29-453*z);
 allocation(q);
}
// A milled coin. Project each face and the visible half of its cylindrical edge.
function mintFace(reverse){
 oval(0,0,151,151,ink);oval(0,0,144,144,polish(-144,288));
 ring(129,'#813412',5);ring(124,'#fff78c',4);
 oval(0,0,121,121,shades(-90,-110,67,86,'#fff8a0','#ffc62c','#da7405'));
 for(let i=0;i<42;i++)local(0,0,i*360/42,1,()=>{oval(0,-136,2.4,4.2,'#95400b');oval(1,-135,2.1,3.8,'#fff59b')});
 if(reverse){
  const d='M0 -43V80 M-43 -17H43 M-86 7Q-70 64 0 84Q70 64 86 7M-95 34L-86 7L-55 17M95 34L86 7L55 17';
  ring(98,'#a94e12',4);oval(0,-62,21,21,'#ffb838',ink,12);
  path(d,null,ink,22);path(d,null,'#1761ca',11);
 }else{
  g.save();g.scale(2.57,2.57);g.translate(-50,-50);
  const d='M67 22C48 18 29 30 26 48c-3 19 10 33 29 33 16 0 25-11 21-25-3-11-15-14-23-8-7 5-8 16 0 20 7 4 15-1 13-9';
  path(d,null,'#03195d',22);path(d,null,shades(17,25,67,86,'#258bff','#0754e5','#062d9c'),17);
  path('M59 30C45 28 34 38 33 51c-1 13 8 23 21 23 11 0 19-8 18-18-1-7-8-10-14-7',null,'#fff5d5',10);
  g.restore();

 }
}
function royalCoin(x,y,size,angle,tilt,lit){
 const c=cos(angle),s=sin(angle),cw=Math.abs(c),side=Math.sign(s*c)||1,edge=Math.abs(s)*36;
 if(size<.005)return;
 local(x,y,0,size,()=>{
  g.scale(1,(canvas.width/1400)/(canvas.height/1120));g.rotate(tilt*rad);
  glow(0,0,239,'#ffb018',.5*lit);
  g.save();g.scale(side,1);
  if(edge>1){
   const f=shades(0,-150,0,150,'#fff49b','#f69512','#ffc544','#8b2e0c','#fcae13');
   g.beginPath();
   g.ellipse(-edge*.5,0,150*cw,150,0,-PI/2,PI/2);
   g.ellipse(edge*.5,0,150*cw,150,0,PI/2,-PI/2,true);
   g.closePath();g.fillStyle=f;g.fill();g.strokeStyle=ink;g.lineWidth=7;g.stroke();
   for(let j=0;j<20;j++){
    const a=PI*(j/20-.5),y=149*sin(a),x=149*cw*cos(a);
    g.strokeStyle='#7d3509';g.lineWidth=3*cos(a);g.beginPath();g.moveTo(x-edge*.5,y);g.lineTo(x+edge*.5,y);g.stroke()
   }
  }
  g.translate(-edge*.5,0);g.scale(side*Math.max(.015,cw),1);
  if(c<0)A.tails();else A.heads();
  if(lit>0){
    g.beginPath();g.arc(0,0,143,0,PI*2);g.clip();
    const u=-290+580*lit;
    g.fillStyle=shades(u-75,0,u+67,0,'#fff6b100','#ffffffae','#fff0ad00');
    g.rotate(.36);g.fillRect(u-82,-220,160,440)
  }
  g.restore()
 })
}
function closePass(q,bx,by){
 if(q<3.12||q>6.17)return;
 for(const [a,d,tx,ty] of [[3.13,.91,-300,1305],[3.58,1.31,1750,1230],[4.12,1.33,-260,833]]){
  const t=(q-a)/d;
  if(t>0&&t<1){
   const f=(t*.49)/(1-.51*t);
   royalCoin(mix(bx,tx,f),mix(by,ty,f)-4*f*(1-f)*648,.11+.79*f*f,13*t,280*t,t)
  }
 }
 const u=ease(q,3.54,4.86),turn=1-(1-u)**1.17;
 if(!u)return;
 const x=mix(bx,700,u),y=mix(by,408,u)-675*u*(1-u)-68*ease(q,5.41,5.95);
 const z=ease(q,5.47,5.93);
 const f=(.14+.93*u+.11*bump(q,4.54,5.13))*(1-z);
 royalCoin(x,y,f,4*PI*turn+z*2*PI,18*(1-u)-10*bump(q,4.25,4.95),ease(q,4.66,5.56));
 star(x-99*f,y-96*f,36*bump(q,4.78,5.39),q*24);
 glow(700,339,504,'#fff59f',.87*bump(q,5.61,6.12))
}


await loadArt();
wheelArt();
hoardArt();
let id;
return function draw(frame, t, clock, calm) {
  const {from, target, mode} = frame;
  if (frame.id && frame.id !== id) {
    id = frame.id;
    round++;
  }
  fromSector = from;
  pathIndex = pathFor(from, target);
  lowMotion.matches = calm;
  results = frame;
  amount = frame.stake ?? frame.pay;
  if (frame.result) {
    prepareTrophy(sectors[target], mode);
    if (mode === 'jackpot') lootRound = round;
  }
  scene(t, mode, clock);
};
}
