window.ready=sails.first();
// The marks in the chart have a shared print and independent depth.
// Units are the native 1672 by 940 engraving. Tracings use the zooms in marks.cjs.
const atlas=(()=>{
const W=1672,H=940,pi=Math.PI,S=Math.sin,C=Math.cos,sat=v=>Math.min(1,Math.max(0,v)),e=v=>sat(v)**2*(3-2*sat(v));
const scope=[2.92,3.54,2.81,4.27,4.04,2.86];
const film=document.createElement('canvas'),plate=document.createElement('canvas');
film.width=plate.width=W;film.height=plate.height=H;
const pen=plate.getContext('2d',{willReadFrequently:true});
let g,ground,puppet,under,perf='',ready=false,loss=false;
const actors=[],rest=new Map();
const carve=(group,origin,d,box,joint,tip=0)=>{
 const [ox,oy,m]=origin, id=actors.length+1;
 pen.save();pen.translate(ox,oy);pen.scale(1/m,1/m);
 const silhouette=new Path2D(d);
 pen.fillStyle=pen.strokeStyle='rgb('+id*10+','+(group+2)*26+',255)';pen.lineJoin='round';
 pen.fill(silhouette);pen.lineWidth=m*1.35;pen.stroke(silhouette);pen.restore();
 const [l,t,w,h]=box;
 actors.push({id,group,joint,tip,x:ox+l/m,y:oy+t/m,w:w/m,h:h/m});
};
const squid=[48,705,4],fluke=[1428,380,4],tern=[1330,55,4],shoal=[500,372,4],run=[858,750,4];
// The centerline follows the inside of the rolled tip, in anatomical order.
// The ventral row of suckers stays in its own moving cross section.
function sucker(d,box,j,spine){
 carve(3,squid,d,box,{kind:'arm',j,spine:spine.map(([x,y,r])=>[48+x/4,705+y/4,r/4])});
}
sucker('M93 380Q81 339 67 306Q41 265 59 237Q66 195 94 177Q128 142 165 152Q183 159 168 178Q143 157 115 205Q98 223 122 281Q146 317 182 344L174 356L183 377L168 374L163 391L146 361L119 359L122 381Z',[45,144,146,254],0,[[143,411,39],[130,357,47],[94,295,36],[79,245,27],[93,204,21],[114,177,15],[146,161,10],[163,162,9],[170,173,5]]);
sucker('M208 377Q228 362 222 323L223 302Q205 273 223 243L217 215Q213 201 231 181Q224 161 255 143Q250 113 284 100Q296 79 333 65Q359 46 391 47Q433 42 469 73Q492 96 497 124Q497 177 455 189Q409 197 405 165Q402 144 421 141Q440 141 436 155Q424 170 443 165Q474 151 457 120Q446 94 397 104Q367 121 357 146L340 170Q356 188 343 215L355 244L353 261Q374 268 383 311Q413 338 415 407L383 410Q341 425 331 444L306 412L337 407Q326 385 285 390Q287 350 325 344Q310 333 274 358L253 357L238 372Z',[199,38,309,414],1,[[367,460,51],[336,395,76],[312,330,86],[283,274,64],[284,205,58],[309,148,49],[353,99,36],[414,75,27],[460,91,20],[479,119,17],[477,150,15],[461,172,13],[430,177,12],[416,166,10],[417,151,9],[431,148,6]]);
sucker('M415 479L445 414Q440 399 468 371Q487 325 513 317Q518 288 558 285Q578 260 599 262Q611 235 651 250Q684 231 705 255Q753 261 772 307Q810 372 758 416Q730 441 696 420Q670 392 692 377Q704 367 717 382Q694 396 728 398Q753 390 741 348Q731 308 673 333Q640 337 627 365L614 380Q622 399 602 419L606 451L603 475L619 504L665 569L612 565L600 542L582 547L563 526L531 519L550 503L567 504L560 486L511 486L513 461L556 449L525 449Q523 433 515 447L475 452L460 473L440 472Z',[405,231,398,350],2,[[581,586,53],[550,523,78],[522,465,83],[537,388,75],[580,333,56],[642,292,41],[702,285,37],[742,302,26],[762,341,22],[760,382,18],[743,403,15],[717,413,14],[698,403,11],[695,387,10],[709,380,6]]);
sucker('M875 598Q938 570 965 554Q1027 514 1016 470Q1005 417 960 415Q926 423 942 445Q950 454 955 439Q974 444 962 463Q943 484 917 457Q898 407 944 391Q1002 371 1041 421Q1095 484 1057 563L1034 605L1013 599L1005 586L992 591L985 609L949 598L922 611L890 612Z',[869,372,213,250],3,[[941,633,55],[987,582,45],[1026,535,32],[1043,486,28],[1030,444,24],[1008,420,21],[969,402,16],[941,409,15],[924,429,12],[927,449,11],[941,458,10],[956,454,9],[957,441,4]]);
carve(1,fluke,'M321 317Q371 234 371 222Q373 196 344 189Q261 159 272 66Q279 44 292 69Q304 91 367 105Q409 113 415 149Q446 115 509 126Q550 136 586 102Q613 91 600 125Q572 193 480 209Q411 218 427 310L407 294L395 313L389 303L369 318L348 301Z',[262,43,352,284],{kind:'whale'});
carve(4,tern,'M258 235Q228 203 224 166L125 109L116 95L136 94L97 80L93 65L113 69L87 52L91 42L127 56L115 40L127 37L152 56L161 52Q222 96 278 125Q292 130 297 171Q303 197 324 207L390 168Q423 151 452 174L497 192L501 205L451 199L407 214L391 212L411 222L405 234L365 228Q333 288 263 272L251 296L223 300L197 280L183 259L190 247Q221 251 258 235Z',[78,29,433,283],{kind:'gull',j:0});
carve(4,tern,'M453 455Q511 384 555 376Q572 369 615 392L658 405Q680 402 691 360Q688 336 724 325L832 270L841 276L860 270L869 280L844 294L849 301L827 310L832 317L777 346L750 369Q730 414 717 429L774 440L773 450L739 477L719 481L701 460Q651 471 619 426L586 438L585 423L535 433L525 427L516 438L505 436Z',[444,261,435,232],{kind:'gull',j:1});
function fish(id,plate,d,box,j){carve(id,plate,d,box,{kind:'fish',j,dir:id===2?-1:1})}
fish(2,shoal,'M39 199L68 203L124 185L134 175L151 177L164 188L218 200L245 188L233 208L249 237L214 219L177 224L175 239L155 226L132 227L130 241L105 229L60 221L37 238L47 213Z',[31,168,223,80],2);
fish(2,shoal,'M188 104L214 110L273 99L287 84L310 89L309 101L358 111L397 95L386 117L398 141L365 127L332 135L332 150L314 142L270 144L272 155L252 143L218 139L193 151L202 124Z',[181,77,222,84],1);
fish(2,shoal,'M317 185L340 188L399 177L414 162L441 161L438 173L494 185L529 168L517 194L533 218L493 202L459 213L466 227L444 219L401 219L400 230L382 221L347 215L317 223L326 200Z',[311,154,228,85],3);
fish(2,shoal,'M461 72L492 78L550 59L570 48L593 51L585 65L649 71L675 58L667 81L679 107L643 91L611 98L609 108L578 104L543 119L529 105L490 97L457 110L475 88Z',[450,42,235,84],0);
fish(5,run,'M194 110L235 117L291 93L284 81L311 74L325 82Q426 75 401 102L354 126L325 146L331 128L284 133L264 144L267 134L236 134L201 159L212 132Z',[187,67,228,100],1);
fish(5,run,'M354 165L389 177L451 153L444 143L471 134L486 142Q574 135 554 166L512 183L497 197L487 188L445 193L428 208L423 197L391 195L365 218L360 204L372 191Z',[348,126,220,99],0);
fish(5,run,'M112 242L154 250L211 226L199 214L226 211L240 218Q339 212 299 244L269 257L251 276L244 265L198 271L174 281L179 268L149 269L121 293L129 262Z',[105,203,220,95],2);
carve(-1,[479,452,5],'M97 82L155 80Q191 116 238 96Q267 89 292 107L340 101L335 117L296 119L259 110L215 120L267 122L329 140L310 152L231 141Q176 162 150 136L98 144L107 112Z',[90,76,254,90],{kind:'banner',j:0});
carve(-1,[1261,464,3],'M115 113Q138 135 185 132Q213 128 235 152Q244 161 288 148Q320 142 344 167L334 174Q290 164 280 201Q321 183 354 221L345 227Q308 219 299 239Q271 257 246 245Q220 274 176 248L126 245Q162 209 115 113Z',[109,108,255,158],{kind:'banner',j:1});

// Sample a swept, tapered volume. Bind each pigment point to an axis segment
// and its local cross section. Bending preserves the length of every segment.
function backbone(joint){
 const p=joint.spine,rail=[];
 for(let i=0;i<p.length-1;i++){
   let a=p[i-1]||p[i],b=p[i],c=p[i+1],d=p[i+2]||c;
   let n=Math.max(4,Math.ceil(Math.hypot(c[0]-b[0],c[1]-b[1])/2.3));
   for(let v=0;v<n;v++){
     let u=v/n;
     rail.push(b.map((r,k)=>r+u*.5*((c[k]-a[k])+u*((2*a[k]-5*r+4*c[k]-d[k])+u*(-a[k]+3*r-3*c[k]+d[k])))));
   }
 }
 rail.push(p[p.length-1]);let length=0;
 rail.forEach((v,i)=>{const a=rail[i-1]||v;length+=Math.hypot(v[0]-a[0],v[1]-a[1]);v.push(length)});
 rail.forEach(v=>v[3]/=length);joint.rail=rail;
}
function bind(x,y,r){
 let d=1e7,idx=0,L=0;
 for(let i=1;i<r.length;i++){
  const [a,b]=r[i-1],s=r[i][0]-a,t=r[i][1]-b;
  let u=sat(((x-a)*s+(y-b)*t)/(s*s+t*t)),dist=(x-a-s*u)**2+(y-b-t*u)**2;
  if(dist<d){d=dist;idx=i-1;L=u}
 }
 const a=r[idx],b=r[idx+1],u=x-a[0]-(b[0]-a[0])*L,v=y-a[1]-(b[1]-a[1])*L;
 const radius=a[2]+(b[2]-a[2])*L;
 return [idx,L,u,v,Math.sqrt(Math.max(0,radius*radius-u*u-v*v))];
}
function coil(j,p){
 let {rail,j:n}=j,d=[.14,.32,0,.49][n],v=sat((p-d)/(3.71-d*.4)),t=v*pi;
 let rise=e(v/.22)*e((1-v)/.34),wave=S(2*t);
 let x=rail[0][0],y=rail[0][1]+rise*[1,-1,-1,2][n]*(1+.33*wave),z=0;
 return rail.map(([a,b,r,s],i)=>{
  let w=rise*e((s+.05)/.5),drag=S(t*2.52-s*4.76+.66*n),flex=e((s-.41)/.48);
  let bend=w*([-.24,-.39,.24,.31][n]*S(t*2.39-s*2.5)+.22*drag)+flex*rise*(n%2?1:-1)*(.36+.2*C(t*2.2-s));
  let yaw=w*(.28*S(t*3.1-s*4+n)+.26*flex);
  let cb=C(bend),sb=S(bend),cy=C(yaw),sy=S(yaw);
  if(i){
   let u=a-rail[i-1][0],v=b-rail[i-1][1];
   x+=(u*cb-v*sb)*cy;y+=u*sb+v*cb;z+=(u*cb-v*sb)*sy;
  }
  return [x,y,z,cb,sb,cy,sy,w,.21*w*(1+S(t*3-s*11))];
 });
}
function pose(a,time,p){
 const {kind,j,dir}=a.joint;
 if(kind==='arm'){
  const r=coil(a.joint,p);
  return (x,y,k)=>{
   const [i,t,u,v,h]=k,l=r[i],n=r[i+1],dx=l[3]*u-l[4]*v,dy=l[4]*u+l[3]*v;
   const f=l[0]+(n[0]-l[0])*t+dx*l[5]-h*l[6],g=l[1]+(n[1]-l[1])*t+dy;
   const z=l[2]+(n[2]-l[2])*t+dx*l[6]+h;
   const q=h/(a.joint.rail[i][2]+.01);
   return [f,g,z,1+l[8]*(q-.45)+.075*l[7]*q-.007*l[6]*dx,1];
  };
 }
 if(kind==='whale'){
  const k=sat(p/3.37),wave=S(pi*k)**2,tilt=wave*.36*S(2*pi*k-.24),
  sweep=e((k-.13)/.3)*e((.8-k)/.26),sub=e((k-.364)/.197)*e((.89-k)/.27);
  const dive=1.12*sub-.19*sweep,wash=-7.65*e(k/.18)*e((.49-k)/.24)+sub*68;
  return (x,y)=>{
   let s=sat((458-y)/43),f=x-1526,h=y-436,half=f<0?-1:1;
   let turn=tilt+.15*wave*half*(1-C(k*pi*4)),arc=e(Math.abs(f)/36)*wave*(.4+.37*S(3*pi*k+half*.4));
   let lift=f*C(arc),arm=h*C(dive)+Math.abs(f)*.14*arc+f*S(turn)*.4;
   let vz=h*S(dive)+Math.abs(f)*S(arc),bend=tilt*(.3+s);
   const X=1526+lift*C(turn)-arm*S(turn)+S(k*2*pi)*wave*8+(1-s)*bend*12;
   const Y=436+arm*C(turn)+lift*S(turn)*.74+wash*(wash<0?s:1)+vz*.19+(1-s)*4*wave;
   return [X,Y,vz,1+.11*wave-.32*sub+.05*arc, e((459+.77*wave*C(X*.57+p*9)-Y)/1.45)];
  };
 }
 if(kind==='gull'){
  let k=sat((p-j*.17)/(3.94-j*.19)),phase=pi*k,env=e(k/.16)*e((1-k)/.22),travel=S(phase)**2;
  const x0=j?1496:1406,y0=j?161:114,dir=j?-1:1;
  let flap=phase*(j?10:12)+j*.86,bank=S(phase*2-.5)*env*.24*dir;
  return (x,y)=>{
   let u=(x-x0)*dir,v=y-y0,near=u<0,root=near?-3:5;
   // Two shoulder lines and a delayed wrist. The leading edge banks
   // through the viewing plane, the tips meet drag on the downstroke.
   let wing=e((-v+(near?1:1.9)+u*.042)/4.3)*e((Math.abs(u)-2)/8);
   let dist=Math.abs(u-root),fore=e((dist-9)/20);
   let beat=flap-fore*.76-(near?0:.42);
   let fold=env*(1-C(beat))*.5*(near?1.65:1.17)*wing;
   let l=dist*(near?.60:.44)+1.2;
   let q=u+Math.sign(root)*l*(C(fold*.61)-1);
   let arc=l*S(fold*.85),z=arc+(near?2:-2)*wing;
   let h=v+(1-C(fold))*l*.94+arc*.19;
   let ax=q*C(bank)-h*S(bank),ay=q*S(bank)+h*C(bank);
   return [x0+dir*(ax+46*travel+13*S(2*phase)*env),y0+ay+travel*(j?36:-23)+env*(S(flap-.8)*2.1-9*S(4*phase)),z,1-.23*S(fold)+.04*env,1];
  };
 }
 if(kind==='fish'){
  let k=sat((p-j*.193)/(2.13+(dir>0?.19:0))), env=e(k/.14)*e((1-k)/.26);
  let u=k*pi,x0=a.x+a.w*.5,y0=a.y+a.h*.5,dx=(dir*26+2*j)*S(u)**2,arc=4*k*(1-k);
  const roll=dir*env*(.24*S(2*u-1.42)+.08*S(5*u)),z=arc*arc*(13+2*j);
  return (x,y)=>{
   let vx=x-x0,vy=y-y0,tail=e((.24-dir*vx/a.w)*1.46);
   let sweep=env*tail*.84*S(u*9+vx*.147*dir);
   let s=vx*C(sweep),d=vy+.11*vx*S(sweep);
   return [x0+dx+s*C(roll)-d*S(roll),y0-z+env*5*S(4*u)+s*S(roll)+d*C(roll),z+.14*vx*S(sweep),1+.16*env*(.5+.5*C(vx*.138+u*5)),1];
  };
 }
 const speed=j?4.7:5.4,u0=j?1302:498;
 return (x,y)=>{
   let f=sat((x-u0)/a.w),w=f*.16*S(time*1.34+.1*x)+f*S(time*speed-f*6);
   return [x-(1-C(w*.47))*f*4,y+w*(j?2.54:1.98)+f*f*S(f*9.3-7*time)*.96,w*3,1+.18*w,1];
 };
}
function buildMesh(a){
 if(a.joint.spine)backbone(a.joint);
 const n=Math.ceil(a.w/1.53),m=Math.ceil(a.h/1.53),v=[],indices=[];
 for(let i=0;i<=m;i++)for(let j=0;j<=n;j++){
   let x=a.x+a.w*j/n,y=a.y+a.h*i/m;
   let h=v.length;v.push([x,y,a.joint.rail?bind(x,y,a.joint.rail):null]);
   if(i*j)indices.push(h-n-2,h-n-1,h,h-n-2,h,h-1);
 }
 a.pts=v;a.dst=new Float32Array(v.length*7);a.elements=Uint16Array.from(indices);
 for(let i=0;i<v.length;i++){a.dst[7*i+3]=v[i][0];a.dst[7*i+4]=v[i][1]}
}

const common=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D printMap,marks,clean;
uniform float time;
uniform float timers[6];
uniform int still;
uniform int item;
uniform float shadowPass;
uniform int portLight;
const vec2 res=vec2(1672.,940.);
out vec4 color;
float sq(float x){return x*x;}
float smooth1(float a,float b,float x){return smoothstep(a,b,x);}
float at(vec2 p,vec2 c,float r){return max(0.,1.-length(p-c)/r);}
float spot(vec2 p,float x,float y,float r){return sq(at(p,vec2(x,y),r));}
vec3 src(vec2 p){return texture(printMap,p/res).rgb;}
vec4 matte(vec2 p){return texture(marks,p/res);}
float noise(vec2 p){
 vec3 p3=fract(p.xyx*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);
}
float fibre(vec2 p){
 vec2 i=floor(p),u=fract(p);u*=u*(3.-2.*u);
 return mix(mix(noise(i),noise(i+vec2(1,0)),u.x),mix(noise(i+vec2(0,1)),noise(i+1.),u.x),u.y);
}
mat2 turn(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
`;
const quad=`#version 300 es
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`;
// Grow a clean margin around the silhouette in a separate pass. Bounded
// normalised convolution borrows only from intact neighbouring paper.
const preserve=common+`
void main(){
 vec2 p=gl_FragCoord.xy;
 float m=0.;
 if(p.y<280.&&p.x>1250.||p.x>1390.&&p.y>362.&&p.y<480.||
    p.x>481.&&p.x<698.&&p.y>362.&&p.y<504.||p.x>1240.&&p.x<1410.&&p.y>467.&&p.y<580.||
    p.y>687.&&(p.x<353.||p.x>842.&&p.x<1025.)){
   for(int a=-2;a<=2;a++)for(int b=-2;b<=2;b++){
     m=max(m,matte(p+vec2(a,b)).a);
   }
 }
 float k=1.-smoothstep(.0,.11,m);
 color=vec4(src(p)*k,k);
}`;
const backFill=common+`
uniform sampler2D preserved;
void main(){
 vec2 p=gl_FragCoord.xy;
 if(textureLod(preserved,p/res,0.).a>.997){color=vec4(src(p),0.);return;}
 vec4 m=matte(p);
 if(m.a<.43){
   for(int a=-3;a<=3;a++)for(int b=-3;b<=3;b++){
     vec4 q=matte(p+vec2(a,b));if(q.a>m.a)m=q;
   }
 }
 float group=round(m.g*255./26.);
 vec3 u=vec3(0.);float w=0.;
 for(int i=1;i<7;i++){
   vec4 L=textureLod(preserved,p/res,float(i));
   float k=(1.-w)*smoothstep(.025,.69,L.a);
   if(i==6)k=1.-w;
   u+=k*L.rgb/max(.001,L.a);w+=k;
 }
 vec2 offset=vec2(23.,-43.);
 if(p.x>1200.)offset=vec2(-100.,-1.);
 if(p.x<400.)offset=vec2(314.,-40.);
 if(p.x>800.&&p.x<1010.)offset=vec2(85.,-55.);
 vec3 grain=src(p+offset)-src(p+offset+vec2(3.1,-3.));
 float f=fibre(p*vec2(.176,.319))-.5;
 u+=.35*clamp(grain,-.15,.15)+.09*f;
 color=vec4(u,group*.1);
}`;
const fragment=common+`
vec3 stock(vec2 p){
 vec4 m=texelFetch(clean,ivec2(p),0);
 if(m.a<.01)return src(p);
 int group=int(round(m.a*10.))-2;
 if(group>=0&&(group>=6||timers[group]<0.||still==1))return src(p);
 float foot=1.;
 if(group==3)foot=1.-smoothstep(789.,803.,p.y-.24*(p.x-111.));
 if(group==1)foot=1.-smoothstep(456.,460.,p.y);
 vec3 ground=texture(clean,p/res).rgb;
 if(group==1){
   float px=p.x-1521.,py=p.y-455.;
   vec3 surf=src(vec2(1497.+px*.45,455.+py+sin(px*.37)*1.6));
   ground=mix(ground,surf,smoothstep(435.,450.,p.y));
   float chartLine=1.-smoothstep(.0,1.4,abs(p.x+(.633*p.y)-1789.2));
   ground=mix(ground,vec3(.69,.46,.18),chartLine*.57*(1.-smoothstep(413.,418.,p.y)));
 }
 return mix(src(p),ground,foot);
}
float box(vec2 p,vec2 l,vec2 r,float edge){
 vec2 a=smoothstep(l,l+edge,p)*(1.-smoothstep(r-edge,r,p));return a.x*a.y;
}
float influence(int i){return portLight==i?1.:0.;}
vec3 brighten(vec3 u,float amount){return mix(u,vec3(1.,.945,.61),min(.96,amount));}
float blue(vec3 c){return smoothstep(.08,.4,c.b-c.r);}
float cream(vec3 c){return smoothstep(.76,.966,min(c.r,c.g))*smoothstep(.45,.84,c.b);}
float sparkle(float u){return pow(max(0.,cos(u)),14.);}
vec3 tide(vec2 p,vec3 u,float time){
 // White edges are advected in the incident normal direction, then
 // thinned on the backwash. The masonry and sand never move.
 bool rocks=p.y>149.&&p.y<835.;
 if(!rocks)return u;
 vec2 c=vec2(360.,320.);vec2 r=vec2(183.,59.);
 if(p.x<650.&&p.y>446.){c=vec2(390.,651.);r=vec2(218.,71.);}
 if(p.x>=610.&&p.x<1100.){
  if(p.y<380.){c=vec2(824.,251.);r=vec2(241.,59.);}
  else {c=vec2(883.,574.);r=vec2(208.,66.);}
 }
 if(p.x>=1035.&&p.y<482.){c=vec2(1288.,338.);r=vec2(224.,62.);}
 if(p.x>=1068.&&p.y>=485.){c=vec2(1330.,735.);r=vec2(261.,70.);}
 vec2 rel=(p-c)/r;
 float radius=length(rel);if(radius<.59||radius>1.31||rel.y<-.57)return u;
 float gate=smoothstep(.6,.9,radius)*(1.-smoothstep(1.11,1.3,radius));
 vec2 d=normalize(rel/r);
 float angle=atan(rel.y,rel.x);
 float wave=sin(2.56*time-7.8*radius+cos(angle*13.)*.55+.6*sin(.77*time+.067*p.x));
 float amp=.9+.45*sin(.032*p.x-1.43*time);
 vec3 a=src(p+d*(gate*wave*amp)*1.8);
 float sea=max(cream(u),blue(u)*smoothstep(.36,.6,u.g));
 float tint=max(cream(a),blue(a)*smoothstep(.36,.6,a.g));
 u=mix(u,a,sea*tint*.8);
 return u+vec3(.11,.10,.045)*sea*gate*max(0.,wave)*(.3+.7*cream(a));
}
vec3 glass(vec2 p,vec3 c,float t){
 vec2 d=p-vec2(119.5,449.25);float r=length(d),a=timers[0];
 float m=smoothstep(12.,16.,r)*(1.-smoothstep(84.76,86.22,r));
 if(a>=0.&&still==0){
   float speed=6.2831853*smoothstep(.092,1.72,a)-.166*sin(a*8.)*smoothstep(.0,.13,a)*(1.-smoothstep(.25,1.06,a));
   speed+=.49*sin((a-1.24)*10.2)*smoothstep(1.24,1.62,a)*(1.-smoothstep(1.62,2.83,a));
   c=mix(c,src(turn(-speed)*d+p-d),m);
 }
 float twinkle=sparkle(atan(d.y,d.x)+t*1.86+r*.023);
 float metal=max(0.,c.r-c.b);
 float band=1.-smoothstep(1.,5.,abs(r-79.));
 float ember=a<0.?0.:1.-smoothstep(2.1,2.89,a);
 float shine=twinkle*.59*band+ember*(.72*sparkle((d.x+d.y*.52)*.038+t*3.1)+.09);
 return brighten(c,shine*metal+spot(d,-3.,-4.,11.)*(.44+.45*ember));
}
vec3 falls(vec2 p,vec3 c,float t){
 vec2 q=p-vec2(895.,232.);
 float fac=blue(c)*smoothstep(.56,.8,c.g);
 float run=smoothstep(179.,219.,p.y);
 float shift=(t*(2.45+influence(1)*.86)+.83*fibre(vec2(p.x*.25,p.y*.01)))-sqrt(max(.0,p.y-183.))*.65;
 float streak=fibre(vec2((p.x-.094*p.y)*.64,shift*2.7));
 vec3 art=src(p+vec2(.27*sin(shift*6.28),1.23*sin(shift*6.28)));
 float river=box(p,vec2(842,157),vec2(928,256),7.);
 float foam=box(p,vec2(870,227),vec2(927,261),8.);
 float rapids=box(p,vec2(819,241),vec2(925,292),9.);
 float on=river*max(fac,cream(c));
 vec3 col=mix(c,art,.48*on*max(blue(art),cream(art)));
 col+=vec3(.58,.50,.36)*fac*(river*(streak-.32)+rapids*.56*(fibre(vec2(p.y*.78,p.x*.09+t*3.5))-.31));
 col+=vec3(.92,.97,1.)*foam*blue(c)*.45*sparkle(t*8.+p.x+.41*p.y);
 return col;
}
vec3 billow(vec2 p,vec3 c,float t){
 vec2 f=p-vec2(1409.,542.);
 float inside=box(p,vec2(1390.,469.),vec2(1492.,546.),12.);
 if(inside==0.)return c;
 float soot=smoothstep(.0,.15,c.r-c.g+.07)*smoothstep(.45,.67,c.r);
 float h=max(.0,-f.y),flow=h*.096-t*1.34;
 vec2 off=vec2((2.8*sin(flow)+1.4*sin(flow*.52+t*.19))*min(1.,h/24.),.91*sin(flow*.84+f.x*.087));
 float ember=inside*smoothstep(0.,16.,h)*(1.-smoothstep(6.,17.,f.x+f.y+9.-h*.14))*smoothstep(-30.,-11.,f.x+f.y);
 vec3 shift=src(p+off*ember);
 return mix(c,shift,.8*ember)+vec3(.17,.14,.12)*soot*ember*sin(flow);
}
void main(){
 vec2 p=vec2(gl_FragCoord.x,res.y-gl_FragCoord.y);
 vec3 c=stock(p);float t=time;
 if(p.x<227.&&p.y>326.&&p.y<568.)c=glass(p,c,t);
 else if(p.y>708.&&p.x<370.){
  float amp=timers[3]<0.||still==1?0.:sin(3.14159*timers[3]/4.27);
  float mask=box(p,vec2(49.,763.),vec2(364.,877.),16.)*smoothstep(788.,819.,p.y-.205*(p.x-105.)+24.);
  float phase=p.x*.094-p.y*.117+t*3.2;
  vec2 q=p+mask*(.81+amp*1.76)*vec2(sin(phase+.32*sin(t)),cos(phase*.47-t*.66));
  // Protect both ends of the sample. The moving arms still use their own joint pass.
  float inkEdge=max(texture(clean,p/res).a,texture(clean,q/res).a);
  float waterOnly=1.-smoothstep(.0,.08,inkEdge);
  c=mix(c,stock(q),mask*.88*waterOnly);
  c+=cream(c)*vec3(.07,.08,.15)*amp;
 }else if(p.x>1438.&&p.y>426.&&p.y<478.){
  float a=timers[1];vec2 q=(p-vec2(1521.,455.))*vec2(1.,2.74);float m=length(q);
  float impact=a<0.||still==1?0.:smoothstep(1.24,1.7,a)*(1.-smoothstep(1.73,3.54,a));
  float wave=(1.-smoothstep(50.,86.,m))*(1.+impact*5.)*sin(m*.095-3.1*t);
  c=stock(p+normalize(q+.001)*wave*vec2(1.,.62));
  float rip=exp(-sq((m-15.-(a-1.43)*43.)*.2));
  c=mix(c,vec3(1.,.966,.82),rip*impact*.84*smoothstep(.28,.65,fibre(q*.16)));
  float chord=m*.14-8.*t+1.6*fibre(vec2(p.x*.22,t));
  float foam=impact*(1.-smoothstep(28.,45.,m))*smoothstep(.35,.68,fibre(q*vec2(.27,.12)+vec2(.67,-2.)*a));
  c=mix(c,vec3(.99,.97,.85),foam*.98);
 }else c=tide(p,c,t);
 if(p.x>806.&&p.x<945.&&p.y<294.)c=falls(p,c,t);
 if(p.x>1382.&&p.y>466.&&p.y<546.)c=billow(p,c,t);
 // The dark hands rotate within the rim; the bell, lintel and numerals stay fixed.
 vec2 clk=p-vec2(1295.45,209.6);
 if(length(clk)<15.8){
   float cue=.31+.44*influence(2);
   c=mix(c,src(p-clk+turn(-(floor(t)+smoothstep(.87,.99,fract(t)))*.104719755)*clk),1.-smoothstep(12.7,15.4,length(clk)));
   c=brighten(c,cue*sparkle(.944*t-.043*clk.x));
 }
 if(p.x>181.&&p.x<544.&&p.y<202.){
   vec2 d=p-vec2(358.,154.);
   float lens=pow(max(0.,cos(.962*t-.65)),8.);
   float side=smoothstep(19.,33.,abs(d.x))*(1.-smoothstep(96.,160.,abs(d.x)));
   float ray=(1.-smoothstep(.1,.26,abs(d.y)/(abs(d.x)+6.)))*side*(.4+.55*cos(.962*t+sign(d.x)*1.57));
   c=brighten(c,max(0.,ray)*.84+sq(at(d,vec2(0.),34.))*(lens*1.27+.25+influence(0)*.62));
 }
 if(p.y>454.&&p.y<577.&&p.x>827.&&p.x<966.){
    vec2 d=p-vec2(906.,507.);
    float shine=sparkle(.087*d.x+.036*d.y-t*2.51+.16*sin(.7*t));
    float gold=smoothstep(.5,.91,c.r)*smoothstep(.32,.68,c.g)*(1.-smoothstep(.22,.6,c.b));
    c=brighten(c,(.79*shine+.18*influence(4))*gold);
 }
 if(p.x>396.&&p.x<544.&&p.y>621.&&p.y<681.){
  float value=box(p,vec2(413.,621.),vec2(513.,682.),13.);
  float sea=smoothstep(.3,.7,c.g)*smoothstep(.3,.6,c.b);
  c+=value*sea*vec3(.39,.25,.14)*sparkle(t*4.4+p.y*1.37-p.x*.083+sin(p.x*.2+t*.9));
 }
 if(p.x>1132.&&p.y>495.){
   float lantern=spot(p,1150.,602.,31.)+spot(p,1364.,683.,44.)+spot(p,1447.,641.,49.);
   float warmth=smoothstep(.54,.89,c.r)*(1.-smoothstep(.17,.46,c.b));
   float string=box(p,vec2(1146.,503.),vec2(1398.,628.),11.)*warmth;
   c=brighten(c,lantern*(.45+.13*sin(t*3.4+p.x*.18)+.45*influence(5))+.79*string*sparkle(t*2.5-p.x*.05));
   c+=lantern*vec3(.09,.05,.01);
 }
 color=vec4(c,1.);
}`;
const vert=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec2 pigment;
layout(location=2) in vec2 sheen;
out vec2 uv;
out vec2 shade;
uniform float shadowPass;
void main(){
 gl_Position=vec4(position.xy*vec2(2./1672.,-2./940.)+vec2(-1.,1.),-position.z*.003,1.);
 gl_Position.xy+=shadowPass*vec2(.00067,-.0022)*max(0.,position.z);
 uv=pigment;shade=sheen;
}`;
const coating=common+`
in vec2 uv;
in vec2 shade;
void main(){
 vec4 m=matte(uv);if(m.a<.009||abs(m.r*25.5-float(item))>.48)discard;
 vec2 p=vec2(gl_FragCoord.x,res.y-gl_FragCoord.y);
 float front=1.;
 if(shadowPass>0.){
   color=vec4(.02,.16,.22,.117*shadowPass*m.a*shade.y);
   return;
 }
 // The ink at the breaker lip is in front of the submerged roots.
 if(item<6){
   vec3 surf=src(p);
   float lip=item==5?smoothstep(448.,454.,p.y):smoothstep(781.,797.,p.y-(p.x-121.)*.238);
   front-=lip*smoothstep(.76,.966,min(surf.r,surf.g))*smoothstep(.45,.84,surf.b);
 }
 if(item>=8&&item<=14){
   vec3 ink=src(uv);
   float rim=smoothstep(.15,.43,ink.g-ink.b*.38)*smoothstep(.3,.65,ink.g);
   float mid=smoothstep(.025,.18,abs(ink.r-ink.g));
   float edge=matte(uv-vec2(1.7,0)).a*matte(uv+vec2(1.7,0)).a*matte(uv-vec2(0,1.7)).a*matte(uv+vec2(0,1.7)).a;
   front*=1.-.86*rim*(1.-edge)*(.8+.2*mid);
 }
 float highlight=max(0.,shade.x-1.);
 color=vec4(src(uv)*shade.x+vec3(.18,.16,.07)*highlight,front*m.a*shade.y);
}`;

function program(a,b){
 const pg=g.createProgram();
 for(let [type,body] of [[g.VERTEX_SHADER,a],[g.FRAGMENT_SHADER,b]]){
  const shader=g.createShader(type);g.shaderSource(shader,body);g.compileShader(shader);
  if(!g.getShaderParameter(shader,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(shader));
  g.attachShader(pg,shader);g.deleteShader(shader);
 }
 g.linkProgram(pg);
 if(!g.getProgramParameter(pg,g.LINK_STATUS))throw Error(g.getProgramInfoLog(pg));
 g.useProgram(pg);
 let loc={pg};
 for(let k of ['time','timers[0]','item','shadowPass','still','portLight','printMap','marks','clean'])loc[k]=g.getUniformLocation(pg,k);
 ['printMap','marks','clean'].forEach((k,i)=>g.uniform1i(loc[k],i));
 return loc;
}
function sheet(slot,src){
 g.activeTexture(g.TEXTURE0+slot);
 const tex=g.createTexture(),tx=g.TEXTURE_2D;
 g.bindTexture(tx,tex);
 for(let i of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(tx,i,g.CLAMP_TO_EDGE);
 for(let i of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(tx,i,g.LINEAR);
 if(src)g.texImage2D(tx,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,src);
 else g.texImage2D(tx,0,g.RGBA,W,H,0,g.RGBA,g.UNSIGNED_BYTE,null);
 return tex;
}
function boot(ref){
 g=film.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
 if(!g)throw Error('WebGL 2 unavailable');
 g.disable(g.DEPTH_TEST);g.disable(g.BLEND);g.disable(g.DITHER);
 sheet(0,ref);sheet(1,plate);
 const substrate=sheet(2,null),f=g.createFramebuffer();
 g.bindFramebuffer(g.FRAMEBUFFER,f);
 const buf=sheet(3,null);g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,buf,0);
 let source=program(quad,preserve);g.drawArrays(g.TRIANGLES,0,3);
 g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,substrate,0);
 g.generateMipmap(g.TEXTURE_2D);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);
 under=program(quad,backFill);g.uniform1i(g.getUniformLocation(under.pg,'preserved'),3);
 g.drawArrays(g.TRIANGLES,0,3);g.deleteTexture(buf);g.deleteProgram(source.pg);g.bindFramebuffer(g.FRAMEBUFFER,null);g.deleteFramebuffer(f);
 ground=program(quad,fragment);puppet=program(vert,coating);
 for(let a of actors){
   if(!a.dst)buildMesh(a);
   a.vao=g.createVertexArray();g.bindVertexArray(a.vao);
   a.buf=g.createBuffer();g.bindBuffer(g.ARRAY_BUFFER,a.buf);g.bufferData(g.ARRAY_BUFFER,a.dst.byteLength,g.DYNAMIC_DRAW);
   for(let [k,n,b] of [[0,3,0],[1,2,12],[2,2,20]]){g.enableVertexAttribArray(k);g.vertexAttribPointer(k,n,g.FLOAT,false,28,b)}
   g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,g.createBuffer());g.bufferData(g.ELEMENT_ARRAY_BUFFER,a.elements,g.STATIC_DRAW);
 }
 g.bindVertexArray(null);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA);
 let err=g.getError();if(err)throw Error('Chart GL '+err);
 ready=true;perf='ok';
}
film.addEventListener('webglcontextlost',event=>{event.preventDefault();loss=true;ready=false;perf='context lost'});
film.addEventListener('webglcontextrestored',()=>{loss=false;redraw()});
const timer=new Float32Array(6);
function draw(c,t,pulses,still,lit){
 const src=document.getElementById('chart');
 if(!src?.naturalWidth)return;
 if(!ready&&!loss){try{boot(src)}catch(error){loss=true;perf=String(error);console.warn(perf)}}
 for(let i=0;i<6;i++){
   let ember=pulses.has(i),d=t-pulses.get(i);
   if(ember&&d>=scope[i])pulses.delete(i);
   timer[i]=ember&&d<scope[i]&&d>=0?d:-1;
 }
 if(ready){
   g.disable(g.BLEND);g.useProgram(ground.pg);g.uniform1f(ground.time,still?0:t);
   g.uniform1i(ground.still,Number(still));g.uniform1i(ground.portLight,lit);
   g.uniform1fv(ground['timers[0]'],timer);g.drawArrays(g.TRIANGLES,0,3);
   g.enable(g.BLEND);g.useProgram(puppet.pg);
   for(let a of actors){
     if(a.group>=0&&(timer[a.group]<0||still))continue;
     const fn=pose(a,still?0:t,timer[a.group]);
     for(let i=0;i<a.pts.length;i++){
      const v=a.pts[i],p=fn(v[0],v[1],v[2]),b=7*i;
      a.dst[b]=p[0];a.dst[b+1]=p[1];a.dst[b+2]=p[2];a.dst[b+5]=p[3];a.dst[b+6]=p[4];
     }
     g.bindVertexArray(a.vao);g.bindBuffer(g.ARRAY_BUFFER,a.buf);g.bufferSubData(g.ARRAY_BUFFER,0,a.dst);
     g.uniform1i(puppet.item,a.id);
     if(a.joint.kind==='fish'||a.joint.kind==='gull'){
       const f=e(timer[a.group]/.3)*e((scope[a.group]-timer[a.group])/.42);
       g.uniform1f(puppet.shadowPass,a.joint.kind==='fish'?f:f*.69);
       g.drawElements(g.TRIANGLES,a.elements.length,g.UNSIGNED_SHORT,0);
       g.uniform1f(puppet.shadowPass,0);
     }
     g.drawElements(g.TRIANGLES,a.elements.length,g.UNSIGNED_SHORT,0);
   }
   g.bindVertexArray(null);c.drawImage(film,0,0);
 }else c.drawImage(src,0,0);
 bridge(c);
 if(!still)spindrift(c,timer);
}
function bridge(c){
 // Six dressed steps on rock footings link the inshore end to the lane.
 c.save();c.translate(346,570);c.scale(1/3,1/3);c.lineJoin='round';c.lineCap='round';
 const ink=(path,fill,edge,width=1.8)=>{let b=new Path2D(path);if(fill){c.fillStyle=fill;c.fill(b)}if(edge){c.lineWidth=width;c.strokeStyle=edge;c.stroke(b)}};
 ink('M166 392Q234 347 269 351Q329 360 369 330L468 298L481 318Q443 356 385 355L303 379Q247 389 158 379','#44352587');
 ink('M164 385Q218 352 265 352Q319 358 352 330L424 301L438 319L373 349Q346 367 298 373Q232 369 178 390','#e3b24e','#906024',2.2);
 ink('M178 385Q217 358 266 361Q314 369 354 340L419 310','#ffd981','#f9d984',4);
 ink('M328 344L365 321L395 313L390 328L345 355Z','#ab6827','#745023',2);
 for(let j=0;j<21;j++){
   let x=193+j*7.7,y=376-(x-190)*.175+7*S(j*3.2)-3*C(j*.34);
   ink('M'+x+' '+y+'l'+(3+2*S(j*8))+' -1',null,j%2?'#9e662e':'#ffe99d',1.45+1.23*S(j*4));
 }
 // The feather lies over the footpath.
 c.save();c.clip(new Path2D('M121 351L147 366Q179 354 225 321L232 330Q209 386 148 391L137 404L129 388L110 369Z'));
 c.drawImage(document.getElementById('chart'),346,570,261,175,0,0,783,525);c.restore();
 for(let j=0;j<6;j++){
   let x=336+j*12.7,y=331-j*4.23;
   c.save();c.translate(x,y);
   ink('M0 5L12 0L42 11L43 16L32 20L2 10Z','#583320','#391e15',2);
   ink('M0 5L13 -1L43 10L32 15Z',j%2?'#e59637':'#f1ae4e','#6e3715',1.8);
   ink('M3 5L11 1L37 10',null,'#ffe898',2.1);
   ink('M12 5l2 1m13 5l2 1',null,'#6a361c',2.4);
   c.restore();
 }
 ink('M404 360L400 346L410 332L427 328L438 337L437 354L421 359Z','#615043','#30211a',3);
 ink('M400 346L410 332L426 328L434 336L420 334L414 351Z','#dcac5c');
 ink('M398 310L398 289L401 285L408 287L408 307L405 312Z','#945522','#39211a',2.5);
 ink('M401 287L405 287M401 292L401 306',null,'#ffde7f',2.7);
 ink('M376 326L375 304L380 301L385 304L385 322L382 325Z','#8a4922','#381f15',2.4);
 ink('M378 305Q397 312 403 290Q423 306 452 292',null,'#381e14',4);
 ink('M378 304Q397 310 403 289Q423 304 452 291',null,'#ffda80',1.7);
 ink('M379 307L379 318M451 291l4 -1',null,'#ffe8aa',2.6);
 c.restore();
}
// Ink drops leave in ballistic fans; gravity returns each to the breakers.
function spindrift(c,timer){
 function burst(x,y,a,spread,count,amp=1){
  if(a<0||a>1.15)return;
  c.save();
  for(let n=0;n<count;n++){
    let age=a-.174*(.5+.5*C(n*13.7)),vx=spread*S(n*13.92),vy=amp*(40+26*(1+C(n*12.91)));
    if(age<=0||age>vy/127)continue;
    const px=x+vx*age+S(n*5.7)*spread*.18,py=y-age*(vy-127*age);
    const v=Math.atan2(254*age-vy,vx);
    c.save();c.translate(px,py);c.rotate(v);c.scale(1+Math.abs(vy-254*age)*.015,1);
    c.globalAlpha=e(age*21)*e((vy/127-age)*17)*.93;c.beginPath();c.moveTo(-2.2,0);
    c.bezierCurveTo(.8,-.4,.51,-1.7,1.58,-.5);c.bezierCurveTo(2.2,1.48,.5,1.35,-2.2,0);
    c.fillStyle=n%4?'#fffbd9':'#5cc8c3';c.fill();c.restore();
  }c.restore();
 }
 burst(1521,455,timer[1]-1.4,116,43,1.24);burst(1522,455,timer[1]-2.38,73,18,.91);
 burst(129,807,timer[3]-.45,88,21);burst(177,826,timer[3]-.09,92,28,1.15);burst(299,854,timer[3]-.94,54,17,.81);
 burst(163,828,timer[3]-2.9,68,22,.86);
 for(let a of actors)if(a.joint.kind==='fish'){
  const at=timer[a.group]-a.joint.j*.193;
  burst(a.x+a.w*.5,a.y+a.h*.5,at-.099,38,7,.54);burst(a.x+a.w*.5,a.y+a.h*.5,at-1.72,48,9,.64);
 }
}
return {draw,scope,film,check:()=>({ready,perf,count:actors.length,gl:g?.getError(),finite:actors.every(a=>a.dst?.every(Number.isFinite))})}
})();
;
