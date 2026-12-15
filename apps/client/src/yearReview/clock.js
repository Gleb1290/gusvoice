const coveWorks = (() => {
  const TAU = Math.PI * 2;
  const X = 1100.5;
  const Y = 404.5;
  const path = svg => new Path2D(svg);

  const rose = path('M1100 351 C1130 351 1153 375 1154 403 L1159 405 1154 411 C1151 439 1131 457 1105 458 L1101 465 1097 459 C1070 457 1049 436 1047 411 L1043 405 1048 398 C1049 371 1074 351 1100 351Z');
  const hourSvg = (
    'M802 405 C814 400 853 399 875 375 C879 388 887 396 902 397 L906 395 971 394 C1001 394 1018 392 1030 385 Q1036 389 1047 393 L1056 403 1048 417 Q1036 419 1027 424 C1014 417 993 418 970 416 L906 414 899 415 Q885 419 875 436 C860 421 843 415 803 409Z ' +
    'M850 406 Q868 401 875 393 Q883 403 893 405 Q882 409 875 421 Q865 411 850 406Z');
  const minuteSvg = (
    'M1102 82 C1105 82 1103 105 1107 120 Q1113 141 1128 151 Q1116 156 1108 171 L1106 178 Q1111 184 1108 187 L1108 237 Q1111 316 1116 328 L1121 337 Q1120 341 1116 346 L1116 356 1087 356 Q1087 347 1080 338 Q1089 326 1090 298 L1094 188 Q1089 184 1095 178 Q1091 161 1075 151 Q1092 141 1096 119 Q1101 102 1102 82Z ' +
    'M1102 139 Q1106 148 1113 153 Q1107 157 1102 167 Q1097 158 1090 152 Q1098 145 1102 139Z');
  const foreground = path(
    'M1210 656 Q1210 637 1231 623 Q1231 582 1286 559 Q1297 533 1319 518 Q1349 501 1358 516 Q1365 528 1344 541 Q1371 537 1379 554 Q1380 563 1366 568 L1375 578 1365 583 Q1393 608 1391 650 Q1412 651 1414 672 Q1432 680 1427 699 L1459 734 1459 790 1200 790 1200 704 Q1208 690 1230 684 Q1213 678 1210 656Z');
  const faceClip = path('M730 40H1475V820H730Z');
  faceClip.addPath(rose);
  faceClip.addPath(foreground);

  const hands = [
    { svg: hourSvg, box: [792, 365, 272, 81], axis: 1 },
    { svg: minuteSvg, box: [1066, 73, 73, 293], axis: 0 },
  ].map(part => ({ ...part, ink: path(part.svg), outline: path(part.svg.split('Z ')[0] + 'Z') }));

  function surface(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d', { willReadFrequently: true });
  }

  function cutout(image, part, matte = null) {
    const [x, y, w, h] = part.box;
    const c = surface(w, h);
    c.translate(-x, -y);
    c.save();
    c.clip(part.ink, 'evenodd');
    c.drawImage(image, 0, 0);
    c.restore();
    if (matte) {
      c.globalCompositeOperation = 'destination-out';
      c.fill(matte);
      // The rose isn't a perfect circle. Extend each blackened brass foot
      // beneath it so no wedge of water shows through on the shorter axes.
      c.globalCompositeOperation='destination-over';
      if(part.axis===1) {
        c.fillStyle='#ca7622'; c.fillRect(1039,403,19,4);
        c.fillStyle='#170e0e'; c.fillRect(1039,398,19,14);
      } else {
        c.fillStyle='#be7020'; c.fillRect(1099,346,5,14);
        c.fillStyle='#170e0e'; c.fillRect(1090,346,24,14);
      }
    }
    return c.canvas;
  }

  // The brass rose sits above the moving shafts, their shadows and the water.
  // Cache only this small piece of the original painting in scene coordinates.
  const hub=surface(129,127), ox=1036, oy=344;
  let lastLight, plate;
  function cap(ctx, light) {
    if(!lastLight || light.some((x,i)=>x!==lastLight[i])) {
      const [dawn,day,,night]=light;
      hub.save();
      hub.clearRect(0,0,129,127);
      hub.translate(-ox,-oy);
      hub.drawImage(plate,ox,oy,129,127,ox,oy,129,127);
      if(day+dawn>0){
        hub.globalCompositeOperation='lighter';
        hub.fillStyle='rgba(38,46,74,'+(day*.43)+')';
        hub.fillRect(ox,oy,129,127);
        hub.fillStyle='rgba(72,40,16,'+(dawn*.123)+')';
        hub.fillRect(ox,oy,129,127);
      }
      if(night>0){
        hub.globalCompositeOperation='source-over';
        hub.fillStyle='rgba(11,21,59,'+(night*.207)+')';
        hub.fillRect(ox,oy,129,127);
      }
      hub.globalCompositeOperation='destination-in';
      hub.fillStyle='#fff';
      hub.fill(rose);
      hub.restore();
      lastLight=light.slice();
    }
    ctx.drawImage(hub.canvas,ox,oy);
  }
  function init(image){
    if(plate===image)return;
    for(const part of hands)part.sprite=cutout(image,part,rose);
    plate=image; lastLight=null;
  }

  function drawHand(ctx, hand, angle, wind) {
    ctx.save();
    ctx.translate(X, Y);
    ctx.rotate(angle);
    ctx.translate(-X, -Y);
    ctx.shadowColor = 'rgba(11,14,32,' + (0.32 + wind*0.07) + ')';
    ctx.shadowBlur = 2.7;
    ctx.shadowOffsetX = 1.1;
    ctx.shadowOffsetY = 2;
    ctx.drawImage(hand.sprite, hand.box[0], hand.box[1]);
    ctx.restore();
  }

  function handAngle(units, original, cycle) {
    return (((units-original)%cycle+cycle+cycle/2)%cycle-cycle/2)*TAU/cycle;
  }

  // The host owns the clock and the interaction ages. Absolute time is reserved
  // for the scene interface, so identical angles and ages reproduce a frame.
  function draw(ctx, t, hour, minute, age = 99, light = [0,0,1,0]) {
    if (!plate) return;
    const angles = [handAngle(hour, 9, 12), handAngle(minute, 0, 60)];
    ctx.save();
    ctx.imageSmoothingEnabled=true;
    const wind=age>=0&&age<.8?Math.exp(-7*age):0;
    ctx.save();
    ctx.clip(faceClip,'evenodd');
    for (const [i,hand] of hands.entries())drawHand(ctx,hand,angles[i],wind);
    ctx.restore();
    cap(ctx,light);
    ctx.restore();
  }

  return { init, draw, rose };
})();





;// Clock Cove • common plane, two complete brass spur wheels. Local coordinates
// point right and down. All radii are in pixels of the approved 1672x941 plate.
const coveTrain=(()=>{
 const tau=2*Math.PI, scale=4;
 const box=[1422,0,250,388];
 const hubs=[[1563,69],[1710,266]], teeth=[24,28];
 const vx=.322,vy=-.141,vz=Math.sqrt(1-vx*vx-vy*vy);
 const a=1-vx*vx/(1+vz),b=-vx*vy/(1+vz),d=1-vy*vy/(1+vz);
 const dx=hubs[1][0]-hubs[0][0],dy=hubs[1][1]-hubs[0][1];
 const u=(d*dx-b*dy)/vz,v=(a*dy-b*dx)/vz;
 const gap=Math.hypot(u,v), meet=Math.atan2(v,u);
 const mod=2*gap/(teeth[0]+teeth[1]);
 const pitch=teeth.map(n=>mod*n/2);
 const wrap=t=>t-4*Math.floor(t/4);
 const angles=q=>[meet+tau*(wrap(q)-.18)/teeth[0],meet+Math.PI+tau*(.5-wrap(q)+.18)/teeth[1]];
 const at=(r,t)=>[r*Math.cos(t),r*Math.sin(t)];
 // 20° pressure angle, short dedendum fillet, eased tips. The involutes on
 // both flanks share the module. Backlash stays below the inked edge width.
 function outline(index){
   const R=pitch[index],n=teeth[index],pa=Math.PI/9,B=R*Math.cos(pa);
   const root=R-mod*1.17,tip=R+mod*.968;
   const inv=t=>Math.tan(t)-t;
   const half=r=>Math.PI/(n*2)+inv(pa)-inv(Math.acos(Math.min(1,B/r)))-.245/R;
   const contour=[];
   for(let j=0;j<n;j++){
     const axis=tau*j/n,F=half(B),T=half(tip);
     const flank=[[root,Math.PI/n],[root,F+2.18/R],[root+.14,F+1.23/R],
       [root+.58,F+.55/R],[root+1.26,F+.16/R],[B,F]];
     const max=Math.sqrt(((tip-.89)/B)**2-1);
     for(let k=1;k<=8;k++){
       const r=B*Math.sqrt(1+(max*k/8)**2);
       flank.push([r,half(r)])
     }
     flank.push([tip-.25,T-.07/R],[tip,T-.73/R]);
     for(const [r,t] of flank)contour.push(at(r,axis-t));
     contour.push(at(tip,axis));
     for(const [r,t] of flank.reverse().slice(0,-1))contour.push(at(r,axis+t));
   }
   return contour
 }
 const rims=[outline(0),outline(1)];
 function mesh(index){
   const R=pitch[index],n=teeth[index],data=[],r=R-31.4;
   const face=(p,q,z,N,kind,bevel)=>[p,q,z,...N,kind,bevel];
   const tri=(A,B,C)=>{data.push(...A,...B,...C)};
   const strip=(A,B,C,D)=>{tri(A,B,C);tri(A,C,D)};
   const xyz=(p,z,N,K,w)=>face(...p,z,N,K,w);
   const straight=[0,0,1];
   // Miter vectors along the material boundary, including the inside lip.
   function frame(vertices,side=1){
     let len=vertices.length;
     const dirs=vertices.map(([x,y],j)=>{
       const [p,q]=vertices[(j+1)%len],s=side/Math.hypot(p-x,q-y);
       return [(q-y)*s,(x-p)*s]
     });
     return vertices.map(([x,y],j)=>{
       const m=dirs[(j+len-1)%len],w=dirs[j];
       const gain=1/Math.max(.63,1+m[0]*w[0]+m[1]*w[1]);
       return {x,y,nx:(m[0]+w[0])*gain,ny:(m[1]+w[1])*gain,side:w}
     });
   }
   function extrude(vertices,side,K,z,depth,bevel){
     const f=frame(vertices,side), top=[];
     const levels=[[.68,-depth,.8,-.4,-1],[0,-depth+.78,1,0,-.8],
       [0,-1.34,1,0,0],[.22,-.63,.93,.35,.27],
       [bevel,-.055,.52,.86,.9],[bevel+.24,0,0,1,1]];
     const point=(p,i,t)=>{
       const [inset,dz,h,nz,edge]=levels[i];
       const t0=i<3?t:[p.nx,p.ny];
       return xyz([p.x-inset*p.nx,p.y-inset*p.ny],z+dz,[h*t0[0],h*t0[1],nz],K,edge)
     };
     for(let j=0;j<f.length;j++){
       const p=f[j],q=f[(j+1)%f.length];
       for(let i=0;i<levels.length-1;i++)
         strip(point(p,i,p.side),point(q,i,p.side),point(q,i+1,p.side),point(p,i+1,p.side));
       top.push(point(p,levels.length-1,p.side))
     }
     return top
   }
   const circle=(r,N)=>Array.from({length:N},(_,j)=>at(r,j*tau/N));
   const crown=extrude(rims[index],1,0,0,17.4,1.22);
   const bore=extrude(circle(r,192),-1,0,0,17.4,1.34);
   // The join is buried under a fine turned line on the lip of the ring.
   const join=R-19;
   function bridge(points,reverse){
     const inner=points.map(([x,y])=>xyz(at(join+(reverse?.32:-.32),Math.atan2(y,x)),0,straight,0,1));
     for(let j=0;j<points.length;j++){
       let k=(j+1)%points.length;
       strip(points[j],points[k],inner[k],inner[j]);
     }
   }
   bridge(crown,false);bridge(bore,true);
   const spike=(s,z,h,k,b)=>{
     const q=extrude(s,1,k,z,h,b);
     for(let i=2;i<q.length;i++)tri(q[0],q[i-1],q[i]);
   };
   const ribs=n/4;
   for(let i=0;i<ribs;i++){
     const theta=i*tau/ribs+.026,cs=Math.cos(theta),sn=Math.sin(theta);
     // A flared foot meets the inside of the rim, with a shallower ledge.
     const bar=[[19,-10.65],[r-13,-8.32],[r-5.8,-8.54],[r-2,-9.6],[r+2,-12.1],
       [r+2,12.1],[r-2,9.6],[r-5.8,8.54],[r-13,8.32],[19,10.65]].map(([x,y])=>[x*cs-y*sn,x*sn+y*cs]);
     const top=extrude(bar,1,1,-1.54,14.7,1.45);
     for(let j=0;j<4;j++)strip(top[j],top[j+1],top[8-j],top[9-j]);
   }
   spike(circle(36,96),1.25,18.3,2,2);
   spike(circle(28.1,96),3.13,18.3,2,1.2);
   return new Float32Array(data);
 }
 // Measured in tooth pitches. A command in flight samples the current
 // physical position before changing target. No return to a stock still.
 function sample(state,t){
   const {origin,target,at,span}=state;
   const f=Math.max(0,Math.min(1,(t-at)/span));
   if(f>=1)return target;
   if(f<=0)return origin;
   const s=f*f*(3-2*f);
   const tooth=origin+(target-origin)*s;
   const seating=.019*Math.sin(tau*tooth)*Math.sin(Math.PI*f)**2;
   return tooth-seating;
 }
 function motion(start,t,n=2,seconds=1.12){
   return {origin:start,target:Math.round(start)+n,at:t,span:seconds}
 }
 function indexAt(age){return age>=0&&age<1.46?sample(motion(0,0,4,1.46),age):0}

 const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 mat;
uniform vec4 wheel;  // centre local to the aperture, plane depth, orientation
uniform vec4 T;      // foreshortening and spindle direction
uniform vec3 axis;
uniform vec2 size;
out vec3 local;
out vec3 normalWS;
out vec2 screen;
out vec2 material;
vec3 camera(vec3 p){
  return vec3(dot(T.xy,p.xy)+axis.x*p.z,dot(T.zw,p.xy)+axis.y*p.z,dot(vec3(-axis.xy,axis.z),p));
}
void main(){
 float a=wheel.w,c=cos(a),s=sin(a);
 mat2 rot=mat2(c,s,-s,c);
 vec3 w=camera(vec3(rot*position.xy,position.z));
 local=position;normalWS=camera(vec3(rot*normal.xy,normal.z));material=mat;
 screen=w.xy+wheel.xy;
 gl_Position=vec4((screen/size*2.-1.)*vec2(1.,-1.),-(w.z+wheel.z)/310.,1.);
}`;
 const fragment=`#version 300 es
precision highp float;
in vec3 local;
in vec3 normalWS;
in vec2 screen;
in vec2 material;
uniform vec4 wheel;
uniform vec3 wheelData; // pitch, spoke count, bronze batch
uniform vec4 light;
out vec4 color;
float sat(float v){return clamp(v,0.,1.);}
float hash(vec2 p){vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float noise(vec2 p){
 vec2 a=floor(p),b=fract(p);b=b*b*(3.-2.*b);
 return mix(mix(hash(a),hash(a+vec2(1,0)),b.x),mix(hash(a+vec2(0,1)),hash(a+1.),b.x),b.y);
}
float bell(float x){return exp(-x*x);}
float disk(vec2 p,vec2 R){return exp(-dot(p/R,p/R));}
vec3 brass(float l){
 // Ink, oxide, burnt sienna, leaf gold, lit bevel and white glint.
 vec3 c=mix(vec3(.033,.014,.036),vec3(.25,.075,.026),smoothstep(.0,.27,l));
 c=mix(c,vec3(.554,.236,.043),smoothstep(.23,.49,l));
 c=mix(c,vec3(.95,.461,.031),smoothstep(.46,.725,l));
 c=mix(c,vec3(1.,.705,.16),smoothstep(.665,.88,l));
 c=mix(c,vec3(1.,.907,.535),smoothstep(.86,1.08,l));
 return mix(c,vec3(1.,.987,.908),smoothstep(1.055,1.32,l));
}
void main(){
 const float PI=3.14159265;
 vec2 p=screen;
 vec3 N=normalize(normalWS);
 float r=length(local.xy),d=r-wheelData.x;
 float idx=wheelData.z;
 float phase=atan(local.y,local.x)-.026;
 float arc=6.283185307/wheelData.y;
 float az=mod(phase+arc*.5,arc)-arc*.5;
 vec2 uv=vec2(r*cos(az),r*sin(az));
 float edge=material.y;
 float face=smoothstep(.86,.99,edge);
 float side=1.-smoothstep(.01,.14,edge);
 float rim=1.-step(.5,material.x);
 float spoke=step(.5,material.x)*(1.-step(1.5,material.x));
 // Paint follows the alloy. Reflections and the key-light stay in the cabin.
 vec2 gouache=vec2(uv.x+.33*uv.y,uv.y-.44*uv.x)+27.*idx;
 float mottled=noise(gouache*.084);
 float daub=noise(floor(gouache*1.24)*vec2(.184,.213));
 float patina=noise(gouache*.58);
 float grain=noise(vec2(uv.y*.121,r*1.9));
 float wear=.50*mottled+.315*daub+.115*patina+.07*grain;
 float fleck=smoothstep(.56,.64,.59*daub+.41*patina);
 float bruise=smoothstep(.55,.65,.55*mottled+.45*daub);
 float scratch=smoothstep(.77,.87,grain)*smoothstep(.32,.68,patina);
 float surface=.356*(wear-.5)+.043*fleck-.119*bruise+.077*scratch;
 float fire=disk(p-vec2(23.,96.),vec2(85.,83.))+
            1.05*disk(p-vec2(145.,244.),vec2(52.,82.));
 float top=disk(p-vec2(115.,-1.),vec2(101.,49.))+.79*disk(p-vec2(240.,133.),vec2(101.,49.));
 float amber=bell((p.y+.55*p.x-158.)/54.)+.81*bell((p.y+.74*p.x-404.)/67.);
 float shade=1.-.63*disk(p-vec2(150.,108.),vec2(62.,72.))-.47*disk(p-vec2(247.,260.),vec2(62.,61.));
 shade-=.38*disk(p-vec2(199.,46.),vec2(71.,30.))+.18*disk(p-vec2(176.,314.),vec2(48.,41.));
 vec3 K=normalize(vec3(-.879,-.312,.61));
 vec3 B=normalize(vec3(.38,-.84,.39));
 float key=dot(N,K),sky=dot(N,B);
 float intensity=(.401+.285*fire+.07*amber+.045*light.y+.027*light.x)*shade;
 float windowLight=disk(p-vec2(161.,237.),vec2(37.,27.))+.79*disk(p-vec2(66.,88.),vec2(42.,38.));
 intensity+=windowLight*.133-.057*disk(p-vec2(170.,170.),vec2(41.,20.));
 intensity+=surface+.022*grain;
 intensity+=spoke*(.05-.237*bell((r-35.)/19.)-.13*bell((d+31.5)/4.3));
 float teeth=rim*smoothstep(-12.,-8.,d);
 intensity+=teeth*(.001+.019*fire);
 // Turned gold lip, knife line along the base of the teeth and a dark recess.
 float chase=-.117*bell((d+28.6)/.7)+.143*bell((d+27.3)/.55)
             -.105*bell((d+14.2)/.48)+.09*bell((d+15.2)/.41);
 intensity+=rim*chase*face;
 intensity+=rim*.15*bell((d+26.24)/.545)*fire*face;
 float peen=noise(uv*.207+idx);
 intensity-=rim*face*.233*smoothstep(.745,.827,peen)*bell((d+19.)/5.5);
 intensity+=spoke*(.126*bell((abs(uv.y)-5.9)/.71)-.085*bell((abs(uv.y)-5.)/.69));
 intensity+=.032*bell((d+20.)/4.7);
 intensity+=.020*noise(gouache*2.7);
 // The thickness and the bevel catch different parts of the scene.
 float spec=pow(max(0.,dot(N,normalize(K+vec3(0.,0.,1.)))),12.);
 float back=pow(max(0.,dot(N,normalize(B+vec3(0.,0.,1.)))),14.);
 float facet=.245+.19*fire+surface+.62*key+1.04*spec+.086*grain;
 facet+=.12*max(0.,sky);
 float wall=.042+.215*max(0.,key)+.075*fire+.062*grain+surface;
 wall*=.64+.43*smoothstep(-15.,-2.,local.z);
 intensity=mix(mix(facet,wall,side),intensity,face);
 intensity-=.09*bell((edge-.04)/.089);
 intensity+=.155*bell((edge-.68)/.31);
 vec3 C=brass(intensity);
 float nightTone=top*.6+.003+.033*light.w;
 vec3 cold=vec3(.136,.196,.413)+vec3(.368,.401,.56)*max(0.,intensity)+surface;
 C=mix(C,cold,sat(nightTone*(.62+.52*sky)+.24*back));
 float rimlight=(.1+.75*max(0.,sky))*bell((edge-.53)/.34);
 C+=vec3(.36,.54,1.)*rimlight*(.23+.82*top);
 float sheen=bell((p.y+.57*p.x-117.)/7.2)+.84*bell((p.y+.57*p.x-312.)/11.);
 C+=vec3(.145,.147,.05)*sheen*fire*(.38+.48*grain);
 C*=1.-.285*bell((d+30.9)/.48)*spoke;
 C*=vec3(1.,.945,.84);
 C+=vec3(.083,.043,.005)*fire*smoothstep(.22,.6,intensity);
 float bars=bell((p.y+.382*p.x-303.)/4.7)+bell((p.y+.382*p.x-99.)/5.6);
 C+=vec3(.269,.193,.094)*windowLight*bars*face*(.38+.77*daub);
 C*=1.-.36*spoke*(1.-smoothstep(37.,53.,r));
 C+=vec3(.38,.244,.138)*bell((edge-.62)/.28)*max(0.,key)*(.35+fire);
 C+=vec3(.15,.16,.135)*smoothstep(.45,.78,patina)*spec;
 C*=mix(vec3(1.),vec3(.87,.86,.93),light.w);
 // Recessed rivets on each web cast a dark contact shadow and catch one hot fleck.
 if(rim>.5&&face>.95){
   vec2 stud=vec2(d+21.,az*r);
   float dist=length(stud);
   float size=2.04;
   float halo=bell((dist-2.27)/.50);
   C*=1.-.56*halo;
   vec2 tang=vec2(cos(phase+.026+wheel.w),sin(phase+.026+wheel.w));
   vec2 fixedPt=mat2(tang,vec2(-tang.y,tang.x))*stud;
   float bulb=sqrt(max(0.,1.-dot(stud,stud)/4.7));
   float enamel=.19+.26*bulb+.16*fire-.109*fixedPt.y;
   C=mix(C,brass(enamel)+vec3(.99,.835,.5)*disk(fixedPt+vec2(.52,.81),vec2(.74,.52)),1.-smoothstep(size-.23,size+.15,dist));
 }
 color=vec4(C,1.);
}`;

 let gl,canvas,half,cache='',fault='',resource;
 const fallbackStep=96;
 function init(){
   if(canvas)return;
   canvas=document.createElement('canvas');
   half=document.createElement('canvas');half.width=2*box[2];half.height=2*box[3];
   canvas.width=scale*box[2];canvas.height=scale*box[3];
   canvas.addEventListener('webglcontextlost',event=>{
     event.preventDefault();resource=null;cache='';fault='context lost'
   });
   canvas.addEventListener('webglcontextrestored',()=>{canvas=null;init()});
   try{
     gl=canvas.getContext('webgl2',{alpha:true,antialias:false,preserveDrawingBuffer:true,premultipliedAlpha:true,depth:true,stencil:false});
     if(!gl){fault='2D';return}
     const prog=gl.createProgram();
     for(const [kind,text] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
       const obj=gl.createShader(kind);gl.shaderSource(obj,text);gl.compileShader(obj);
       gl.attachShader(prog,obj);gl.deleteShader(obj)
     }
     const owner=canvas;
     function finish(){
     gl.useProgram(prog);
     const uniform=name=>gl.getUniformLocation(prog,name);
     gl.uniform4f(uniform('T'),a,b,b,d);
     gl.uniform3f(uniform('axis'),vx,vy,vz);
     gl.uniform2f(uniform('size'),box[2],box[3]);
     const buffers=teeth.map((n,j)=>{
       const buffer=gl.createBuffer(),vao=gl.createVertexArray(),data=mesh(j);
       gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
       gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
       for(const [i,length,start] of [[0,3,0],[1,3,3],[2,2,6]]){
         gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,length,gl.FLOAT,false,32,start*4)
       }
       return {vao,count:data.length/8}
     });
     gl.viewport(0,0,canvas.width,canvas.height);gl.enable(gl.DEPTH_TEST);
     gl.disable(gl.DITHER);gl.clearColor(0,0,0,0);
     resource={buffers,wheel:uniform('wheel'),info:uniform('wheelData'),light:uniform('light')};
     cache='';fault='';render(0,[0,0,1,0]);
     }
     if(typeof linkSceneProgram==='function')linkSceneProgram(gl,prog,finish,e=>{fault=String(e);console.error(e)},()=>owner===canvas);
     else{gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));finish()}
   }catch(error){resource=null;fault=String(error);console.error(error)}
 }
 function render(q,light) {
   const key=wrap(q)+':'+light.join();
   if(cache===key)return;
   cache=key;
   gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
   gl.uniform4fv(resource.light,light);
   const phi=angles(q);
   for(const [i,m] of resource.buffers.entries()){
     gl.uniform4f(resource.wheel,hubs[i][0]-box[0],hubs[i][1]-box[1],i?-vx*u-vy*v:0,phi[i]);
     gl.uniform3f(resource.info,pitch[i],teeth[i]/4,i);
     gl.bindVertexArray(m.vao);gl.drawArrays(gl.TRIANGLES,0,m.count)
   }
   const reduce=half.getContext('2d');
   reduce.globalCompositeOperation='copy';reduce.imageSmoothingEnabled=true;
   reduce.drawImage(canvas,0,0,half.width,half.height)
 }
 function draw(ctx,step,light=[0,0,1,0],raw=false){
   init();
   ctx.save();
   if(!raw){ctx.shadowColor='rgba(6,1,12,.87)';ctx.shadowBlur=6;ctx.shadowOffsetX=5.1;ctx.shadowOffsetY=6.7}
   const [x,y,w,h]=box;
   if(resource){
     render(step,light);
     ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='low';
     ctx.drawImage(half,x,y,w,h)
   }else{
     const atlas=document.getElementById('clockSteel');
     const f=Math.round(wrap(step)*fallbackStep/4)%fallbackStep;
     if(atlas?.naturalWidth)ctx.drawImage(atlas,f%12*w,Math.floor(f/12)*h,w,h,x,y,w,h)
   }
   ctx.restore()
 }
 function status(){return {ready:!!resource,fault,error:gl?.getError()??0}}
 // The offline geometry check uses these exact build parameters without a DOM.
 if(typeof module==='object'&&module.exports)module.exports={rims,u,v,angles,pitch,teeth,mesh,sample,motion};
 return {draw,init,status,motion,sample,indexAt,box};
})();
;/* Clock Cove stationary layers. Coordinates are native painting pixels (1672 × 941). */
const coveStator = (() => {
  const width = 1672;
  const height = 941;
  const left = 1316;
  const bottom = 440;
  const patchWidth = width - left;

  // Outer bevel of the dial and the seahorse crest. Leave the thin blue
  // highlight on the bevel, but cut away the machinery behind it.
  const rimEdge = [
    'M1240 -10 L1240 12 C1283 28 1304 41 1325 54',
    'C1351 69 1377 85 1402 105 C1430 128 1454 157 1470 179',
    'C1474 182 1481 185 1485 191 C1492 197 1497 204 1502 212',
    'C1509 221 1516 232 1521 241 C1528 251 1532 263 1536 273',
    'C1542 289 1547 307 1551 325 C1555 340 1558 353 1560 366',
    'C1566 373 1570 383 1572 395 C1576 396 1581 400 1581 406',
    'C1582 413 1577 420 1571 422 L1571 450',
  ].join(' ');
  const rim = new Path2D(rimEdge + ' H1240Z');
  const opening = new Path2D(rimEdge + ' H1680V-10H1240Z');

  const shafts = new Path2D([
    // Upper tube, with the two lips of its bearing.
    'M1643 -3 H1675 V47 C1649 55 1626 66 1605 75',
    'C1603 86 1598 97 1588 103 C1579 109 1566 112 1555 111',
    'C1544 111 1534 106 1528 100 C1522 92 1519 82 1519 72',
    'C1519 65 1519 58 1521 51 C1523 40 1529 31 1538 26',
    'C1547 20 1556 18 1567 17 C1578 16 1589 19 1596 23',
    'C1612 16 1627 10 1643 4Z',

    // Exposed collar at the right edge, concentric with the lower wheel.
    'M1675 220 C1664 232 1657 244 1656 257',
    'C1654 269 1658 281 1665 291 L1675 293Z',

    // Lower carrier and drum. The blue arc to its left is rear machinery.
    'M1675 291 C1668 291 1658 294 1652 296',
    'C1645 288 1633 286 1622 288 C1617 289 1613 290 1608 292',
    'L1609 298 C1597 303 1588 312 1583 320',
    'C1571 320 1563 323 1559 330 C1556 337 1558 346 1564 350',
    'L1567 351 Q1568 358 1575 359 Q1580 359 1583 356',
    'C1587 372 1600 382 1617 385 C1627 387 1638 383 1644 381',
    'C1655 388 1664 389 1675 388Z',

    // The original first link and the visible shoulders of the next link.
    'M1614 374 C1613 385 1613 400 1614 411 C1615 423 1623 431 1634 431',
    'C1640 431 1645 429 1646 425 C1641 425 1637 422 1635 419',
    'C1629 410 1629 397 1630 383 L1633 377Z',
    'M1638 382 L1649 387 L1649 406 Q1644 404 1638 405Z',
    'M1642 405 C1651 405 1658 411 1661 420 L1665 438 H1655',
    'C1653 426 1650 420 1643 418 Q1638 417 1638 413Z',
    'M1617 411 Q1608 418 1608 428 L1608 439 H1618 L1618 430 Q1619 422 1623 420Z',
  ].join(' '));

  let source;
  let backing;
  let bedLayer;
  let frontLayer;

  function surface() {
    const canvas = document.createElement('canvas');
    canvas.width = patchWidth;
    canvas.height = bottom;
    const ctx = canvas.getContext('2d');
    ctx.translate(-left, 0);
    return ctx;
  }

  function crop(ctx, image, x, y, w, h, dx = x, dw = w) {
    ctx.drawImage(image, x, y, w, h, dx, y, dw, h);
  }

  function fade(ctx, y0, y1) {
    const alpha = ctx.createLinearGradient(0, y0, 0, y1);
    alpha.addColorStop(0, '#000');
    alpha.addColorStop(0.25, '#000e');
    alpha.addColorStop(0.75, '#0002');
    alpha.addColorStop(1, '#0000');
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = alpha;
    ctx.fillRect(left, 0, patchWidth, bottom);
    ctx.globalCompositeOperation = 'source-over';
  }

  function makeBed(clear) {
    const wood = surface();
    crop(wood, clear, left, 0, patchWidth, bottom);

    // Remove the alternate chain painted on the clean plate. Continue the
    // adjacent horizontal timber and the dark recess at their existing heights.
    const timber = surface();
    crop(timber, clear, 1584, 300, 15, 140, 1588, 84);
    const across = timber.createLinearGradient(1588, 0, 1602, 0);
    across.addColorStop(0, '#0000');
    across.addColorStop(1, '#000');
    const down = timber.createLinearGradient(0, 304, 0, 320);
    down.addColorStop(0, '#0000');
    down.addColorStop(1, '#000');
    timber.globalCompositeOperation = 'destination-in';
    timber.fillStyle = across;
    timber.fillRect(1588, 300, 84, 140);
    timber.fillStyle = down;
    timber.fillRect(1588, 300, 84, 140);
    wood.drawImage(timber.canvas, left, 0);

    // Stationary, soft shadows across the recess, entirely from the clean bed.
    for (const [x, y, rx, ry, opacity] of [
      [1545, 120, 115, 145, 0.29],
      [1655, 307, 116, 128, 0.42],
    ]) {
      wood.save();
      wood.translate(x, y);
      wood.scale(rx, ry);
      const shade = wood.createRadialGradient(0, 0, 0, 0, 0, 1);
      shade.addColorStop(0, 'rgba(8, 5, 8, ' + opacity + ')');
      shade.addColorStop(0.55, 'rgba(9, 6, 9, ' + opacity * 0.52 + ')');
      shade.addColorStop(1, 'rgba(9, 6, 9, 0)');
      wood.fillStyle = shade;
      wood.fillRect(-1, -1, 2, 2);
      wood.restore();
    }

    // The left seam follows the bevel. At the top the replacement starts
    // earlier to cover the blue rear wheel where it exits the frame.
    const mask = surface();
    mask.filter = 'blur(1.25px)';
    mask.fill(opening);
    mask.filter = 'none';
    const side = mask.createLinearGradient(1339, 0, 1356, 0);
    side.addColorStop(0, '#0000');
    side.addColorStop(1, '#000');
    mask.globalCompositeOperation = 'destination-in';
    mask.fillStyle = side;
    mask.fillRect(left, 0, patchWidth, bottom);
    fade(mask, 402, 437);

    wood.globalCompositeOperation = 'destination-in';
    wood.drawImage(mask.canvas, left, 0);
    return wood.canvas;
  }

  function makeFront(img) {
    const foreground = surface();
    foreground.save();
    foreground.clip(shafts);
    crop(foreground, img, left, 0, patchWidth, bottom);
    foreground.restore();

    fade(foreground, 426, 439);

    const trim = surface();
    trim.save();
    trim.clip(rim);
    crop(trim, img, left, 0, patchWidth, bottom);
    trim.restore();
    // Keep only the outer strip that can cover a new wheel.
    trim.globalCompositeOperation = 'destination-in';
    trim.lineWidth = 39;
    trim.lineCap = 'round';
    trim.lineJoin = 'round';
    // Include the complete enamel head at the rim. On the 2D path even
    // the still backing is compressed; the crest must retain its fine lines.
    trim.stroke(new Path2D(rimEdge+' M1475 211 L1488 222 L1495 238'));
    const edge = trim.createLinearGradient(1407, 0, 1435, 0);
    edge.addColorStop(0, '#0000');
    edge.addColorStop(1, '#000');
    trim.fillStyle = edge;
    trim.fillRect(left, 0, patchWidth, bottom);
    fade(trim, 390, 419);
    foreground.drawImage(trim.canvas, left, 0);
    return foreground.canvas;
  }

  function paint(ctx, layer) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'transparent';
    ctx.filter = 'none';
    ctx.drawImage(layer, left, 0);
    ctx.restore();
  }

  function init(img, clear, bed) {
    for (const image of [img, clear]) {
      if (image.naturalWidth !== width || image.naturalHeight !== height) {
        throw new RangeError('Clock Cove requires loaded 1672 × 941 paintings');
      }
    }
    if (img !== source || clear !== backing) {
      bedLayer = makeBed(clear);
      frontLayer = makeFront(img);
      source = img;
      backing = clear;
    }
    paint(bed, bedLayer);
  }

  function front(ctx) {
    if (frontLayer) paint(ctx, frontLayer);
  }

  return { init, front };
})();




;/* Clock Cove, 1672 × 941. Source is the approved, decoded painting. */
const coveParrot = (() => {
  const TAU = 2 * Math.PI;
  const CHIRP = 0.20; // First full opening, measured from the tap. Sound is owned by the scene.
  const paths = {
    cheek: 'M1264 641 C1269 633 1283 632 1290 639 C1297 645 1296 655 1288 660 C1279 665 1267 662 1263 654 C1261 648 1262 644 1264 641Z',
    eye: 'M1246 612 C1253 597 1268 599 1276 608 C1282 616 1283 626 1279 634 C1275 638 1269 638 1263 643 C1252 652 1243 643 1243 632 C1243 624 1244 617 1246 612Z',
    mouth: 'M1233 664 C1241 662 1247 662 1253 655 C1254 659 1254 665 1253 671 C1252 677 1250 682 1247 681 C1244 680 1241 675 1241 670 Q1239 667 1233 665Z',
    tongue: 'M1240 668 C1244 667 1249 660 1253 658 C1254 663 1253 673 1250 679 Q1247 685 1243 677Z',
    // All the moving wing detail sits on the original wing, away from its outer ink.
    wing: 'M1304 718 C1312 709 1334 712 1357 717 C1387 726 1414 746 1421 771 C1424 782 1407 792 1394 798 C1384 802 1363 803 1343 793 C1326 784 1313 770 1308 752 C1304 739 1301 728 1304 718Z',
  };

  let art;
  let p;
  let skin;
  let crest;
  let cleanArt;
  let lowerBeak;
  let wing;
  let fringe;

  function canvas(w, h) {
    const value = document.createElement('canvas');
    value.width = w;
    value.height = h;
    return value;
  }

  const unit = x => Math.max(0, Math.min(1, x));
  function smooth(x) {
    x = unit(x);
    return x * x * (3 - 2 * x);
  }

  function windowAt(t, start, peak, end) {
    if (t <= start || t >= end) return 0;
    if (t < peak) return smooth((t - start) / (peak - start));
    return smooth((end - t) / (end - peak));
  }

  function layer(source, x, y, w, h, outline, weight) {
    const pixels = canvas(w, h);
    const c = pixels.getContext('2d',{willReadFrequently:true});
    c.save();
    c.translate(-x, -y);
    if (outline) c.clip(outline);
    c.drawImage(source, x, y, w, h, x, y, w, h);
    c.restore();
    if (weight) {
      const field = c.getImageData(0, 0, w, h);
      for (let row = 0; row < h; row++) {
        for (let column = 0; column < w; column++) {
          const alpha = (row * w + column) * 4 + 3;
          field.data[alpha] *= weight(x + column + 0.5, y + row + 0.5);
        }
      }
      c.putImageData(field, 0, 0);
    }
    return { pixels, x, y };
  }

  function put(ctx, part) {
    ctx.drawImage(part.pixels, part.x, part.y);
  }

  function hinged(ctx, part, x, y, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.translate(-x, -y);
    put(ctx, part);
    ctx.restore();
  }

  // A single matte follows the outside ink, including the pale painted rim.
  // Its lower edge sits in the stationary crown, below the bend.
  const CREST = {
    x: 1269, y: 499, width: 120, height: 97, anchor: 590,
    outline: 'M1272 566 C1277 564 1283 562 1290 559'
      + ' C1292 545 1298 533 1307 524 C1317 513 1331 507 1343 508'
      + ' C1354 508 1361 514 1361 523 C1361 531 1355 537 1349 541'
      + ' C1356 540 1368 540 1375 545 C1380 548 1382 552 1382 556'
      + ' C1382 563 1374 566 1365 567 C1370 569 1376 573 1376 578'
      + ' C1377 582 1373 584 1370 584 C1373 588 1378 592 1380 596'
      + ' L1271 596Z',
  };

  function prepareCrest(image, clear) {
    const { x, y, width, height, anchor, outline } = CREST;
    const pixels = canvas(width, height);
    const ctx = pixels.getContext('2d', { willReadFrequently: true });
    const output = ctx.createImageData(width, height);
    ctx.drawImage(image, -x, -y);
    const original = ctx.getImageData(0, 0, width, height).data;
    ctx.clearRect(0, 0, width, height);
    if (clear) ctx.drawImage(clear, -x, -y);
    const clean = clear && ctx.getImageData(0, 0, width, height).data;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(-x, -y);
    ctx.fill(new Path2D(outline));
    ctx.restore();
    const matte = ctx.getImageData(0, 0, width, height).data;
    const bed = new Uint8ClampedArray(original);
    // When a feather bends, the revealed strip belongs to the town.
    // Extend nearby colours from the same four exposures as the clock,
    // leaving the opaque ink and the neutral evening exactly as painted.
    const plates = ['coveAM','coveDay',null,'coveNight'].map(id => {
      const plate = id && document.getElementById(id);
      if (!plate?.naturalWidth) return null;
      ctx.drawImage(plate, -x, -y);
      return ctx.getImageData(0,0,width,height).data;
    });
    ctx.clearRect(0,0,width,height);
    const bias = plates.map(source => source && new Int16Array(original.length));
    const feather = new Float32Array(original.length);
    const reach = 9;
    const offsets = [];
    for (let oy = -reach; oy <= reach; oy++) {
      for (let ox = -reach; ox <= reach; ox++) {
        const distance = Math.hypot(ox, oy);
        if (distance && distance <= reach) offsets.push({ ox, oy, distance, weight: 1 / distance ** 6 });
      }
    }
    offsets.sort((a, b) => a.distance - b.distance);
    for (let row = 1; row <= anchor - y; row++) {
      for (let col = 1; col < width - 1; col++) {
        const i = (row * width + col) * 4;
        const coverage = matte[i + 3] / 255;
        if (coverage === 0) continue;
        // Continue the neighboring painting across the old edge. Deeper in the
        // footprint, use the matching coordinates of the clean background.
        const nearby = [0, 0, 0];
        const taps = [];
        let total = 0;
        let closest = reach;
        for (const { ox, oy, distance, weight } of offsets) {
          if (distance > closest + 1.25) break;
          const sx = col + ox;
          const sy = row + oy;
          if (sx <= 0 || sx >= width - 1 || sy < 0 || sy >= height) continue;
          const j = (sy * width + sx) * 4;
          if (matte[j + 3] || matte[j - 1] || matte[j + 7]) continue;
          closest = Math.min(closest, distance);
          taps.push(j, weight);
          total += weight;
          for (let k = 0; k < 3; k++) nearby[k] += original[j + k] * weight;
        }
        const blend = clean ? smooth((closest - 1) / 5) : 0;
        for (let k = 0; k < 3; k++) {
          const edge = total ? nearby[k] / total : (clean || original)[i + k];
          bed[i + k] = edge + ((clean || original)[i + k] - edge) * blend;
          if (total && closest <= 8) for (const n of [0,1,3]) {
            if (!plates[n]) continue;
            let delta = 0;
            for (let u = 0; u < taps.length; u += 2) {
              const j = taps[u]+k;
              delta += taps[u+1] * (plates[n][j] - original[j]);
            }
            bias[n][i+k] = Math.round(delta/total);
          }
          // Store the foreground in premultiplied form so resampling the ink
          // and its coverage together preserves the original edge colors.
          feather[i + k] = original[i + k] - bed[i + k] * (1 - coverage);
        }
        feather[i + 3] = coverage;
      }
    }
    return { pixels, ctx, output, bed, bias, feather, x, y };
  }

  function paintCrest(ctx, angle, light) {
    if (Math.abs(angle) < 0.0001) return;
    const { pixels, ctx: raster, output, bed, bias, feather, x, y } = crest;
    const { width, data } = output;
    const bend = angle / 0.113;
    for (let row = 1; row < CREST.anchor - y; row++) {
      const sway = bend * smooth((CREST.anchor - y - row) / 81);
      // The short feathers follow the bend while keeping clear of the clock tick.
      const sweep = 7.1 - 4.1 * smooth((y + row - 529) / 20);
      for (let col = 1; col < width - 1; col++) {
        const i = (row * width + col) * 4;
        const amount = sway * smooth((x + col - 1286) / 42);
        const sx = col - sweep * amount;
        const sy = row - 3.5 * amount;
        const left = Math.floor(sx);
        const top = Math.floor(sy);
        if (!amount || left < 0 || left >= width - 1 || top < 0) {
          data[i + 3] = 0;
          continue;
        }
        const fx = sx - left;
        const fy = sy - top;
        const tl = (top * width + left) * 4;
        const bl = tl + width * 4;
        function sample(channel) {
          const a = feather[tl + channel] * (1 - fx) + feather[tl + 4 + channel] * fx;
          const b = feather[bl + channel] * (1 - fx) + feather[bl + 4 + channel] * fx;
          return a * (1 - fy) + b * fy;
        }
        const coverage = sample(3);
        if (!coverage && !feather[i + 3]) {
          data[i + 3] = 0;
          continue;
        }
        for (let k = 0; k < 3; k++) {
          const j=i+k;
          const shift = light && bias[0] && bias[1] && bias[3]
            ? bias[0][j]*light[0]+bias[1][j]*light[1]+bias[3][j]*light[3] : 0;
          const revealed = Math.max(0, feather[i+3] - coverage);
          data[j] = sample(k) + bed[j] * (1 - coverage) + shift * revealed;
        }
        data[i + 3] = 255;
      }
    }
    raster.putImageData(output, 0, 0);
    put(ctx, crest);
  }

  function init(image, clear) {
    const clean = clear?.complete && clear.naturalWidth === 1672 && clear.naturalHeight === 941 ? clear : null;
    if (art === image) {
      if (cleanArt !== clean) {
        crest = prepareCrest(image, clean);
        cleanArt = clean;
      }
      return;
    }
    if (!image.complete || image.naturalWidth !== 1672 || image.naturalHeight !== 941) return;
    art = image;
    p = Object.fromEntries(Object.entries(paths).map(([name, value]) => [name, new Path2D(value)]));

    // Continue the neighboring cream plumage across the socket.
    const face = canvas(51, 56);
    const faceCtx = face.getContext('2d');
    faceCtx.drawImage(art, 1293, 596, 6, 48, 0, 0, 51, 56);
    const sideLight = faceCtx.createLinearGradient(4, 0, 35, 18);
    sideLight.addColorStop(0, '#fff3d56b');
    sideLight.addColorStop(1, '#fff0cd00');
    faceCtx.fillStyle = sideLight;
    faceCtx.fillRect(0, 0, 51, 56);
    const skinMatte = canvas(51, 56);
    const matte = skinMatte.getContext('2d');
    matte.translate(-1237, -596);
    matte.filter = 'blur(1.35px)';
    matte.fill(new Path2D('M1244 609 C1252 593 1270 599 1278 606 C1286 614 1286 628 1281 636 C1277 641 1267 641 1263 646 C1255 653 1244 648 1241 637 C1240 626 1242 617 1244 609Z'));
    faceCtx.globalCompositeOperation = 'destination-in';
    faceCtx.drawImage(skinMatte, 0, 0);
    skin = { pixels: face, x: 1237, y: 596 };

    crest = prepareCrest(image, clean);
    cleanArt = clean;

    lowerBeak = layer(art, 1239, 655, 17, 30, p.tongue, (x, y) => smooth((y - 656) / 5));
    wing = layer(art, 1301, 707, 125, 99, p.wing, (x, y) =>
      smooth((x - 1304) / 18) * smooth((1420 - x) / 24)
      * smooth((y - 716) / 13) * smooth((795 - y) / 15));
    const wool = new Path2D('M1276 766 Q1290 770 1303 768 L1309 795 Q1292 803 1269 794Z');
    fringe = layer(art, 1267, 765, 44, 37, wool, (x, y) =>
      smooth((x - 1272) / 8) * smooth((1306 - x) / 8)
      * smooth((y - 770) / 10) * smooth((795 - y) / 8));
  }

  function lids(ctx, blink) {
    if (blink < 0.015) return;
    const upper = 604 + 19 * blink;
    // The lower eyelid meets the ink of the upper one. A remaining slit
    // would leave a bright flash on one side of the pupil at full closure.
    const lower = 644 - 16 * blink - 7.1 * smooth((blink - 0.61) / 0.34);
    const upperCurve = 14 * (1 - blink) + 2.8 * blink;
    const lowerCurve = 7 * (1 - blink);
    const upperLid = new Path2D();
    upperLid.moveTo(1241, upper + 7);
    upperLid.bezierCurveTo(1251, upper - upperCurve, 1268, upper - upperCurve, 1285, upper + 7);
    upperLid.lineTo(1285, 596);
    upperLid.lineTo(1241, 596);
    upperLid.closePath();
    const lowerLid = new Path2D();
    lowerLid.moveTo(1241, lower - 3);
    lowerLid.bezierCurveTo(1250, lower + lowerCurve, 1272, lower + lowerCurve, 1285, lower - 3);
    lowerLid.lineTo(1285, 653);
    lowerLid.lineTo(1241, 653);
    lowerLid.closePath();
    ctx.save();
    ctx.save();
    ctx.clip(lowerLid);
    put(ctx, skin);
    ctx.restore();
    ctx.clip(upperLid);
    put(ctx, skin);
    ctx.restore();

    ctx.save();
    ctx.clip(p.eye);
    ctx.strokeStyle = '#382318';
    ctx.globalAlpha *= smooth(blink / 0.3);
    ctx.lineWidth = 1.65 + 1.25 * blink;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(1246, upper + 4);
    ctx.bezierCurveTo(1254, upper - 0.78 * upperCurve,
      1268, upper - 0.78 * upperCurve, 1278, upper + 4);
    ctx.stroke();
    ctx.restore();

    // The existing cheek is in front of the lower lid.
    ctx.save();
    ctx.clip(p.cheek);
    ctx.drawImage(art, 1260, 632, 38, 35, 1260, 632, 38, 35);
    ctx.restore();
  }

  function jaw(ctx, hit) {
    if (Math.abs(hit) < 0.012) return;
    ctx.save();
    ctx.clip(p.mouth);
    const cavity = ctx.createLinearGradient(1239, 661, 1252, 682);
    cavity.addColorStop(0, '#27090e');
    cavity.addColorStop(0.52, '#59141a');
    cavity.addColorStop(1, '#ac4630');
    ctx.fillStyle = cavity;
    ctx.globalAlpha *= smooth(Math.abs(hit) / 0.115);
    ctx.fill(p.mouth);
    hinged(ctx, lowerBeak, 1259, 655, hit);
    ctx.restore();
  }

  function draw(ctx, t, elapsed, dir, light) {
    if (!art) return;
    const tap = elapsed >= 0 && elapsed < 1.48;
    const phase = ((t % 9.7) + 9.7) % 9.7;
    const blink = Math.max(
      windowAt(phase, 1.16, 1.26, 1.43),
      windowAt(phase, 5.13, 5.22, 5.38),
      0.85 * windowAt(phase, 5.46, 5.54, 5.67),
      tap ? 0.98 * windowAt(elapsed, 0.051, 0.142, 0.242) : 0,
    );
    const lift = tap ? windowAt(elapsed, 0, 0.22, 0.63) : 0;
    const settle = tap ? windowAt(elapsed, 0.29, 0.49, 1.40) : 0;
    const breath = Math.sin(TAU * t / 3.75);
    const idleRuffle = windowAt(phase, 6.36, 6.58, 7.07);
    const crestAngle = 0.043 * idleRuffle + 0.113 * lift
      + 0.021 * settle * Math.cos((elapsed - 0.49) * 19);
    const first = tap ? windowAt(elapsed, 0.112, CHIRP, 0.29) : 0;
    const rebound = tap ? windowAt(elapsed, 0.308, 0.373, 0.49) : 0;
    const inhale = tap ? windowAt(elapsed, 0.026, 0.095, 0.158) : 0;
    ctx.save();
    ctx.imageSmoothingEnabled = true;

    paintCrest(ctx, crestAngle, light);
    const shoulder = 0.018 * breath - 0.049 * lift + 0.025 * settle;
    if (Math.abs(shoulder) > 0.002) hinged(ctx, wing, 1321, 719, shoulder);
    const woolAngle = 0.016 * Math.sin(TAU * (t - 0.25) / 3.75)
      + (dir < 0 ? -1 : 1) * 0.08 * settle * Math.cos((elapsed - 0.5) * 15);
    if (Math.abs(woolAngle) > 0.002) hinged(ctx, fringe, 1290, 771, woolAngle);
    lids(ctx, blink);
    jaw(ctx, 0.28 * inhale - 0.24 * first - 0.16 * rebound);
    ctx.restore();
  }

  return { init, draw };
})();


;const coveCutter = (() => {
  const { cos, sin, exp } = Math;

  // Each row follows the clock's light vector: dawn, noon, dusk, night.
  function color(light, tones, alpha = 1) {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < 4; i++) {
      const hue = tones[i], weight = light[i];
      r += (hue >> 16) * weight;
      g += ((hue >> 8) & 255) * weight;
      b += (hue & 255) * weight;
    }
    return `rgba(${r},${g},${b},${alpha})`;
  }

  const hull = new Path2D('M-26 -11 Q-12 -17 22 -21 L28 -24 L26 -13 Q13 -3 -20 1Z');
  const deck = new Path2D('M-25 -11 Q-18 -16 28 -23 Q24 -14 -15 -6Z');
  const topside = new Path2D('M-26 -12 L-18 -7 Q7 -7 29 -23 L25 -15 Q18 -6 -16 1 L-23 -2Z');
  const transom = new Path2D('M-26 -12 L-18 -7 L-16 1 L-23 -2Z');
  const rail = new Path2D('M-26 -12 L-18 -7 Q7 -7 29 -23');
  const strake = new Path2D('M-24.65 -8.45 L-17.35 -3.8 Q10 -4.4 26.2 -18.4');
  const waterline = new Path2D('M-19 .05 L-16 .48 Q6.1 -4.07 16.8 -9.47');
  const mast = new Path2D('M-4 -5 L2 -81');
  const mastEdge = new Path2D('M-3.1 -13 L1.87 -76');
  const spars = new Path2D('M14 -15 L38 -29 M-24 -22 L-2.97 -18 M-21 -62 L.89 -67');
  const stays = new Path2D('M-25 -11.2 L1.37 -73 L38 -29 M-21 -62 L1.29 -72');
  const sheets = new Path2D('M-24 -22 L-25 -11.2 M31 -28 L28.3 -22.5');
  const lampPosts = new Path2D('M11 -14 L11 -22 M-20 -9 L-20 -15');

  function quad(a, b, c, u) {
    return (1 - u) * ((1 - u) * a + u * b) + u * ((1 - u) * b + u * c);
  }

  function draw(g, t, signal, course, light) {
    const [x, y, z] = course;
    const c = (tones, alpha) => color(light, tones, alpha);
    function pen(path, tone, width) {
      g.strokeStyle = tone;
      g.lineWidth = width;
      g.stroke(path);
    }
    function ramp(x0, y0, x1, y1, stops) {
      const gradient = g.createLinearGradient(x0, y0, x1, y1);
      for (const [at, tones] of stops) gradient.addColorStop(at, c(tones));
      return gradient;
    }

    const flash = (start, width) => exp(-(((signal - start) / width) ** 2));
    const reply = flash(.26, .2) + .83 * flash(.68, .16);
    const lamp = .89 + .044 * sin(t * 13.9) + reply * .67;
    const flame = lamp * (.39 * light[0] + light[2] + .92 * light[3]) + .85 * reply * light[1];
    const spill = lamp * (.14 * light[0] + .29 * light[2] + .84 * light[3]);

    function glow(cx, cy, radius, strength) {
      const gradient = g.createRadialGradient(cx, cy, 0, cx, cy, radius);
      gradient.addColorStop(0, `rgba(255,235,172,${Math.min(1, strength)})`);
      gradient.addColorStop(.24, `rgba(255,188,101,${Math.min(1, strength * .64)})`);
      gradient.addColorStop(.62, `rgba(255,140,68,${Math.min(1, strength * .19)})`);
      gradient.addColorStop(1, 'rgba(255,140,68,0)');
      return gradient;
    }

    g.save();
    g.lineCap = g.lineJoin = 'round';
    g.translate(x, y);
    g.scale(z, z);
    g.translate(0, .62 * sin(2.33 * t) + .23 * cos(3.76 * t));
    g.rotate(.011 * sin(2.41 * t + .46) + .009 * cos(t * 1.45));
    const wind = .84 * sin(t * 3.11) + .42 * cos(t * 4.73);

    g.fillStyle = c([0x30293e, 0x35384b, 0x231f3c, 0x161e38]);
    g.fill(hull);
    pen(hull, c([0x27334d, 0x2d4559, 0x152348, 0x152344]), .87);

    g.fillStyle = ramp(-22, -9, 12, -16, [
      [0, [0x875759, 0x777b84, 0x93452b, 0x414568]],
      [.34, [0xc18774, 0xb99d7b, 0xea7929, 0x585479]],
      [.67, [0xe8b098, 0xe7c695, 0xffcf69, 0x677391]],
      [1, [0x80606b, 0x726775, 0x75332c, 0x353c60]],
    ]);
    g.fill(deck);
    if (flame > 0) {
      g.fillStyle = glow(11, -20, 18, .66 * flame);
      g.fill(deck);
    }

    pen(spars, c([0x654b56, 0x566776, 0x684039, 0x404c71]), 1.12);
    pen(stays, c([0xad8d89, 0x8b9b9e, 0xc49b67, 0x6477a0]), .62);
    pen(sheets, c([0x9a7778, 0x788897, 0xa57a52, 0x526388]), .55);
    pen(mast, c([0x573e53, 0x455362, 0x452236, 0x252d50]), 1.76);
    pen(mastEdge, c([0xe5b89f, 0xccbb9b, 0xffca74, 0x798bb4]), .5);

    const mainClewEdge = `M-21 -62 Q${-32 + wind} -43 -24 -22`;
    const jibLeech = `M1 -63 Q${19 + wind} -45 31 -28`;
    const mainsail = new Path2D(`${mainClewEdge} Q-16 -25 -4 -19 Q${wind - 4} -44 .5 -66 Q-13 -65 -21 -62Z`);
    const jib = new Path2D(`${jibLeech} Q15 -29 -.8 -18 Q${wind - 2} -40 1 -63Z`);

    function sail(path, edge, cloth, seams, thread, shadow, rim) {
      g.fillStyle = cloth;
      g.fill(path);
      g.save();
      g.clip(path);
      if (spill > 0) {
        g.fillStyle = glow(11, -20, 25 + reply * 3, spill);
        g.fill(path);
      }
      pen(seams, c(thread, .35), .53);
      g.restore();
      pen(path, c(shadow), .48);
      pen(edge, c(rim, .83), .74);
    }

    const mainSeams = new Path2D();
    const jibSeams = new Path2D();
    for (const u of [.14, .35, .57, .79]) {
      // Interpolate the boundary curves so every seam meets the moving hem.
      mainSeams.moveTo(quad(-21, -13, .5, u), quad(-62, -65, -66, u));
      mainSeams.quadraticCurveTo(-32 + wind + 28 * u, -43 - u,
        quad(-24, -16, -4, u), quad(-22, -25, -19, u));
      const controlX = wind - 2 + 21 * u;
      const controlY = -40 - 5 * u;
      const footX = quad(-.8, 15, 31, u);
      const footY = quad(-18, -29, -28, u);
      const start = .12;
      jibSeams.moveTo(quad(1, controlX, footX, start), quad(-63, controlY, footY, start));
      jibSeams.quadraticCurveTo(controlX + (footX - controlX) * start,
        controlY + (footY - controlY) * start, footX, footY);
    }

    sail(mainsail, new Path2D(mainClewEdge), ramp(-18, -65, -8, -20, [
      [0, [0xbe9297, 0x9db3c7, 0xe6925f, 0x758cb9]],
      [.24, [0xe3b3ab, 0xd4d9d3, 0xf3ab62, 0x5d75a7]],
      [.52, [0xf8d4c2, 0xf2e5c7, 0xffd380, 0x4c6295]],
      [.77, [0xffedd7, 0xfff2d6, 0xffe691, 0x405585]],
      [1, [0xe1b4ac, 0xa3b9cb, 0xffc257, 0x2c3b66]],
    ]), mainSeams,
    [0x9d6669, 0x7d8b98, 0xa64733, 0xa4b5db],
    [0xa87a7e, 0x8795a3, 0x9f5838, 0x364569],
    [0xffefdf, 0xfff8e6, 0xfff4c2, 0x98add6]);

    sail(jib, new Path2D(jibLeech), ramp(7, -59, 11, -22, [
      [0, [0xf4d4cb, 0xf4eee1, 0xffe7a7, 0x99add5]],
      [.34, [0xeac0c3, 0xc4d3df, 0xffd682, 0x617baa]],
      [.67, [0xffecd8, 0xfff5dc, 0xfff9c1, 0x536d9f]],
      [1, [0xd4a5a9, 0xa5bacb, 0xf5a13c, 0x33446f]],
    ]), jibSeams,
    [0x9b666e, 0x778da0, 0xb25d40, 0x9cade0],
    [0xaa7c83, 0x8396a7, 0xa35844, 0x45547e],
    [0xffecdf, 0xfff6e2, 0xfff4c2, 0x9eb5dd]);

    const pennant = new Path2D(`M2 -78 Q6 -81 11 -78 T${21 + wind} ${-80 + wind * 1.6} Q15 ${-76 + wind * 2} 10 -75 L2 -74Z`);
    g.fillStyle = c([0xfbe0d5, 0xf8efd8, 0xfff2c7, 0x9eadd0]);
    g.fill(pennant);
    if (reply > 0) {
      g.fillStyle = c([0xfff4e3, 0xfff8df, 0xfffae0, 0xffdab2], .47 * reply);
      g.fill(pennant);
    }
    pen(pennant, c([0xae727b, 0xa3978a, 0xaa5135, 0x576a99]), .39);

    g.fillStyle = ramp(-13, -12, -9, 0, [
      [0, [0xd89a83, 0xc6a47f, 0xf5a659, 0x58638a]],
      [.33, [0x80505a, 0x775d5d, 0x72302c, 0x353654]],
      [.67, [0x50324e, 0x554351, 0x512338, 0x242b4c]],
      [1, [0x2c233e, 0x343448, 0x221632, 0x171e39]],
    ]);
    g.fill(topside);
    const hullEdge = c([0x402b42, 0x3e3a4b, 0x231629, 0x1b2440]);
    pen(topside, hullEdge, .66);
    g.fillStyle = c([0x87505b, 0x75616b, 0x703431, 0x353957]);
    g.fill(transom);
    pen(transom, hullEdge, .66);
    pen(rail, c([0xf3c3a9, 0xf3d7a8, 0xffcd78, 0x7c90b7]), .74);

    g.save();
    g.clip(topside);
    pen(strake, c([0xcf967e, 0xc69971, 0xffa94b, 0x626f99]), .72);
    pen(waterline, c([0xc3d3e2, 0xc7e4f0, 0xc7f5ff, 0x86a8d1]), .77);
    const darkGlass = c([0x6a5874, 0x536777, 0x654459, 0x394765]);
    for (let i = 0; i < 6; i++) {
      const wx = -12.2 + i * 5.45, wy = -4 - i * i * .343;
      g.fillStyle = darkGlass;
      g.fillRect(wx, wy, 1.57, 1.29);
      if (flame > 0) {
        const glass = i === 3 ? [0xffe6c6, 0xffeee0, 0xfffbd5, 0xffe3af] : [0xf6c8a9, 0xf6e2c4, 0xffd89c, 0xfac183];
        g.fillStyle = c(glass, Math.min(1, flame));
        g.fillRect(wx, wy, 1.57, 1.29);
      }
    }
    g.restore();

    pen(lampPosts, c([0x674052, 0x485867, 0x4b152a, 0x303451]), .9);
    const lampGlass = c([0xa78482, 0x92a1a0, 0xb28770, 0x707b91]);
    g.fillStyle = lampGlass;
    g.fillRect(9.9, -21.5, 2.2, 3.8);
    g.fillRect(-20.9, -14.5, 1.75, 2.61);
    if (flame > 0) {
      const radius = 8.5 + 5.5 * reply;
      g.fillStyle = glow(11, -20, radius, .88 * flame);
      g.fillRect(11 - radius, -20 - radius, 2 * radius, 2 * radius);
      const aftRadius = 4 + 2 * reply;
      g.fillStyle = glow(-20, -14, aftRadius, .68 * flame);
      g.fillRect(-20 - aftRadius, -14 - aftRadius, 2 * aftRadius, 2 * aftRadius);
      g.fillStyle = c([0xffebcc, 0xfff1d5, 0xfffaad, 0xffe9aa], Math.min(1, 1.2 * flame));
      g.fillRect(9.9, -21.5, 2.2, 3.8);
      g.fillRect(-20.9, -14.5, 1.75, 2.61);
    }
    g.restore();
  }

  return { draw };
})();



;// The harbour uses plate coordinates, at 1672 by 941. These silhouettes
// belong behind the moving hands. None of the foreground ships is in the sky.
const coveFleet=(()=>{
 const cos=Math.cos,sin=Math.sin;
 function course(t){
   // Integrate an easing speed rather than reflecting the animation at the pier.
   const s=Math.max(0,Math.min(1,t/24)),u=s*(2-s);
   return [1087+93*u,642-63*u,1-.225*u,(1-s)*.994]
 }

 // Snow, the spruce tops and their dark sides are in front of the anchorage.
 const cliff='M1255 370 L1269 351 L1287 345 L1293 345 L1297 343 L1314 342 L1318 335 L1322 329 L1325 328 L1326 323 L1330 318 L1334 323 L1337 319 L1341 318 L1344 311 L1347 314 L1353 316 L1355 310 L1359 307 L1363 302 L1371 301 L1393 288';
 const distance=new Path2D('M1010 204 H1393 V288 '+cliff.split(' L').slice(0,-1).reverse().map(v=>'L'+v.replace('M','')).join(' ')+' H1010Z');
 // Red marks the water hidden by the painted hulls, rigging and their old
 // reflections. A small mask keeps the original shoreline to the subpixel.
 function mask(){
   const c=document.createElement('canvas');c.width=512;c.height=172;
   const g=c.getContext('2d',{alpha:false});
   g.translate(-867,-220);
   g.fillStyle='#f00';
   const mat=new Path2D(
    'M1122 317 L1134 299 L1136 278 L1152 282 L1157 266 L1165 266 L1168 280 L1171 267 L1181 267 L1182 285 L1191 286 L1196 304 L1206 313 L1214 325 L1213 340 L1205 344 L1191 343 L1188 351 L1141 346 L1124 335Z '+
    'M1231 315 L1236 302 L1243 299 L1244 277 L1259 276 L1265 287 L1275 272 L1281 267 L1284 248 L1291 248 L1295 263 L1298 251 L1304 249 L1305 232 L1312 232 L1314 254 L1323 260 L1326 243 L1335 243 L1336 259 L1340 260 L1348 282 L1353 295 L1359 294 L1359 306 L1352 317 L1330 334 L1317 347 L1297 349 L1275 335 L1265 326 L1239 326Z'
   );
   g.save();g.clip(distance);
   g.filter='blur(3px)';g.fill(mat);g.lineWidth=7;g.strokeStyle='#f00';g.stroke(mat);
   g.filter='none';g.fill(mat);
   // No rectangular scars in the sunset: the ripples of the same tide
   // cover the gap between the ships and run through the whole sun path.
   const run=new Path2D('M1098 272 Q1160 258 1226 257 L1322 259 L1347 294 L1326 330 Q1211 360 1128 337 L1087 304Z');
   g.filter='blur(8px)';g.fill(run);g.strokeStyle='#f00';g.lineWidth=7;g.stroke(run);
   g.filter='none';g.fill(run);g.restore();
   // Green is open water behind the chimney plume. Follow the offshore
   // rocks above and the tips of the spruce trees below. Include all of
   // the old lamp trails, not just the hull hidden by the minute hand.
   const west=new Path2D(
     'M914 281 Q924 275 942 276 L962 276 Q996 276 1017 271 L1037 269 L1044 268 L1079 268 L1088 269 L1096 272 L1125 274 Q1133 292 1131 318 L1130 343 L1121 353 L1104 357 L1080 359 L1062 365 L1048 369 L1026 366 L1011 355 L1005 354 L999 341 L991 341 L986 336 L980 330 L973 337 L960 324 L947 318 L937 313 L929 297 L919 292Z');
   g.save();g.globalCompositeOperation='lighter';g.fillStyle='#0f0';
   g.filter='blur(3.35px)';g.fill(west);
   // Reuse the very same silhouette as the hand cutouts, including the
   // cardinal tips. Blue is a foreground holdout, never a water sample.
   g.filter='none';g.fillStyle='#00f';g.fill(coveWorks.rose);
   g.restore();
   return c;
 }

 // Four palettes of pigments, all sampled at the *same* profile mix.
 // Local values: timber, wetted timber, reflected sky, brass, rigging,
 // canvas, lacquer, lit panes. No brightness crossfade between silhouettes.
 const tints={
   pitch:[0x252044,0x102b4b,0x121534,0x090f29],
   iron:[0x483751,0x284563,0x292039,0x111d3a],
   deck:[0x834854,0x644d43,0x653241,0x39263a],
   timber:[0x50314b,0x533647,0x382140,0x151a37],
   wet:[0x20234a,0x102d49,0x111c3b,0x091735],
   water:[0x352a67,0x145682,0x142359,0x091638],
   air:[0x776b98,0x518ec0,0x465397,0x183365],
   thread:[0x6a4c67,0x586579,0x59416a,0x233359],
   copper:[0xd5785b,0xb47c48,0xb06247,0x7d4741],
   brass:[0xffbf89,0xa68860,0xf59042,0xba6b44],
   edge:[0xffedc3,0xffe7be,0xffcf84,0x8dbfe2],
   weld:[0xffebcc,0xfffae7,0xffdca1,0x82badb],
   hemp:[0xdf9c75,0xb3a38c,0x9e5e55,0x4a6080],
   furl:[0xb27b7b,0xa18b77,0x885058,0x455483],
   flax:[0xffd295,0xd6d2bd,0xe99761,0x91aed1],
   ensign:[0xb83946,0xca3433,0xb32237,0x702640],
   glass:[0xffde9d,0x7d9bac,0xffdc81,0xffd684],
   core:[0xfff6b6,0xffedb5,0xfffbab,0xffefb5],
   glint:[0xffbb81,0xffedce,0xffa041,0xff9842],
   foam:[0xffbd9d,0xa7ebf6,0xff9f74,0x678fd3]
 };
 const swatches=Object.entries(tints).map(([id,a])=>[id,a.map(k=>[k>>16,(k>>8)&255,k&255])]);
 let remembered=null,colors;
 function pigments(s){
   if(remembered&&s.every((v,i)=>v===remembered[i]))return colors;
   colors={};remembered=s.slice();
   for(const [id,p] of swatches){
     const mix=k=>Math.round(s[0]*p[0][k]+s[1]*p[1][k]+s[2]*p[2][k]+s[3]*p[3][k]);
     colors[id]='rgb('+mix(0)+','+mix(1)+','+mix(2)+')';
   }
   return colors
 }
 // Oversample the ink, particularly the fine stays. Subpixel motion
 // must not make a yard disappear and reappear on alternate frames.
 const size=4,layer=document.createElement('canvas'),g=layer.getContext('2d');
 layer.width=264*size;layer.height=163*size;
 const down=document.createElement('canvas'),half=down.getContext('2d');
 down.width=layer.width/2;down.height=layer.height/2;
 const launch=document.createElement('canvas'),brush=launch.getContext('2d');
 launch.width=96*size;launch.height=112*size;
 // Exact 2:1 passes integrate sixteen samples per output pixel. A single
 // noninteger reduction can omit diagonal rigging on accelerated canvas.
 function reduce(target,source,x,y){
   const w=source.width/2,h=source.height/2;
   half.imageSmoothingEnabled=true;half.imageSmoothingQuality='low';
   half.clearRect(0,0,w,h);half.drawImage(source,0,0,w,h);
   target.drawImage(down,0,0,w,h,x,y,w/2,h/2)
 }
 const paths=new Map();
 function shape(svg){
   if(typeof svg!=='string')return svg;
   let d=paths.get(svg);if(!d){d=new Path2D(svg);paths.set(svg,d)}return d;
 }
 function wash(svg,v,a=1){
   g.globalAlpha=a;g.fillStyle=v;g.fill(shape(svg));g.globalAlpha=1;
 }
 function line(svg,v,w,a=1){
   g.globalAlpha=a;g.lineWidth=w;g.strokeStyle=v;g.stroke(shape(svg));g.globalAlpha=1;
 }
 function streak(x,y,u,v,col,w,a=1){
   g.globalAlpha=a;g.strokeStyle=col;g.lineWidth=w;
   g.beginPath();g.moveTo(x,y);g.lineTo(u,v);g.stroke();g.globalAlpha=1
 }
 function gleam(x,y,r,brightness){
   let a=g.createRadialGradient(x,y,0,x,y,r);g.globalAlpha=Math.min(brightness,1);
   a.addColorStop(0,'#fff1aa');a.addColorStop(.18,'#ffb541b4');a.addColorStop(.44,'#ff762c52');a.addColorStop(1,'#ff702400');
   g.fillStyle=a;g.fillRect(x-r,y-r,2*r,2*r);g.globalAlpha=1;
 }
 function ramp(y,x,stops){
   let a=g.createLinearGradient(0,y,0,x);stops.forEach((v,k)=>a.addColorStop(k/(stops.length-1),v));return a
 }


 // Lash the furled canvas to the yards. Small variations in pitch, sag
 // and overlap keep the silhouettes distinct against the same backlight.
 function yard(y,half,lean,slack,P,coarse,tie){
   g.save();g.translate(0,y);g.rotate(lean);
   const v=half-.8;
   line('M'+(-v)+' 0 L0 '+(-tie)+' L'+v+' 0',P.iron,.38,.84);
   line('M'+(-v)+' 0 Q0 '+slack+' '+v+' 0',P.pitch,1.52);
   line('M'+(-half)+' -.42 Q0 '+(slack-.42)+' '+half+' -.42',P.hemp,.55,.92);
   for(let j=0;j<4;j++){
     let x=(j-2)*v*.5,next=x+.5*v,mid=(next+x)*.5;
     const sag=u=>.5*slack*(1-u*u/(v*v))+.12;
     let top=sag(x),end=sag(next),low=sag(mid)+(j===0||j===3?.92:1.55);
     wash('M'+x+' '+top+' Q'+mid+' '+(low+.5)+' '+next+' '+end+' L'+next+' '+(end-.45)+' L'+x+' '+(top-.45)+'Z',j===3?P.furl:P.flax,.87);
     streak(x,top-.7,x+.2,top+.73,P.pitch,.48,.94);
     if(!coarse)streak(x+.68,top+.1,mid,low-.59,P.furl,.45,.68)
   }
   streak(-half,-.26,-v+.42,-.19,P.edge,.62);
   g.restore();
 }
 function spar(x,h,deck,w,rake,P,short=false){
   g.save();g.translate(x,deck);
   const z=h+deck;
   g.transform(1,0,-rake/z,1,0,0);
   // Forestays feed into the fighting top or the chain plates, never the air.
   const cross=-z*.58,crown=-z*.844;
   const beam=w*.72;
   for(let i of [-1,1]){
     const foot=i*beam;
     streak(0,cross,foot,1,P.pitch,.72,.92);
     streak(0,cross,i*2.3,1,P.pitch,.47,.86);
     streak(0,crown,foot*.86,cross,P.iron,.45);
     if(!short){
       streak(0,cross,foot*.71,.1,P.pitch,.36,.91);
       for(let j=3;j<10;j++){
         const f=j/10;
         streak(2.22*i*f,cross*(1-f),foot*f,cross*(1-f),P.iron,.33,.79)
       }
     }
   }
   const mast='M-1.09 2 L-.73 '+cross+' L-.39 '+(-z)+' L.41 '+(-z)+' L.78 '+cross+' L1.16 2Z';
   wash(mast,P.pitch);line(mast,P.iron,.27);
   streak(-.78,1,-.28,-z+2,P.copper,.54);
   streak(-.34,-z+1,-.4,crown,P.edge,.35);
   yard(cross,w,-.088+x*.0017,1.21,P,short,z*.264);
   if(!short)yard(crown,.66*w,-.042+x*.002,.87,P,true,z*.156-.62);
   const band=short?2.16:2.73;
   streak(-band,cross+2.6,band,cross+2.45,P.pitch,1.76);
   streak(-band,cross+2.1,band*.82,cross+2,P.brass,.62);
   for(let i=0;i<2;i++)streak(-1,cross+4+i*.92,1,cross+4+i*.92,P.hemp,.46);
   g.restore()
 }
 function pennant(x,y,t,k,P){
   const wind=t*4.32+.54*cos(1.81*t)+k*.41;
   const end=1.48*sin(wind-2.1)+.52*cos(1.21*wind),ridge=.67*sin(wind),belly=1.14*sin(wind-1.36);
   g.save();g.translate(x,y);
   streak(-.24,-1.7,-.24,2.4,P.pitch,.56);
   streak(-.3,-1.7,-.3,-1.3,P.core,.86);
   const top='M0 0 Q3 '+(-1.06+ridge)+' 6 '+belly+' T14 '+end;
   wash(new Path2D(top+' Q8 '+(3+belly)+' 5 '+(2.76+belly)+' Q2 '+(2.1+ridge)+' 0 3Z'),P.ensign);
   line(new Path2D(top),P.brass,.48);
   streak(1,1,1.3,2,P.edge,.6);
   g.restore()
 }
 function standing(P,t,k){
   const tender=k===2, tall=k===1;
   const H=tall?81:tender?66:72,fore=tall?67:tender?54:58,aft=tall?63:54;
   // The geometry for the flags, tied canvas and both sets of stays is
   // derived from the same pin positions. A single bowsprit faces left.
   line('M-51 -23 Q-21 '+(-fore+8)+' -19.3 '+(-fore+1)+' Q-7 '+(-H+7)+' 2 '+(-H+2),P.iron,.54);
   line('M-48 -21 Q-31 -28 -19.3 '+(-fore+9)+' M-39 -14 Q-27 -25 -19 -38',P.pitch,.47);
   line('M-33 -12 Q-12 -26 2 '+(-H+4)+' M-19 -13 L2 '+(-H+14)+' Q11 -24 31 -18',P.iron,.44);
   if(tall){
     line('M2 '+(-H+3)+' Q10 '+(-aft+4)+' 20.7 '+(-aft+1)+' Q24 -33 34 -18 M-4 -9 L20.7 '+(-aft+2)+' M14 -10 L20.7 '+(-aft+7)+' L31 -16',P.pitch,.5);
     spar(19.7,aft,-14,8.12,1,P,true);
   }else{
     line('M2 '+(-H+2)+' Q14 -31 34 -19 M2 '+(-H+9)+' Q11 -24 22 -17',P.pitch,tender?.92:.57);
     if(!tender){
       line('M2 -48 L17 -36 L27 -18 M1 -18 L24 -21',P.pitch,.77);
       line('M3 -47.7 L17 -36 M5 -18 L23 -20.6',P.flax,.46);
     }
   }
   spar(-20,fore,-12,9.3,.7,P,tender);
   spar(.25,H,-10.7,11.8,1.75,P);
   pennant(2,-H+.4,t,k,P);
 }


 function hull(P,t,k,energy,reply){
   const f=.94+.059*sin(k*7.9+6.53*t)+.047*cos(10.03*t);
   const v=energy*f,beam=Math.min(1.34,v+reply);
   // Keel, weathered strakes, round dark gunports, and a square gallery aft.
   line('M-34 -11 L-52 -23 M-47 -20 Q-45 -13 -35 -10',P.pitch,1.18);
   line('M-35 -13 L-51.8 -23.7',P.edge,.62);
   line('M-50 -21 L-48 -22 M-48.5 -20 L-46.5 -21',P.iron,.72);
   line('M-37 -13 L-37 -16 L-16 -12.9 L-14 -10.6 L14 -10.7 L19 -15 L34 -17',P.iron,.93);
   line('M-36.8 -16.3 L-17 -13.1 M-14 -10.9 L13 -11.2',P.edge,.5);
   for(let i=0;i<7;i++)streak(-35+i*2.88,-15.4+i*.44,-35+i*2.88,-12+i*.38,P.iron,.59);
   wash('M-12 -10 L-10 -14 L-5 -14 L-4 -9 M4 -10 L5 -15 L13 -15 L16 -10Z',P.timber);
   line('M4 -15 H14 M-11 -14 L-5 -14',P.brass,.8);
   for(let i=0;i<3;i++)streak(6.6+i*2.61,-13.7,6.6+i*2.61,-11.43,P.glass,1.2);
   const side='M-42 -16 L-35 -15 L-20 -13 L-15 -10 Q4 -8 13 -10 L19 -14 L35 -17 L35 -6 Q33 -3 25 -2 Q11 1 -21 .5 Q-32 1 -37 -6Z';
   wash(side,ramp(-16,1,[P.deck,P.timber,P.iron,P.wet,P.pitch]));
   line(side,P.pitch,.83);
   wash('M-41 -15 L-26 -11 L-22 0 Q-34 0 -41 -15Z',P.iron,.57);
   line('M-39 -12 Q-8 1.5 34 -9 M-37 -8.8 Q-9 3.9 34 -6.5',P.copper,.67);
   line('M-39 -13.2 Q-6 -.55 34 -10.2',P.edge,.55,.88);
   line('M-42 -16 Q-32 -14 -21 -13 L-16 -10 Q1 -7 14 -10 L19 -14',P.brass,1.15);
   line('M-41 -16.7 Q-31 -14.44 -21 -13.25 M-15 -10.55 Q3 -8 14 -10.6',P.edge,.46);
   for(let i=0;i<10;i++){
     const x=-29+5.33*i,y=-8.93+3.46*sin(.294*i);
     streak(x-.08,y-.23,x-.02,y+.46,P.pitch,1.64);
     streak(x-.36,y+.35,x+.39,y+.36,i%4===0?P.glass:P.brass,.51,.91)
   }
   wash('M15 -12 L19 -17 L33 -20 L35 -18 L35 -10 L17 -8Z',P.deck);
   line('M15 -12 L19 -17 L33 -20 L35 -18 L35 -10 L17 -8Z',P.iron,.84);
   line('M16 -16 L33 -20 L36 -18 M16 -10 Q27 -10 35 -13 M33 -19 L33 -12',P.brass,1.16);
   line('M17 -17.2 L33 -20.6 M29 -12.4 L35 -13.45',P.edge,.67);
   for(let i=0;i<4;i++){
     const x=20.53+3.29*i,y=-14.16-.62*i;
     streak(x,y-.49,x+.14,y+2.35,P.pitch,2.52);
     streak(x,y-.35,x+.14,y+1.95,P.glass,1.72);
     streak(x,y-.45,x+.1,y+.03,P.core,.92,.72);
   }
   line('M-35 -13 L-35 -17 M31 -19 L31 -24',P.pitch,1.1);
   gleam(9,-12,7,.47*v);gleam(26,-15,11,.65*v);
   for(const [x,y,a] of [[-35,-17,.61*v],[31,-23.9,beam]]){
     streak(x,y-.68,x,y+.83,P.iron,2.48);
     gleam(x,y,5.7+reply*6.3,a);
     streak(x,y-.64,x,y+.69,P.core,1.38);
     streak(x-1.1,y-1.8,x+1.1,y-1.8,P.copper,.71);
   }
   line('M-29 .2 Q-11 1.13 19 -.97',P.water,.97);
 }
 // Facets are broken by surface normals. Reflected light is tethered to
 // each window line, not a second unmoving set of windows in the plate.
 function water(t,P,k,fire,reply){
   const a=t*1.79+.7*k;
   for(let i=0;i<18;i++){
     const u=i/18,c=.53+.45*cos(a+i*1.45),y=.36+i*1.13+.39*sin(a+i*.66);
     const roll=sin(1.11*i+a)*2.1+cos(1.51*i-1.34*a)*1.62;
     const w=30-16*u+3.2*cos(a*1.22+.61*i);
     streak(roll-w,y,roll+w,y-.94,P.water,1.38,(.58+.29*c)*(1-u)*(1-u));
     for(const [b,r] of [[8,.76],[26,.86],[30,.38],[-35,.27]]){
       const x=b+roll*(.41+1.47*u)+sin(a*.88+i*.78+b);
       const power=(1-u)*r*(.15+.81*c)*(fire+(b===30?reply*.95:0));
       if(power>.01)streak(x-1.18-1.39*c,y,x+1+1.57*c,y-.06,c>.76?P.glass:P.glint,.8+.52*c,Math.min(1,power))
     }
   }
   const shift=sin(3*t+k);
   streak(-31-2*shift,1.1,-15-shift,1,P.foam,.58,.41);
   streak(18+shift,-.57,26+shift,-1.3,P.foam,.76,.53)
 }

 // A pre-exposed fallback plate contains no wake. Draw the contact shadow,
 // two short rolls and the lantern glints at the actual position of the keel.
 function contact(o,m,t,light,signal) {
   const [x,y,z,speed]=m;
   o.save();o.translate(x,y);o.scale(z,z);o.lineCap='round';
   const strength=.48*light[0]+.13*light[1]+.94*light[2]+.82*light[3];
   const pulse=Math.exp(-(((signal-.26)/.2)**2))+.83*Math.exp(-(((signal-.68)/.16)**2));
   const noon=light[1]*(1-Math.min(1,pulse));
   const sky='rgb('+Math.round(255-58*noon)+','+Math.round(206+30*noon)+','+Math.round(121+134*noon)+')';
   const water=(x,y,w,slope,a,p,r)=>{
     o.strokeStyle=p;o.lineWidth=r;o.globalAlpha=Math.min(1,a);
     o.beginPath();o.moveTo(x,y);o.lineTo(x+w,y+slope);o.stroke()
   };
   for(let j=0;j<7;j++){
     water(-21+.7*j,2.1-.7*j,44-j*2,-10,.13,'#0d1d39',2);
   }
   for(let i=0;i<18;i++){
     const a=i/18,c=.5+.46*sin(i*1.7+2.7*t),nx=cos(i*1.41+1.6*t);
     const u=15+3*i;
     for(let side of [-1,1]){
       let d=(2.5+u*.124+.96*nx)*side;
       water(-.85*u+.53*d,.53*u+.85*d,1.3+4*c,-1.7-.58*c,(.12+.55*c)*speed*(1-a),'#cdf3fa',.81+1.34*c);
     }
     water(11-2*c+nx*(2+a*3),-2+2*i,1.4+3.1*c,.06,(1-a)*(.19+.71*c)*(strength+.37*pulse),sky,.37+1.13*c);
   }
   o.restore();
 }
 function draw(target,t,signal,light,lite=false){
   const P=pigments(light),fire=.49*light[0]+.011*light[1]+.89*light[2]+.99*light[3];
   const pulse=(a,d)=>Math.exp(-(((signal-a)/d)**2));
   g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,layer.width,layer.height);
   g.setTransform(size,0,0,size,-1102*size,-217*size);g.save();g.clip(distance);
   g.lineJoin=g.lineCap='round';
   for(const [x,y,z,k,opacity] of [[1238.5,294.5,.389,2,.69],[1308,325,1.057,1,.965],[1166,339.7,.957,0,.98]]){
     let a=t*1.61+k*2.43,b=t*2.23-k*1.74,heave=.23*sin(a)+.11*sin(b);
     const reply=k===2?0:pulse(1.02+.46*k,.2)+.7*pulse(1.41+.46*k,.13);
     g.save();g.translate(x,y);g.scale(z,k===0?z*.94:z);
     water(t,P,k,fire,reply);
     const lineY=-9.2+heave,lead=k===1?-41:-46;
     const chain=new Path2D('M-33 '+lineY+' Q-35 3 '+lead+' 5');
     line(chain,P.pitch,.78,.76);streak(lead-1,5,lead+1,5.18,P.foam,.49,.59);
     g.translate(.09*sin(a),heave);g.rotate(.0026*sin(.81*a)+.00158*cos(b));
     standing(P,t,k);hull(P,t,k,fire,reply);
     // A thin veil of distant air places the tender on a farther plane.
     if(k===2){
       wash('M-41 -15 Q-4 -6 33 -18 L34 -7 Q24 1 -23 0 Q-34 1 -41 -15Z',P.air,1-opacity);
     }
     g.restore()
   }
   g.restore();
   target.save();target.imageSmoothingEnabled=true;target.imageSmoothingQuality='low';
   reduce(target,layer,1102,217);
   const moving=course(t),ox=Math.floor(moving[0])-42,oy=Math.floor(moving[1])-89;
   if(lite)contact(target,moving,t,light,signal);
   brush.setTransform(1,0,0,1,0,0);brush.clearRect(0,0,launch.width,launch.height);
   brush.setTransform(size,0,0,size,-ox*size,-oy*size);
   coveCutter.draw(brush,t,signal,moving,light);
   reduce(target,launch,ox,oy);target.restore();
 }
 return {mask,course,draw}
})();

;const coveEngine=(()=>{
 const W=1672,H=941,c=document.createElement('canvas'),out=document.createElement('canvas');
 c.width=out.width=W;c.height=out.height=H;
 const ctx=out.getContext('2d',{alpha:false});
 let gl,shader=null,ready=false,failure='',prepared=false,time,events,reply,base,lost=false;
 function partMap(){
   const map=document.createElement('canvas');map.width=W;map.height=H;
   const g=map.getContext('2d',{alpha:false});
   // Keep the twelve hour marks and enamel on the inside of the glass.
   // Red is a foreground holdout, green is the actual skyline, blue is the sea.
   g.globalCompositeOperation='lighter';
   g.fillStyle='#ff0000';
   g.fill(new Path2D('M1210 660 Q1211 631 1231 624 C1232 591 1250 569 1287 558 C1295 529 1318 506 1344 506 C1364 506 1369 525 1354 539 C1388 535 1392 565 1372 568 Q1383 578 1374 585 Q1402 621 1390 655 C1445 664 1427 771 1548 765 L1570 834 L1290 840 L1264 691 L1247 688 L1238 682 L1235 667 L1229 667 L1224 677 Q1212 678 1210 660Z'));
   g.fill(new Path2D('M913 87 L927 77 958 158 Q960 164 942 169Z M1083 48 L1109 47 1105 124 1082 124Z M1264 83 L1287 95 1252 166 Q1244 175 1232 159Z M1362 276 L1351 255 1421 211 1438 232Z M758 217 L773 208 835 257 824 279Z M696 392 L781 396 783 421 697 423Z M1404 396 L1495 391 1495 425 1405 421Z M1358 539 L1424 577 1411 599 1348 557Z M779 578 L840 541 850 558 783 599Z M883 719 L913 664 933 674 906 728Z M1079 696 L1113 696 1112 782 1073 783Z'));
   // The gear train is in front of this window. Its highlights and axles
   // cannot acquire (and then lose) a second exposure when its teeth pass by.
   g.fill(new Path2D('M1410 0 L1672 0 L1672 364 L1517 302 L1476 242 L1442 106Z'));
   g.filter='blur(.85px)';g.fillStyle='#00ff00';
   g.fill(new Path2D('M710 0 H1492 V220 L1420 236 L1385 236 1374 233 1364 238 1350 233 1339 238 1331 235 1315 241 1294 242 1280 246 1267 244 1250 248 1229 244 1219 246 1193 245 1182 240 1167 243 1156 239 1143 242 1126 238 1116 240 1092 236 1074 240 1061 232 1043 237 1029 233 1014 235 996 223 974 231 958 223 936 229 914 215 897 204 883 210 870 203 852 190 839 196 825 209 804 224 769 249 710 248Z'));
   g.filter='blur(17px)';g.fillStyle='#0000ff';
   g.fill(new Path2D('M950 275 L1045 269 1134 266 1205 259 1369 253 1369 287 1335 322 1300 338 1277 345 1259 363 1236 376 1222 399 1207 420 1190 429 1180 448 1151 460 1140 481 1124 472 1084 451 1060 419 1025 397 1006 366 985 333Z'));
   return map;
 }
 function prepare(img){
   if(!['coveBase','coveBackground','coveClear','coveNoon'].every(id=>document.getElementById(id)?.naturalWidth))return;
   // Reconstruct only the occluded regions. Keep the approved light and
   // character, the clock casting and the shoreline exactly registered.
   base=document.createElement('canvas');base.width=W;base.height=H;
   const bed=base.getContext('2d',{alpha:false}),under=document.getElementById('coveBackground');
   bed.drawImage(img,0,0);
   bed.save();
   bed.clip(new Path2D('M791 368 L895 357 L955 373 L1044 373 L1053 385 L1044 411 L1056 430 L976 453 L862 450 L796 434Z M1082 66 L1112 66 L1136 133 L1136 205 L1127 256 L1129 348 L1104 351 L1090 352 L1070 352 L1076 210 L1066 160Z M1063 542 L1152 544 L1177 625 L1142 669 L1140 692 L1109 703 L1051 677 L1007 673 L1016 632 L1065 608Z M511 461 L606 448 L622 592 L602 625 L589 625 L527 592Z'));
   bed.drawImage(under,0,0,W,H);bed.restore();
   // The top rivet and gold rim belong to the pivot. Restore the
   // original paint inside its silhouette before the light pass.
   bed.save();bed.clip(coveWorks.rose);
   bed.drawImage(img,1060,342,80,30,1060,342,80,30);bed.restore();
   const clear=document.getElementById('coveClear'),noon=document.getElementById('coveNoon');
   coveStator.init(img,clear,bed);coveWorks.init(img);coveParrot.init(img,clear);
   prepared=true;
   gl=c.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,premultipliedAlpha:false,depth:false,stencil:false});
   if(!gl){failure='2D';return}
   function compile(type,source){
    const sh=gl.createShader(type);gl.shaderSource(sh,source);gl.compileShader(sh);
    gl.attachShader(shader,sh);gl.deleteShader(sh)
   }
   shader=gl.createProgram();
   compile(gl.VERTEX_SHADER,'#version 300 es\nvoid main(){vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(2.*v-1.,0.,1.);}');
   compile(gl.FRAGMENT_SHADER,document.getElementById('clockGL').textContent.trim());
   const bindings=[];
   const tex=(name,unit,img)=>{
     const id=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,id);
     for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
     for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);
     gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);bindings.push([name,unit])
   };
   tex('drawing',0,base);tex('mats',1,clear);tex('noon',2,noon);
   gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
   tex('parts',3,partMap());tex('berth',4,coveFleet.mask());
   const program=shader;
   function finish(){
   gl.useProgram(shader);
   for(const [name,unit] of bindings)gl.uniform1i(gl.getUniformLocation(shader,name),unit);
   gl.sun=gl.getUniformLocation(shader,'solar');gl.keel=gl.getUniformLocation(shader,'keel');
   time=gl.getUniformLocation(shader,'clock');events=gl.getUniformLocation(shader,'pulses');reply=gl.getUniformLocation(shader,'ring');
   gl.viewport(0,0,W,H);gl.disable(gl.DITHER);ready=true;failure='';
   draw(img,0,Array(7).fill(100),1,8,0,[0,0,1,0],false,0);
   }
   if(typeof linkSceneProgram==='function')linkSceneProgram(gl,program,finish,failed,()=>!lost&&program===shader);
   else {gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));finish()}
 }
 function failed(e){ready=false;failure=String(e);console.error(e)}
 function warm(img){if(!prepared&&!lost)try{prepare(img)}catch(err){failed(err)}}
 c.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;ready=false});
 c.addEventListener('webglcontextrestored',()=>{lost=false;prepared=false});
 function draw(img,t,hits,dir,hour,minute,light=[0,0,1,0],plateOnly=false,gearStep=coveTrain.indexAt(hits[5])){
   warm(img);
   if(!prepared)return img;
   if(ready){
     gl.uniform4fv(gl.sun,light);gl.uniform1f(time,t);gl.uniform4f(events,hits[0],hits[1],hits[2],hits[3]);gl.uniform1f(reply,hits[6]);// The light plates are water and coast alone. Never bake in a boat's
     // shadow or wake at a fixed time in its crossing.
     gl.uniform4f(gl.keel,...(plateOnly?[0,0,0,0]:coveFleet.course(t)));
     gl.drawArrays(gl.TRIANGLES,0,3);
   }
   if(plateOnly&&ready)return c;
   if(ready)ctx.drawImage(c,0,0);
   else {
     // Weighted stills retain the same hands, retargets and character on the 2D path.
     let total=0;
     ctx.save();
     for(const [i,id] of ['coveAM','coveDay','covePM','coveNight'].entries()){
       if(light[i]<=0)continue;
       const image=document.getElementById(id);
       total+=light[i];ctx.globalAlpha=light[i]/total;
       ctx.drawImage(image?.naturalWidth?image:base,0,0)
     }
     ctx.restore()
   }
   coveFleet.draw(ctx,t,hits[2],light,!ready);
   // Static timber bed, solid train, fixed shafts. Never switch to a
   // flattened standby picture when the motion stops or a tooth seats.
   coveTrain.draw(ctx,gearStep,light);
   coveStator.front(ctx);
   coveWorks.draw(ctx,t,hour,minute,hits[0],light);
   coveParrot.draw(ctx,t,hits[4],dir,light);
   return out;
 }
 return {draw,warm,check:()=>({ready,failure,gl:gl?.getError()??0,lost,train:coveTrain.status()})}
})();

;
;// Source coordinates are those of the approved 1672 by 941 painting.
// The reveal behind each moving object is a bounded second exposure.
