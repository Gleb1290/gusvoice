const seaRoom=(()=>{

// Camera match in the coordinates of the original painting (positive y down).
// Each pair lies on the bottom edge of a solid. The little gaps under the pier
// are open sea. Never paint across them with a single silhouette.
const shore=[
 [0,687.7],[551,687.7],[552,727.4],[570,727],[580,727.5],[586,726.3],[590,727.4],[598,727.6],[604,726.7],[611,726.7],[616,726.4],[622,727.6],[630,726.8],[643,726.5],[651,725.7],[662,725.5],[668,725],[671,722],[674,723],[675,737.5],[680,739.4],[693,740.8],[703,740],[710,739.4],[714,741],[728,742.2],[745,742.5],[760,741.3],[770,739.5],[784,738],[790,737],[797,736],[802,735],[811,738],[817,739.5],[823,741],[830,742.5],[841,742.8],[849,744.6],[856,743.8],[861,744.3],[867,746.9],[879,748.6],[888,747.5],[896,749],[905,747],[908,751.6],[916,752.8],[927,753.8],[944,754.4],[952,753.2],[967,754.6],[977,754.7],[988,753.6],[996,752],[1006,754],[1011,751.6],[1020,753.2],[1028,753.2],[1042,750],[1050,752],[1061,752],[1076,750],[1084,749],[1090,750.4],[1095,749],[1105,750.5],[1115,749.8],[1124,750.8],[1134,749.6],[1144,749.5],[1153,747],[1165,748],[1172,749],[1184,749.4],[1194,746.1],[1199,744.8],[1212,744.3],[1225,745.5],[1230,745],[1258,745],[1273,741.7],[1324,741.4],[1349,743],[1365,744.5],[1397,743.8],[1413,744],[1436,747],[1478,746],[1496,749],[1545,745.5],[1563,742.8],[1618,742.8],[1656,743.1],[1672,743.3]
];
// x of axis, unperturbed contact, footprint half-width, exposure
const posts=[
 [1208,747.3,12.1,.78],[1254.5,753.3,15,.88],[1310.6,763.7,17.4,.91],
 [1411.8,775.2,18.9,1],[1509.2,803.1,24.9,1],[1624.7,783.4,22.9,.8],
 [1369.1,752.2,12.9,.19],[1456.3,764.6,14.7,.22],[1544.5,771.6,15.2,.24]
];
const postsN=posts.length;
function coastBuffer(){
 const buf=new Float32Array(1672*4);
 for(let i=0,k=1;i<1672;i++){
   const x=i+.5;
   while(k<shore.length-1&&x>shore[k][0])k++;
   const [x0,y0]=shore[k-1],[x1,y1]=shore[k];
   let h=y0+(y1-y0)*(x-x0)/(x1-x0);
   let solid=0,base=0,side=0;
   for(const [a,b,r,l] of posts){
     const u=(x-a)/r;
     if(Math.abs(u)>=1||b+2<base)continue;
     base=b;side=u;
     solid=b+Math.sqrt(1-u*u)*r*(b-687)/1050;
     if (l<.4)side+=4;
   }
   buf.set([h,solid,base,side],4*i);
 }
 return buf;
}

let wet=document.createElement('canvas'), gl, program, count, density, renderer, uClock,uLevels;
const output=document.getElementById('frame'),paint=output.getContext('2d',{alpha:false});
const ref=document.getElementById('base');
const clamp=(lo,x,hi)=>Math.max(lo,Math.min(x,hi));
function setup(scale=2) {
 density=scale;
 wet.width=1672*scale;wet.height=280*scale;
 gl=wet.getContext('webgl2',{alpha:true,antialias:false,premultipliedAlpha:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
 if(!gl)throw Error('Для живой воды нужен WebGL 2. Пока открыт исходный рисунок.');
 const dbg=gl.getExtension('WEBGL_debug_renderer_info');
 renderer=dbg?gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL):'WebGL2';
 gl.disable(gl.DITHER);gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
 gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
 program=gl.createProgram();
 function attach(type,id){
   let s=gl.createShader(type);
   gl.shaderSource(s,document.getElementById(id).textContent);
   gl.compileShader(s);
   if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
   gl.attachShader(program,s);
 }
 attach(gl.VERTEX_SHADER,'vs');attach(gl.FRAGMENT_SHADER,'fs');
 gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 gl.useProgram(program);
 let loc=n=>gl.getUniformLocation(program,n);
 lampSea=loc('rotor');gl.uniform1i(loc('pilings'),posts.length);uClock=loc('time');uLevels=loc('contactAt[0]');
 const nx=scale===1?768:1220, ny=scale===1?211:392;
 gl.uniform1i(loc('nx'),nx);gl.uniform1i(loc('ny'),ny);
 gl.uniform1f(loc('density'),density);gl.uniform4fv(loc('pile[0]'),posts.flat());
 let indices=new Uint32Array(6*nx*ny);
 for(let y=0,k=0;y<ny;y++){
   for(let x=0;x<nx;x++){
     let a=y*(nx+1)+x, b=a+nx+1;
     indices[k++]=a;indices[k++]=b;indices[k++]=a+1;
     indices[k++]=a+1;indices[k++]=b;indices[k++]=b+1;
   }
 }
 count=indices.length;
 const mesh=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh);
 gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
 const T=gl.TEXTURE_2D;
 function sampler(n,i,mode,filter){
   gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(T,gl.createTexture());
   gl.uniform1i(loc(n),i);
   gl.texParameteri(T,gl.TEXTURE_MIN_FILTER,filter);gl.texParameteri(T,gl.TEXTURE_MAG_FILTER,filter===gl.NEAREST?gl.NEAREST:gl.LINEAR);
   gl.texParameteri(T,gl.TEXTURE_WRAP_S,mode);gl.texParameteri(T,gl.TEXTURE_WRAP_T,mode);
 }
 sampler('paper',0,gl.CLAMP_TO_EDGE,gl.LINEAR);
 gl.texImage2D(T,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,ref);
 sampler('pigments',1,gl.REPEAT,gl.LINEAR_MIPMAP_LINEAR);
 let seed=120426;
 const pattern=new Uint8Array(512*512*4);
 for(let i=0;i<pattern.length;i++) {
   seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
   pattern[i]=seed&255;
 }
 gl.texImage2D(T,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,pattern);
 gl.generateMipmap(T);
 sampler('coast',2,gl.CLAMP_TO_EDGE,gl.NEAREST);
 gl.texImage2D(T,0,gl.RGBA32F,1672,1,0,gl.RGBA,gl.FLOAT,coastBuffer());
 gl.viewport(0,0,wet.width,wet.height);gl.clearColor(0,0,0,0);setupShore();
}
function seaPass(t){
 gl.uniform2fv(lampSea,headingAt(t));sail(gl,t);
 gl.uniform4fv(uLevels,waterLevels(t));gl.uniform1f(uClock,t);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
 gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);
}
function compose(t,original=false){
 if(!original)surface(t);
 paint.drawImage(ref,0,0);
 if(!original)paint.drawImage(wet,0,660,1672,280);
}
// Read the same wave trains as the vertex pass. The local free surface
// at a support and its earlier crest are needed even when nearer water
// temporarily hides the contact point.
const H=3.24,F=1050,horizon=687.2;
const smooth=(a,b,x)=>{const u=clamp(0,(x-a)/(b-a),1);return u*u*(3-2*u)};
const spectrum=[
 [.562,1,4.95,.153,.82],[-.847,1,3.58,.118,3.83],[.057,1,2.91,.068,5.63],[-1.82,.81,2.24,.057,2.24],[1.28,.6,1.83,.037,1.31],
 [-.439,1,.897,.013,.451],[.088,1,.705,.010,2.883],[.297,1,.534,.005,3.731],[-.067,-1,1.81,.021,1.13],
 [.513,1,8.81,.063,0,true],[.703,1,6.26,.072,0,true],[.454,1,4.93,.058,0,true]
];
function waveTrain([x,y,r]){
 const d=y-horizon,z=H*F/d,X=(x-836)*z/F;
 const b=z-H*F/(803.1-horizon),a=X-673.2*H/(803.1-horizon);
 const atten=(.56+.44*smooth(49,209,d))*(1-.45*smooth(1090,1300,x)*(1-smooth(122,198,d)));
 return spectrum.map(([dx,dz,L,amp,phase,local])=>{
   const k=2*Math.PI/L,omega=Math.sqrt(9.81*k),f=k/Math.hypot(dx,dz);
   const A=amp*(local?smooth(64,113,d)*(1-smooth(145,251,d))*Math.exp(-.073*(.842*a-.54*b)**2):atten*smooth(.22,1,L*d*d*.000080));
   const phi=local?f*(dx*a+dz*b)+omega*3.159+Math.PI/2:f*(dx*X+dz*z)+phase;
   return [A,phi,omega*.343,f*dx];
 });
}
const resonances=posts.map(waveTrain);
const levels=new Float32Array(4*posts.length);
function waterLevels(t) {
 resonances.forEach((train,n)=>{
   let h=0,vel=0,tilt=0,wet=0,old=0;
   for(const [a,phi,w,kx] of train){
     const u=phi-w*t;
     h+=a*Math.sin(u);vel-=a*w*Math.cos(u);tilt+=a*kx*Math.cos(u);
     wet+=a*Math.sin(u+.46*w);old+=a*Math.sin(u+.91*w);
   }
   levels[n*4]=h;levels[n*4+1]=vel;levels[n*4+2]=tilt;
   levels[n*4+3]=Math.max(h,wet-.008,old-.023);
 });
 return levels;
}

// Calibrated against the horizon, not the top of the inked splash.
// Contact x, y, breadth of the mouth in pixels, headroom at full pressure,
// preferred horizontal run of the tongue, relative exposure, water depth ID.
const cuts=[
 [583,727,18,6,2,.66,0],
 [644,726.3,25,20,10,.88,0],
 [662,727.7,16,15,12,.67,0],
 [711,741.3,18,9,3,.74,1],
 [770,743.8,24,12,8,.81,1],
 [798,744.1,38,33,16,1,1],
 [858,747.1,25,19,9,.85,2],
 [882,750.1,16,12,3,.71,2],
 [938,754.9,22,6,0,.52,3],
 [1010,754.1,25,12,5,.82,4],
 [1046,752.4,19,8,-2,.68,4],
 [1079,751,24,17,11,.88,5],
 [1137,751.4,16,7,0,.49,6],
 [1161,745.5,19,9,6,.49,6]
];
const shoals=cuts.map(([x,y])=>waveTrain([x,y]));
function tide(train,at) {
 let h=0,vel=0,acc=0;
 for(const [a,phi,w] of train){
   const f=phi-at*w, v=a*Math.sin(f);
   h+=v;vel-=w*a*Math.cos(f);acc-=w*w*v;
 }
 return [h,vel,acc];
}
// Detect real crests from the incident train. Use a fixed time lattice for
// deterministic seeking. Old packets are discarded when their wash subsides.
function getSet(lo,hi) {
 const set=[];
 for(let i=0;i<cuts.length;i++){
   const train=shoals[i], c=cuts[i];
   let v0=tide(train,lo)[1];
   for(let j=1;j<=Math.round(10*(hi-lo));j++){
     const now=lo+j*.1,v1=tide(train,now)[1];
     if(v0>0&&v1<=0){
       let a=now-.1,b=now;
       for(let n=0;n<11;n++){let m=(a+b)*.5;if(tide(train,m)[1]>0)a=m;else b=m}
       const crest=(a+b)*.5,[h,,acc]=tide(train,crest),before=tide(train,crest-.87);
       const power=clamp(.08,((h-before[0])*2.3+h*1.78-acc*.22)*(i<3?4.7:1.88),1.03);
       if(h>-.025)set.push({i,crest,h,power});
     }
     v0=v1;
   }
 }
 return set;
}
// Column survey. Above "safe" the paint belongs to dry rock, snow or sky.
// Interruptions mark real lips in front of the channels.
const safe=[
 [496,722],[550,714],[562,717],[574,715],[584,707],[597,706],[603,710],[618,709],
 [629,704],[637,697],[647,695],[657,694],[665,691],[678,691],[683,690],[690,688],[696,688],[704,690],[710,696],[716,705],[721,720],
 [727,727],[734,731],[751,729],[759,718],[775,718],[781,708],[790,696],[798,691],[805,680],[817,677],[828,676],[838,683],[841,687],
 [851,700],[862,703],[871,699],[881,705],[898,708],[905,730],[915,737],[929,742],[952,742],[964,739],[977,737],[996,731],[1002,725],[1020,728],[1038,731],[1050,733],[1061,730],[1071,723],[1096,720],[1103,708],[1111,709],[1115,724],[1129,738],[1136,743],[1142,727],[1147,720],[1167,716],[1179,722],[1189,736],[1196,744]
];
const toe=[
 [496,728.5],[555,727.8],[565,727.6],[574,728.1],[583,727.2],[595,727.7],[608,727.3],[623,726.2],[632,727.3],[643,726.8],
 [657,727.9],[663,729.6],[666,733.8],[669,736.8],[673,737.4],[681,739.4],[698,741.3],[706,740.3],[722,741.6],[731,742.9],[748,743.8],[764,742.9],[771,743.6],[779,744.8],[798,743.6],[812,742.8],[824,742.5],[833,743.1],[843,745.5],[855,746.9],[873,747.5],[881,750.8],[893,749.8],[902,748.6],[909,751.7],[926,754.3],[944,755.5],[951,753.3],[965,754.3],[980,755.1],[999,753.3],[1015,755.1],[1024,752.9],[1038,751.8],[1052,751.4],[1063,752.7],[1076,751.2],[1088,750.2],[1113,751.8],[1137,751.2],[1154,750.4],[1160,748.6],[1172,750],[1181,751.1],[1196,748.6]
];
function heightAt(data,x){
 for(let j=1;j<data.length;j++){
  const [to,t]=data[j], [from,s]=data[j-1];
  if(x<=to)return s+(t-s)*clamp(0,(x-from)/(to-from),1);
 }
 return data[data.length-1][1];
}
function survey(){
 const arr=new Float32Array(704*4);
 for(let i=0;i<704;i++){
   let x=i+496.5,n=1;
   while(n<cuts.length-1&&x>cuts[n][0])n++;
   const blend=smooth(cuts[n-1][0],cuts[n][0],x);
   arr.set([heightAt(safe,x),heightAt(toe,x),n-1,blend],i*4);
 }
 return arr;
}
const tides=new Float32Array(cuts.length*4);
function tideTable(t) {
 for(let n=0;n<cuts.length;n++){
   const train=shoals[n], sc=(cuts[n][1]-horizon)/H;
   let [h,s]=tide(train,t);
   let was=tide(train,t-.61)[0],old=tide(train,t-1.11)[0];
   tides.set([h*sc,s*sc,Math.max(h,was-.018,old-.038)*sc,was*sc],n*4);
 }
 return tides;
}

// A fan of water follows a sloping fissure. Quantities are in world
// metres, expressed below in units of a projected pixel at the impact.
// Project the sheet, its free tips and the rebound into a compact splat
// field. The surface pass shades their union, never individual discs.
const points=new Float32Array(10*50000);
let used=0, events=[],windowNo=-1e9;
const sqr=a=>a*a;
const sin=Math.sin,cos=Math.cos,exp=Math.exp,pow=Math.pow;
let hub=0,level=0;
function fluid(x,h,z,r,s,dx,dy,volume,foam,air,trail) {
 const inv=1/(1+z/F),len=1/(Math.sqrt(dx*dx+dy*dy)+.0001);
 const px=836+(hub-836+x)*inv, py=horizon+(level-horizon-h)*inv;
 if(px<498||px>1190||py<661||py>787||r<.06||s<.06)return;
 const i=used;used+=10;
 points[i]=px;points[i+1]=py;points[i+2]=r*inv;points[i+3]=s*inv;
 points[i+4]=dx*len;points[i+5]=dy*len;
 points[i+6]=volume;points[i+7]=foam;points[i+8]=air;points[i+9]=trail;
}
function burst({crest,i,h:signal,power},t){
 const age=t-crest;if(age< -1.82||age>4.8)return;
 const [cx,cy,w,jet,drift,exposure]=cuts[i];
 hub=cx;level=cy;
 const zoom=(cy-horizon)/H;
 const g=9.81*zoom*.68*.68;
 const random=crest*37.217+i*16.493;
 let seed=(Math.floor(crest*10000)^((i+1)*1376312589))|0;
 const rnd=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296};
 const head=jet*(.091+.95*power);
 const depth=17+15*power;
 const phase=Math.sqrt(2*head/g);
 const width=w*(.62+.38*power);
 const rise=tides[i*4];
 const intensity=.66+.38*power;
 // Incoming comb is initially parallel to the shore. In shallow water
 // the centre breaks first and two arms peel off along the foot of the rock.
 for(let k=0;k<=46;k++){
   let u=(k-23)/23;
   let a=age+.29-.30*u*u-.14*u;
   const surf=smooth(-1.28,-.38,a)*(1-smooth(.06,.68,a));
   const along=sin(5*u+random-.83*t)*.75+.48*sin(13*u+1.6*t+random);
   if(surf>.002){
     let z=Math.min(a,0)*zoom*2.63;
     let x=width*1.14*u+z*(.12+drift*.008)+1.2*along;
     let h=rise*.18+surf*(.46+1.89*power)*(1-u*u)+along*.71-.9;
     let fade=surf*(1-u*u)*intensity*(.65+.43*sin(u*7.9+random+t)+.29*sin(15.7*u+random*.59));
     fluid(x,h,z,6,3.98,1,.05*along,.153*fade,.014*fade,0,.076*fade);
     fluid(x,h+1.1,z,4.2,1.28,1,-.14*along,0,(.186+.107*along)*fade,0,0);
   }
   const back=age-.53-.49*phase-.36*u*u;
   if(back>-.7&&back<2.82){
     let f=smooth(-.68,.22,back)*(1-smooth(.48,2.79,back))*smooth(1.,.0,Math.abs(u));
     let z=-zoom*(.22+1.66*Math.max(0,back))*(1-.41*u*u);
     let x=width*1.64*u+drift*.33+along*2.5;
     let s=sin(9*u+3*t+i);
     fluid(x,.27*rise+.9*along,z,7,3.6,1,.16*s,.055*f,.057*f,0,.29*f);
     fluid(x,.21*rise+.97*along,z-4,5.25,1.4,1,.14*s,0,(.16+.11*s)*f,0,.073*f);
   }
 }
 // The head is a sequence of connected sections with different release times.
 // Gravity peels the sheet off its face. An inclined channel throws it sideways.
 const n=48;
 for(let k=0;k<=n;k++){
   const u=2*k/n-1;
   let corners=sin(9*u+random)+.53*sin(18.9*u+4*random)+.38*sin(31*u+random*.314);
   const taper=Math.max(0,1-sqr(u));
   let force=(.18+.82*exp(-sqr((u-.28)*1.55))+.135*corners)*pow(taper,.32);
   const dt=age+.214-.148*u-.092*u*u-.054*corners;
   const peakH=Math.max(.31,head*force);
   const apex=.69*phase+.31*Math.sqrt(2*peakH/g);
   const cycle=dt/Math.max(.166,apex);
   const impulse=clamp(0,cycle*(2-cycle),1);
   const up=impulse*peakH;
   const down=smooth(1,1.86,cycle);
   const moving=smooth(-.16,.19,dt)*(1-smooth(1.53,2.23,cycle));
   const volume=taper*moving;
   const forward=drift*(.3+.7*power)*force*(.5+.5*impulse);
   const root=width*u*.98+(1+sin(random+u*5.2))*.78+drift*.12;
   const run=forward*(.75-.55*down)+.12*drift*impulse;
   const foot=rise*.41+sin(u*9+t*2.61)*.37;
   const wall=root+run;
   // Points on the face provide a rising jade sheet and twisted foam filaments.
   const rows=Math.max(3,Math.ceil(1+jet*.64));
   if(volume>.002)for(let l=0;l<=rows;l++){
     const v=l/rows;
     let x=root+run*(v*(1.61-.61*v))+1.16*sin(u*8.74-v*3.1+t*2.08)*v;
     let h=foot+up*v-1.6*(1-v);
     let z=depth*(-.08+v*.29)*impulse-12*down*v*v+u*6;
     let skin=sin(19.9*u+3.75*v+random-.86*age)+.56*sin(37.4*u+6*v-4*age+2.1);
     let veins=smooth(.56,1.5,skin)*(.27+.66*v);
     let mass=(.162+.018*skin)*volume*intensity*clamp(.17,(1+up)/(rows*1.1),1.38);
     fluid(x,h,z,3.31,2.81,.61+.12*skin,-1,mass,mass*.75*veins,0,mass*.09);
   }
   // A narrow film is retained along the path from the foot to the highest
   // wet point. Suspend it at its true maximum, let it drain from the top.
   if(k%2===0&&jet>=9){
     const peakDt=dt-apex;
     const dark=smooth(-.23,.25,peakDt)*(1-smooth(.52,2.96,peakDt))*taper*power;
     if(dark>.012){
       const retained=peakH*(1-.38*smooth(.28,2.4,peakDt));
       const maxRun=drift*(.3+.7*power)*force*.75+.12*drift;
       for(let j=0;j<10;j++){
         const v=(j+.26)*.097;
         const x=root+maxRun*(v*(1.61-.61*v));
         const h=retained*v+.52*corners;
         fluid(x,h,depth*(-.08+v*.29)+u*6,5.1,4.35,.61,-1,0,0,0,dark*(.265-.136*v));
       }
     }
   }
   // The lip loses continuity after the crest and sheds the finest spray.
   const fringe=volume*(.73+.33*corners)*(.85+.16*power)*smooth(.0,.27,impulse);
   if(fringe>.001) {
     const arc=sin(13*u+random+age*2.2);
     let z=depth*.27*impulse-12*down+u*6;
     let thickness=1.32+.54*arc+.51*power;
     fluid(wall,foot+up,z,3.88,thickness*1.19,1,-.37+.53*u,0,.38*fringe,.032*fringe,0);
     fluid(wall-.31,foot+up+.48*arc,z-1,2.19,1.13,1,-.37+.53*u,0,.55*fringe,.056*fringe,0);
   }
   const sheet=exp(-sqr((age-.86-phase*.64)*1.87));
   if(sheet>.003){
     const x=root*1.25+.42*forward;
     const height=sheet*(.5+peakH*.175);
     const f=taper*sheet;
     fluid(x,height*.32+foot,-1,5,3.31,1,.07*corners,.103*f,.058*f,0,.27*f);
     fluid(x,height+foot,-2,3.25,1.47,1,.21*corners,0,(.183+.196*corners)*f,0,0);
   }
 }
 // A connected sheet climbs the actual bevel, then drains back down
 // through the cracks. The upper edge slows before the foot loses water.
 if(i===5||i===1||i===6||i===11){
   const baffle=i===5?19.9:i===1?19.2:i===11?10.4:10.1;
   const hit=age+.16;
   const maxHeight=head*(i===5?1.03:.78);
   const vel=hit/Math.max(.38,phase);
   const crestH=maxHeight*clamp(0,vel*(2-vel),1);
   const spent=smooth(.98,1.77,vel);
   const decay=maxHeight*.72*exp(-sqr((vel-1.42)*1.32));
   const span=Math.max(crestH,decay);
   const density=smooth(-.11,.33,hit)*(1-smooth(1.43,2.52,vel))*power;
   if(density>.002)for(let k=0;k<29;k++){
     const u=k/28;
     const tip=sin(u*19.7+t*4.8+random)*.075+.084*sin(u*8.6+random);
     const mid=span*(.96-.61*u+tip);
     const runback=sin(u*18+random)*1.18+sin(u*32+age*7.9)*.54;
     const curtains=smooth(-.04,.64,runback);
     const opacity=density*(1.-smooth(.68,1.,u))*(1.-spent*(.68-.45*curtains));
     for(let j=0;j<=16;j++){
       const v=j/16;
       const h=mid*v+.44*rise-1.4*(1-v);
       const x=baffle+.52*h-u*width*.71+.94*sin(12*u+v*1.98-t*.7)+1.4;
       const stain=opacity*clamp(.24,(mid+2)/20,1);
       fluid(x,h,-v*spent*3,3.8,2.4,.51,-1,stain*.185,stain*(.021+.042*curtains),0,stain*.16);
     }
     fluid(baffle+.52*mid-u*width*.71+1.4,mid+.32*rise,0,2.94,1.48,1.,-.74,0,opacity*(.27+.29*curtains),0,.19*opacity);
   }
 }
 // Free-flight tails split into irregular clusters. Acceleration is in metres,
 // projected through the same perspective camera as the wave mesh.
 const clusters=jet>22?31:jet>13?18:9;
 for(let k=0;k<clusters;k++){
   const u=rnd()*1.84-.91;
   const col=(.26+.74*exp(-sqr(1.58*(u-.21))))*(.72+.57*rnd());
   const onset=age+.14-.237*rnd()-.23*u;
   const h0=head*col;
   const acceleration=g*(.95+.13*rnd());
   const vy=Math.sqrt(2*acceleration*h0)*(.97+.264*rnd());
   const vx=(drift*col*.43+(-.41+rnd()*.79)*width)/Math.max(.52,phase);
   const vz=(rnd()-.55)*26;
   const x0=width*.84*u+col*drift*.34;
   const size=(.69+1.16*rnd())*clamp(.69,jet/20,1);
   const count=3+Math.floor(rnd()*5);
   for(let j=0;j<count;j++){
     let dt=onset-.177*j/count;
     let vxj=vx+(rnd()-.5)*8,vyj=vy*(.85+.22*rnd()),vzj=vz+(rnd()-.5)*12;
     let x=x0+vxj*dt-.94*dt*dt;
     let h=vyj*dt-acceleration*dt*dt*.5;
     let z=dt*vzj;
     let speed=vyj-acceleration*dt;
     const sizeJ=size*(.46+.76*rnd())*(1-.51*j/count);
     if(dt<=0)continue;
     if(h>0.){
       let f=smooth(0,.14,dt)*smooth(0,2.6,h)*smooth(.09,.34,power);
       let a=sizeJ*(1+.015*Math.abs(speed)+.008*Math.abs(vxj));
       fluid(x,h+.62*rise,z,a*1.31,sizeJ*1.02,vxj,-speed,0,.099*f,.83*f,0);
     }else if(h>-6.7&&z<4) {
       const life=smooth(-6.7,0,h);
       fluid(x,0,z,2.88-life,.48+.4*life,1,.07,0,.45*life,0,.09*life);
     }
   }
 }
}
function batch(t){
 const bucket=Math.floor(t/24);
 if(bucket!==windowNo){windowNo=bucket;events=getSet(bucket*24-5,bucket*24+27)}
 used=0;
 tideTable(t);
 for(const e of events)burst(e,t);
}

const host={};
let checkPass=0;
function compileReef(vertex,frag){
 const prg=gl.createProgram();
 for(const [kind,id] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,frag]]){
  const shader=gl.createShader(kind);gl.shaderSource(shader,document.getElementById(id).textContent);gl.compileShader(shader);
  if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(id+' '+gl.getShaderInfoLog(shader));
  gl.attachShader(prg,shader);
 }
 gl.linkProgram(prg);if(!gl.getProgramParameter(prg,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prg));
 return prg;
}
function texture2D(unit,w,h,arr=null,nearest=false){
 const T=gl.TEXTURE_2D, tex=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);
 gl.bindTexture(T,tex);
 for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(T,key,nearest?gl.NEAREST:gl.LINEAR);
 for(const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(T,key,gl.CLAMP_TO_EDGE);
 gl.texImage2D(T,0,arr?gl.RGBA32F:gl.RGBA8,w,h,0,gl.RGBA,arr?gl.FLOAT:gl.UNSIGNED_BYTE,arr);
 return tex;
}
function target(unit,w,h,depth) {
 let f=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,f);
 gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture2D(unit,w,h),0);
 if(depth){
  const depthTex=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,depthTex);
  gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,w,h);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depthTex);
 }
 if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('shore buffer incomplete');
 return f;
}
function setupShore(){
 host.air=compileReef('mistV','mistF');
 host.art=compileReef('inkV','inkF');
 host.ms=density==2?3:2;
 host.plain=target(3,wet.width,260*density,true);
 host.spray=target(4,704*host.ms,128*host.ms,false);
 texture2D(5,704,1,survey(),true);
 gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,document.getElementById('substrate'));
 gl.generateMipmap(gl.TEXTURE_2D);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
 gl.useProgram(host.art);
 const slot=k=>gl.getUniformLocation(host.art,k);
 for(const [name,unit] of Object.entries({paper:0,pigments:1,scene:3,surf:4,bottom:5,outcrop:6}))gl.uniform1i(slot(name),unit);
 gl.uniform1f(slot('density'),density);host.time=slot('time');host.check=slot('checkPass');host.tides=slot('levels[0]');
 host.vao=gl.createVertexArray();gl.bindVertexArray(host.vao);
 host.buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,host.buffer);
 gl.bufferData(gl.ARRAY_BUFFER,points.byteLength,gl.DYNAMIC_DRAW);
 for(const [i,n,start] of [[0,4,0],[1,2,4],[2,4,6]]){
   gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,gl.FLOAT,false,40,start*4);gl.vertexAttribDivisor(i,1);
 }
 gl.bindVertexArray(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
}
function surface(t){
 gl.bindFramebuffer(gl.FRAMEBUFFER,host.plain);gl.useProgram(program);gl.viewport(0,0,wet.width,260*density);
 if(frameClip){gl.enable(gl.SCISSOR_TEST);gl.scissor(frameClip[0],0,frameClip[1],260)}gl.enable(gl.DEPTH_TEST);seaPass(t);gl.disable(gl.DEPTH_TEST);if(frameClip)gl.disable(gl.SCISSOR_TEST);
 gl.bindFramebuffer(gl.FRAMEBUFFER,host.spray);gl.viewport(0,0,704*host.ms,128*host.ms);
 gl.useProgram(host.air);gl.clear(gl.COLOR_BUFFER_BIT);
 gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);
 gl.bindVertexArray(host.vao);gl.bindBuffer(gl.ARRAY_BUFFER,host.buffer);
 batch(t);
 if(used>points.length)throw Error('shore capacity');
 if(used&&checkPass!==1){
   gl.bufferSubData(gl.ARRAY_BUFFER,0,points,0,used);
   gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,used/10);
 }
 gl.disable(gl.BLEND);gl.bindVertexArray(null);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,wet.width,wet.height);gl.useProgram(host.art);
 gl.uniform1f(host.time,t);gl.uniform1i(host.check,checkPass);gl.uniform4fv(host.tides,tideTable(t));
 gl.drawArrays(gl.TRIANGLES,0,3);
}
// In the local frame one unit is the length subtended by one original
// pixel at the flue. Coordinates x (right), h (up), z (away from viewer).
// The painted centre of the recirculation zone sets the calm-air curve.
// Seconds from emission, x, h, z, width scale.
const hearthGuide=[
 [0,0,-4,0,4.2],[.27,-.12,5.25,-.68,4.65],[.54,-2.36,13.43,-1.31,6.69],
 [.82,-8.7,20.12,-.15,8.85],[1.13,-17.85,23.96,2.38,10.05],
 [1.45,-20.4,30.39,3.8,11.31],[1.91,-12.1,39.12,2.25,11.38],
 [2.4,-1.6,43.04,.03,11.86],[2.86,8.7,45.68,-3.3,12.41],
 [3.27,13.1,52.96,-5.64,12.33],[3.58,13.9,59.45,-4.31,12.51],
 [4.08,23.1,66.28,-2.5,13.91],[4.62,37.28,69.47,3.9,16.56],
 [5.14,48.76,75.2,6.36,18.64],[5.65,53.42,84.83,6.97,19.24],
 [6.24,46.76,96.94,3.78,19.64],[6.91,31.22,104.1,-.28,20.93],
 [7.6,8.91,109.48,-4.79,22.17],[8.49,-19.35,117.7,-8.69,23.68],
 [9.64,-48,134.25,-12.73,28.73],[10.67,-73,155,-14.5,32.45]];
const hearthRows=273, hearthLife=9.7;
const pilot=new Float32Array(hearthRows*4);
function initPilot(){
 let k=0;
 for(let i=0;i<hearthRows;i++){
   const a=hearthLife*i/(hearthRows-1);
   while(a>hearthGuide[k+1][0])k++;
   const p=hearthGuide[Math.max(k-1,0)], q=hearthGuide[k],r=hearthGuide[k+1],s=hearthGuide[Math.min(k+2,hearthGuide.length-1)];
   const d=r[0]-q[0],x=(a-q[0])/d;
   for(let j=1;j<=4;j++){
     let va=d*(r[j]-p[j])/(r[0]-p[0]),vb=d*(s[j]-q[j])/(s[0]-q[0]);
     pilot[i*4+j-1]=q[j]+(r[j]-q[j])*x*x*(3-2*x)+va*x*(1-x)*(1-x)-vb*x*x*(1-x);
   }
 }
}
const driftData=new Float32Array(hearthRows*4*4);
// The list is indexed by the scene clock. Seeking to the same moment
// replays the same wind. Adjacent taps cannot add unlimited pressure.
const gusts=[];
function breatheAt(t,dir=-1){
 if(!Number.isFinite(t)||t<0||!Number.isFinite(dir))return false;
 if(gusts.some(g=>Math.abs(g.t-t)<.53))return false;
 gusts.push({t,dir:clamp(-1,dir,1)});
 if(gusts.length>128)gusts.shift();
 return true;
}
function pressure(z){
 if(z<=0||z>=4.21)return 0;
 const build=smooth(0,.92,z),fall=1-smooth(.94,4.21,z);
 return build*fall*(.87+.126*Math.sin(2.07*z-.23));
}
const warmGust=t=>Math.sin(.801*t+2.01)*.42+Math.sin(1.292*t-1.6)*.18+Math.sin(.437*t-1.37)*.67;
// Integrate shear along a parcel's residence time. At emission all
// offsets vanish. Each part of the column sees the same gust later.
function convection(t) {
 const N=hearthRows, G=driftData, end=(N-1)*4;
 const current=gusts.filter(e=>t>e.t&&t-e.t<7.7);
 for(let j=0;j<N;j++){
  const a=hearthLife*j/(N-1), f=j*4;
  const x=pilot[f],h=pilot[f+1],z=pilot[f+2],rad=pilot[f+3];
  const left=t-a, flight=t-a*.64;
  const luff=warmGust(flight);
  const ge=smooth(0,.63,a), knee=smooth(.08,1.3,a), higher=smooth(.45,4.78,a), disperse=smooth(3.21,7.89,a);
  const pulse=Math.sin(left*2.35+.48*Math.sin(1.01*left))+.5*Math.sin(3.87*left+2.7);
  const curtain=t-.82*a;
  const turn=2.1*curtain+.42*Math.sin(.82*curtain+2.1);
  const peel=Math.sin(1.27*t-1.72*a+.7);
  const pitch=.88*Math.sin(t*.764-1.63*a+2.5)+.37*Math.cos(1.84*t-1.27*a);
  const waft=ge*(Math.sin(turn)*1.32+.41*Math.sin(left*4.09))+
   (5.91*knee+5.68*higher+7.45*disperse)*luff+(1.37*knee+2.42*higher)*peel;
  const ember=smooth(.03,.49,a)*(1-smooth(.59,1.35,a));
  G[f]=ember*(1.56*Math.sin(2.48*t-5.8*a)+.84*Math.sin(1.38*t-6.92*a))+x*(1+.173*Math.sin(t*.79-.87*a+2.2))+waft+disperse*8.15*Math.sin(.917*t-.56*a);
  G[f+1]=h+(2.31*knee+2.58*higher)*pitch+.81*ge*pulse+disperse*5.49*Math.sin(.578*t-.364*a+1.24);
  G[f+2]=z+ge*(.92+Math.min(3.8,a))*Math.sin(1.25*t-1.58*a)+luff*(.36+1.08*a)*knee;
  G[f+3]=rad*(1.19-.11*smooth(.28,.92,a)-.178*smooth(3.2,5.8,a)-.053*ember)*(1+ge*(.098*pulse+.121*Math.sin(turn+.8)+.072*Math.sin(a*2.41-t*1.72)+.07*luff));
  if(current.length){
    // Wind impulse propagates downwind with a lag and is clipped by the
    // chimney boundary. New gas keeps rising after the old parcel blows by.
    let load=0,flutter=0;
    const travelling=.21*a+.031*a*a*.26;
    for(const ev of current){
      const u=t-ev.t-travelling;
      const w=ev.dir*pressure(u);
      load+=w;flutter+=w*Math.sin(u*3.14-.41*a);
    }
    const push=Math.tanh(1.42*load),fx=Math.tanh(1.02*flutter);
    const bend=ge*(1-Math.exp(-a*.92));
    const stretch=(7.85+Math.max(0,h)*.47)*bend;
    const force=(push>0?1.-.72*smooth(1.1,5.51,a):1.)*push;
    G[f]+=stretch*force+2.55*bend*fx;
    G[f+1]+=bend*(2.99*fx-5.5*push*push);
    G[f+2]+=bend*(8.1*push+2.7*fx);
    G[f+3]*=1.+(.136-.27*ge)*push*push+.128*fx;
  }
  const si=f+12*N;
  G[si]=a;G[si+1]=pulse;G[si+2]=luff;G[si+3]=pitch;
 }
 // Build an orthonormal 3-D cross section, free of sudden roll changes.
 for(let i=0;i<N;i++){
  const f=i*4, l=Math.max(0,f-4),r=Math.min(f+4,end);
  let u=G[r]-G[l],v=G[r+1]-G[l+1],w=G[r+2]-G[l+2];
  const mag=Math.max(.001,Math.hypot(u,v,w)), planar=Math.max(.001,Math.hypot(u,v));
  const j=f+4*N,k=f+8*N;
  G[j]=v/planar;G[j+1]=-u/planar;G[j+2]=0;G[j+3]=clamp(.65,mag*(N-1)/(hearthLife*((r-l)/4)*27),1.3);
  G[k]=-u*w/(planar*mag);G[k+1]=-v*w/(planar*mag);G[k+2]=planar/mag;G[k+3]=0;
 }
 return G;
}

const fire=document.createElement('canvas'),chim={x:896,y:226,w:240,h:186};
let flue,drawScale,diagnose=0;
const stove={};
function sewWhorls(){
 const f=[];
 function add(radius,angle,width,group,amount,heat,phase,detail){
  f.push([radius,angle,width,group,amount,heat,phase,detail]);
 }
 const phi=2.39996323;
 const tau=2*Math.PI;
 let state=4951287;
 function rand(){state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296}
 // The wash supplies volume. Narrower striations and the occasional
 // well-lit fold supply the internal painted marks.
 add(.036,1.,1.16,0,.49,.93,3,1.34);
 for(let i=0;i<14;i++){
   let r=Math.sqrt((i+.5)/14);
   add(.88*r,i*phi,.59+.38*rand(),0,.131+.105*rand(),.22+.79*(1-r*.72),tau*rand(),1.77+rand());
 }
 for(let i=0;i<37;i++){
   let r=Math.sqrt((i+.66)/37);
   add(.98*r,i*phi+1.23,.215+.27*rand(),1,.049+.108*rand(),.17+1.05*(1.-r*.82),tau*rand(),1.87+rand());
 }
 for(let i=0;i<63;i++){
   let r=Math.pow((i+.5)/63,.64);
   add(1.04*r,i*phi-.37,.078+.19*rand(),2,.072+.16*rand(),.71+.57*rand(),tau*rand(),1.94+2.01*rand());
 }
 // Fast plumes shed a softer layer on either side. Each set of fine
 // lanes around the same packet produces non-uniform pigment at the fold.
 for(let side of [-1,1])for(let n=0;n<16;n++){
  let radial=.68+rand()*.64;
  add(radial,side,(n<6?.32:.148)*(.74+.54*rand()),3,(n<6?.142:.11)*(.71+.66*rand()),.31+.46*rand(),rand()*2-1,rand()*2-1);
 }
 let out=new Float32Array(f.length*8);
 f.forEach((lane,i)=>{out.set(lane.slice(0,4),i*4);out.set(lane.slice(4),4*(i+f.length))});
 return {out,length:f.length};
}
function setupStove(n){
 initPilot();drawScale=n;
 fire.width=n*chim.w;fire.height=n*chim.h;
 const g=flue=fire.getContext('webgl2',{alpha:true,preserveDrawingBuffer:true,premultipliedAlpha:false,antialias:false,powerPreference:'high-performance'});
 if(!g)throw Error('WebGL2');
 g.disable(g.DITHER);g.disable(g.DEPTH_TEST);g.disable(g.CULL_FACE);
 g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL,g.NONE);
 const make=k=>{
   const pg=g.createProgram();
   for(const [suffix,kind] of [['V',g.VERTEX_SHADER],['F',g.FRAGMENT_SHADER]]){
    const sh=g.createShader(kind);g.shaderSource(sh,document.getElementById(k+suffix).textContent);
    g.compileShader(sh);if(!g.getShaderParameter(sh,g.COMPILE_STATUS))throw Error(k+': '+g.getShaderInfoLog(sh));
    g.attachShader(pg,sh);
   }
   g.linkProgram(pg);
   if(!g.getProgramParameter(pg,g.LINK_STATUS))throw Error(k+': '+g.getProgramInfoLog(pg));
   return pg;
 };
 const go=(pg,names)=>{
    g.useProgram(pg);
    return Object.fromEntries(names.map(x=>[x,g.getUniformLocation(pg,x)]));
 };
 const upload=(i,fmt,type,w,h,data,filter=g.NEAREST)=>{
   const tex=g.createTexture();
   g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,tex);
   for(const kind of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,kind,filter);
   for(const kind of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,kind,g.CLAMP_TO_EDGE);
   if(w>0)g.texImage2D(g.TEXTURE_2D,0,fmt,w,h,0,g.RGBA,type,data);
   else g.texImage2D(g.TEXTURE_2D,0,fmt,g.RGBA,type,data);
   return tex;
 };
 const lanes=sewWhorls();stove.lanes=lanes.length;
 stove.field=upload(0,g.RGBA32F,g.FLOAT,hearthRows,4,null);
 upload(1,g.RGBA32F,g.FLOAT,lanes.length,2,lanes.out);
 upload(2,g.RGBA8,g.UNSIGNED_BYTE,0,0,ref,g.LINEAR);
 upload(3,g.RGBA8,g.UNSIGNED_BYTE,0,0,get('opening'),g.LINEAR);
 g.generateMipmap(g.TEXTURE_2D);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);
 stove.air=g.createFramebuffer();g.bindFramebuffer(g.FRAMEBUFFER,stove.air);
 let hi=!!(g.getExtension('EXT_color_buffer_float')||g.getExtension('EXT_color_buffer_half_float'));
 function bind(hi){
   const gas=upload(4,hi?g.RGBA16F:g.RGBA8,hi?g.HALF_FLOAT:g.UNSIGNED_BYTE,fire.width,fire.height,null,g.LINEAR);
   g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,gas,0);
   return g.checkFramebufferStatus(g.FRAMEBUFFER)===g.FRAMEBUFFER_COMPLETE;
 }
 if(!bind(hi)){hi=false;if(!bind(false))throw Error('air buffer unavailable')}
 stove.multiplier=hi?1:.32;
 g.bindFramebuffer(g.FRAMEBUFFER,null);
 stove.strand=make('strand');
 const a=stove.v=go(stove.strand,['guide','threads','time','multiplier']);
 g.uniform1i(a.guide,0);g.uniform1i(a.threads,1);g.uniform1f(a.multiplier,stove.multiplier);
 stove.shade=make('sky');
 const b=stove.f=go(stove.shade,['refImage','recovered','cloud','resolution','mode','multiplier','time','embers[0]']);
 g.uniform1i(b.refImage,2);g.uniform1i(b.recovered,3);g.uniform1i(b.cloud,4);
 g.uniform1f(b.resolution,n);g.uniform1f(b.multiplier,stove.multiplier);
 g.viewport(0,0,fire.width,fire.height);
}
const ashes=new Float32Array(10*4);
function sparks(t){
 for(let j=0;j<10;j++){
  const phase=2.39996*j;
  const span=5.1+2.87*(.5+.5*Math.sin(phase*5.2));
  const start=(t+phase*1.818)/span;
  const id=Math.floor(start),u=start-id;
  const a=span*u*(.932+.146*Math.cos(phase+id*.43));
  const f=a*(hearthRows-1)/hearthLife;
  const k=Math.floor(f),p=k*4,b=f-k;
  const pos=n=>driftData[p+n]+(driftData[p+n+4]-driftData[p+n])*b;
  const phi=phase+.63*a+.97*Math.cos(phase+id);
  const x=pos(0)+(.32+.415*Math.sin(phase*3.47))*Math.cos(phi)*pos(3);
  const h=pos(1)+1.4*Math.sin(phi+phase)+.94*a;
  const visible=smooth(.08,.27,u)*(1-smooth(.5,.91,u));
  const pulse=.72+.17*Math.sin(4.66*t+phi)+.11*Math.sin(7.79*t+phase);
  ashes[j*4]=1003.7+x;ashes[j*4+1]=407-h;
  ashes[j*4+2]=(.4+.26*(.5+.5*Math.cos(phi)))*(.74+.26*pulse);
  ashes[j*4+3]=visible*pulse*(.23+.32*(.5+.5*Math.cos(phase*7.71+id)));
 }
 return ashes;
}
function plume(t){
 const g=flue;
 g.activeTexture(g.TEXTURE0);g.bindTexture(g.TEXTURE_2D,stove.field);
 g.texSubImage2D(g.TEXTURE_2D,0,0,0,hearthRows,4,g.RGBA,g.FLOAT,convection(t));
 g.useProgram(stove.strand);g.uniform1f(stove.v.time,t);
 g.bindFramebuffer(g.FRAMEBUFFER,stove.air);
 g.clearColor(0,0,0,0);g.clear(g.COLOR_BUFFER_BIT);
 g.enable(g.BLEND);g.blendFunc(g.ONE,g.ONE);
 if(diagnose!==1)g.drawArraysInstanced(g.TRIANGLE_STRIP,0,4,hearthRows*stove.lanes);
 g.disable(g.BLEND);
 g.bindFramebuffer(g.FRAMEBUFFER,null);
 g.useProgram(stove.shade);g.uniform1i(stove.f.mode,diagnose);
 g.uniform1f(stove.f.time,t);g.uniform4fv(stove.f['embers[0]'],sparks(t));
 g.drawArrays(g.TRIANGLES,0,3);
}
// Fixed-camera frame for direct comparison with the previous shore.
function panel(t,source=false){
 compose(t,source);
 if(!source){
   plume(t);
   paint.drawImage(fire,chim.x,chim.y,chim.w,chim.h);
 }
}

// Hull heave and pitch use the same spectrum, phase and camera as the sea.
// Average buoyancy over the waterplane; do not fasten the hull to one crest.
const berth={x:875,y:836,size:422,zero:.8764,slope:-.114,stern:.22786,bow:.7901};
const keel=[[.228,.87494],[.2652,.88981],[.3315,.88877],[.39377,.88558],[.4523,.88105],[.5071,.87564],[.55798,.86961],[.60476,.8631],[.64733,.85624],[.68565,.84913],[.71962,.84185],[.74915,.8345],[.77392,.8271],[.78924,.81874]];
function keelAt(x){let i=1;while(i<keel.length-1&&x>keel[i][0])i++;
 let a=keel[i-1],b=keel[i];return berth.size*(a[1]+(b[1]-a[1])*clamp(0,(x-a[0])/(b[0]-a[0]),1)-berth.zero)}
const chop=Array.from({length:97},(_,i)=>waveTrain([berth.x+(i/96-.5)*berth.size,berth.y+keelAt(i/96)]));
const samples=new Float32Array(97);
let atTime=NaN,rigState,moonlit=new Map(),frameCount=0;
function buoy(t){
 if(t===atTime)return rigState;
 let weight=0,wx=0,xx=0,roll=0,m=0;
 for(let j=0;j<chop.length;j++){
    const u=j/96-.5,d=berth.y+keelAt(j/96)-horizon;
    let h=0,slow=0;
    for(const [a,p,w,f] of chop[j]){
      let v=a*Math.sin(p-w*t);
      h+=v;slow+=v/(1+.08*w*w);
    }
    const power=Math.max(.0,1-Math.pow(u/.35,4));
    let px=-slow*d/H;
    samples[j]=keelAt(j/96)-h*d/H;
    weight+=power;wx+=px*power;roll+=px*u*power;xx+=u*u*power;
    m+=Math.cos(.934*t+u*3.1)*power;
 }
 atTime=t;
 const tilt=clamp(-.043,roll/(berth.size*xx)*.716,.043);
 return rigState=[berth.x+Math.sin(.36*t)*3.2+m/weight*1.62,berth.y+wx/weight*.93,tilt,berth.size];
}
let windFrames=[];
function mountVessel(g,pg){
 g.useProgram(pg);
 let keys=['boat','draft','turning','winds','surfaceHeight[0]'];
 const slots=Object.fromEntries(keys.map(k=>[k,g.getUniformLocation(pg,k)]));moonlit.set(g,slots);
 g.activeTexture(g.TEXTURE0+6);
 const T=g.TEXTURE_2D_ARRAY;
 g.bindTexture(T,g.createTexture());
 g.texParameteri(T,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE);g.texParameteri(T,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE);
 g.texParameteri(T,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);g.texParameteri(T,g.TEXTURE_MAG_FILTER,g.LINEAR);
 g.uniform1i(slots.winds,6);
 frameCount=windFrames.length;
 const w=windFrames[0]?.naturalWidth||1,h=windFrames[0]?.naturalHeight||1;
 g.texStorage3D(T,1+Math.floor(Math.log2(Math.max(w,h))),g.RGBA8,w,h,Math.max(1,frameCount));
 g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
 windFrames.forEach((v,i)=>g.texSubImage3D(T,0,0,0,i,w,h,1,g.RGBA,g.UNSIGNED_BYTE,v));
 g.generateMipmap(T);
 g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);g.activeTexture(g.TEXTURE0);
}
function sail(g,t){
 const u=moonlit.get(g),r=buoy(t);
 g.uniform4fv(u.boat,r);g.uniform4f(u.draft,berth.zero,berth.slope,berth.stern,berth.bow);
 const response=t-eventsAt[3];
 const puff=Math.max(0,Math.min(1,response/1.76));
 const breeze=.23*smooth(0,1,puff);
 const st=t*.418+.044*Math.sin(t*.707)+.024*Math.sin(t*1.06)+breeze+gusts.reduce((a,g)=>a+.173*smooth(.28,2.1,t-g.t)*(1.-smooth(2.4,6.4,t-g.t)),0);
 const f=(st-Math.floor(st))*frameCount;
 g.uniform4f(u.turning,Math.floor(f),frameCount?(Math.floor(f)+1)%frameCount:0,f%1,frameCount);
 g.uniform1fv(u['surfaceHeight[0]'],samples);
}

// All poses including the replay slider use the same clock. A hand on
// the lantern changes only the azimuth, never the age of the surf or smoke.
const eventsAt=[-100,-100,-100,-100];
const optic=document.createElement('canvas'),tower={};
let lampSea,headGL,phaseBias=0,lightOn=true,testStage=0;
const beaconPeriod=20,thetaStart=-1.64;
const thetaAt=t=>thetaStart+t*(Math.PI*2/beaconPeriod)+phaseBias;
function headingAt(t){const a=thetaAt(t);return lightOn?[Math.sin(a),Math.cos(a)]:[0,0]}
function fitLight(){
 const g=headGL=optic.getContext('webgl2',{alpha:true,antialias:false,premultipliedAlpha:true,preserveDrawingBuffer:true,powerPreference:'high-performance'});
 if(!g)throw Error('WebGL 2');
 g.disable(g.DITHER);g.disable(g.CULL_FACE);g.disable(g.DEPTH_TEST);
 g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL,g.NONE);
 const pg=tower.pg=g.createProgram();
 for(const [name,type] of [['skyV',g.VERTEX_SHADER],['lightFrag',g.FRAGMENT_SHADER]]){
  const sh=g.createShader(type);
  g.shaderSource(sh,get(name).textContent);
  g.compileShader(sh);if(!g.getShaderParameter(sh,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(sh));
  g.attachShader(pg,sh);
 }
 g.linkProgram(pg);
 if(!g.getProgramParameter(pg,g.LINK_STATUS))throw Error(g.getProgramInfoLog(pg));
 g.useProgram(pg);
 for(const key of ['rotor','frame','dims','clockTime','stage'])tower[key]=g.getUniformLocation(pg,key);
 function slot(i,name,loop=false){
  const T=g.TEXTURE_2D;
  g.activeTexture(g.TEXTURE0+i);g.bindTexture(T,g.createTexture());
  g.uniform1i(g.getUniformLocation(pg,name),i);
  g.texParameteri(T,g.TEXTURE_MIN_FILTER,g.LINEAR);
  g.texParameteri(T,g.TEXTURE_MAG_FILTER,g.LINEAR);
  for(const param of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(T,param,loop?g.REPEAT:g.CLAMP_TO_EDGE);
 }
 tower.signals=g.getUniformLocation(pg,'signals');
 slot(0,'drawing');
 g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,ref);
 slot(1,'vapour',true);
 // Tiled volume noise. XY is interpolated by the GPU. Each octave samples
 // a different slice along the beam and drifts with the same sea breeze.
 let seed=86913387;
 let tex=new Uint8Array(256*256*4);
 for(let i=0;i<tex.length;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;tex[i]=seed&255}
 g.texImage2D(g.TEXTURE_2D,0,g.RGBA,256,256,0,g.RGBA,g.UNSIGNED_BYTE,tex);
 mountVessel(g,pg);mountVessel(gl,program);
}
function shine(t,rect,w,h){
 const g=headGL;
 if(w!==optic.width||h!==optic.height){optic.width=w;optic.height=h;g.viewport(0,0,w,h)}
 g.uniform4fv(tower.signals,eventsAt.map(x=>t-x));
 sail(g,t);
 g.uniform4fv(tower.frame,rect);g.uniform2f(tower.dims,w,h);g.uniform2fv(tower.rotor,headingAt(t));
 g.uniform1f(tower.clockTime,t);g.uniform1i(tower.stage,testStage);
 g.drawArrays(g.TRIANGLES,0,3);
}
// The original smoke study bakes the recovered sky into the moving gas.
// Cache that clean sky once. Put the distant cone under the live plume.
// No extra GPU readback per frame and no static silhouette in the mist.
let clearSky;
function getSky(){
 if(!clearSky){
   const prior=diagnose;
   try{diagnose=1;plume(0)}finally{diagnose=prior}
   clearSky=document.createElement('canvas');clearSky.width=fire.width;clearSky.height=fire.height;
   clearSky.getContext('2d').drawImage(fire,0,0);
 }
 return clearSky;
}
function exposeScene(t,rect,ctx,withLight=lightOn){
 const [x,y,w,h]=rect,dx=ctx.canvas.width/w,dy=ctx.canvas.height/h;
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
 ctx.drawImage(ref,-x*dx,-y*dy,1672*dx,940*dy);
 if(y+h>660){
  surface(t);ctx.drawImage(wet,-x*dx,(660-y)*dy,1672*dx,280*dy);
 }
 const inFrame=x<chim.x+chim.w&&x+w>chim.x&&y+h>chim.y&&y<chim.y+chim.h;
 const flake=canvas=>ctx.drawImage(canvas,(chim.x-x)*dx,(chim.y-y)*dy,chim.w*dx,chim.h*dy);
 if(inFrame&&withLight)flake(getSky());
 if(withLight){
   shine(t,rect,ctx.canvas.width,ctx.canvas.height);ctx.drawImage(optic,0,0);
 }
 if(inFrame){
   const prior=diagnose;
   try{if(withLight)diagnose=3;plume(t)}finally{diagnose=prior}
   flake(fire);
 }
}
function cove(t){exposeScene(t,[0,0,1672,940],paint)}

const get=id=>document.getElementById(id);
windFrames=[...document.querySelectorAll('img.sailing')];
let active=false,fail='',spring=null;
let boot;const begin=()=>boot??=Promise.all([ref,get('substrate'),get('opening'),...windFrames].map(i=>i.decode())).then(()=>{
 try{
  const lite=innerWidth<690||matchMedia('(pointer:coarse)').matches;
  setup(lite?1:2);setupStove(lite?2:4);fitLight();active=true;
  for(const canvas of [wet,fire,optic])canvas.addEventListener('webglcontextlost',()=>{active=false;fail='Потеряно соединение с видеокартой';});
  return {renderer,density,ship:frameCount,gl:[gl.getError(),flue.getError(),headGL.getError()]};
 }catch(e){fail=String(e);return {fail}}
}).catch(e=>{fail=String(e);return {fail}});
function cue(i,t,instant=false,dir=-1){
 if(!active)return;
 if(i===4){if(!instant)breatheAt(t,dir);return}
 eventsAt[i]=t;
 if(i===2){
   const angle=-thetaAt(t);
   if(instant){spring=null;phaseBias+=angle;return}
   const diff=Math.atan2(Math.sin(angle),Math.cos(angle));
   const span=.5+Math.abs(diff)*.292;
   spring={t,span,theta:phaseBias,change:diff-span*2*Math.PI/beaconPeriod};
 }
}
function draw(t,rect=null,canvas=paint){
 if(!active)return ref;
 if(spring){
   let u=clamp(0,(t-spring.t)/spring.span,1);
   phaseBias=spring.theta+spring.change*u*u*u*(10.-15.*u+6.*u*u);
   if(u===1)spring=null;
 }
 if(rect)exposeScene(t,rect,canvas);
 else cove(t);
 return canvas.canvas;
}
return {get ready(){return begin()},draw,cue,get readyNow(){return active||sails.offload(0)},get failure(){return fail},get phase(){return phaseBias},set phase(a){spring=null;phaseBias=a},get heading(){return headingAt},get details(){return {eventsAt,frameCount,buoy,output,exposeScene,berth,errs:()=>[gl.getError(),flue.getError(),headGL.getError()]}}};
})();
