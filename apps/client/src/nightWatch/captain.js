// Draw once per wheel frame, in the wheel's own time domain. Static artwork
// is rasterised once. Only the flight feathers and breast change contour.
// Atlas entries: source x/y, design x/y, width/height.
const sprites = {
  helm: [0, 0, -180, -180, 360, 360],
  head: [364, 0, 134, 112, 290, 242],
  hat: [0, 364, 44, 34, 446, 240],
  base: [450, 364, 128, 563, 274, 218],
  plume: [728, 364, 44, 39, 174, 168],
  tail: [0, 608, 40, 468, 210, 160],
  patch: [214, 608, 196, 145, 194, 132],
  foot: [412, 608, 58, 631, 160, 119],
  medal: [576, 608, 154, 355, 223, 95],
  beak: [803, 608, 250, 230, 110, 70],
  eye: [917, 608, 203, 214, 65, 66],
  jaw: [0, 772, 260, 262, 76, 58],
  brow: [80, 772, 190, 184, 80, 54],
  browR: [164, 772, 305, 169, 65, 50],
};
const angle=Math.PI/180, TAU=2*Math.PI;
const smooth=x=>x*x*(3-2*x);
const ramp=(t,a,b)=>smooth(Math.max(0,Math.min(1,(t-a)/(b-a))));
const beat=(t,a,b,c,d)=>ramp(t,a,b)-ramp(t,c,d);
const pulse=(t,c,d)=>Math.exp(-((t-c)**2)/(d*d));

function keys(t,...p){
 for(let i=2;i<p.length;i+=2)if(t<=p[i])return p[i-1]+(p[i+1]-p[i-1])*ramp(t,p[i-2],p[i]);
 return p.at(-1)
}
// Keys follow the contour: leading edge, five stepped primaries, flank.
// Shoulder and flank belong to the same outline as the breast and neck.
const sketches = {
 outline:[
 'M177 391 C124 389 91 402 68 435 C48 465 50 499 64 493 C59 516 77 529 90 512 C93 530 111 535 119 514 C125 522 138 514 139 496 C144 497 148 490 149 480',
 'M177 391 C137 386 87 354 32 362 C-16 368 -16 386 7 397 C-29 413 -10 435 18 431 C-3 450 16 469 48 458 C37 483 69 491 91 473 C91 490 122 495 149 480',
 'M177 391 C119 383 103 300 43 281 C0 267 -16 289 15 311 C-28 293 -47 325 -6 349 C-52 357 -35 394 9 395 C-14 430 25 449 57 431 C46 471 98 486 149 480'
 ],
 cover:[
 'M192 396 C133 384 95 401 68 438 C52 461 54 487 63 480 C68 502 87 508 86 484 C95 506 117 508 104 479 C117 492 133 489 127 464 C143 478 163 461 151 441 Q169 454 184 422',
 'M192 396 C134 385 70 347 30 366 C8 376 16 390 39 395 C8 404 16 427 49 420 C19 439 48 450 78 436 C59 458 83 470 106 451 C103 473 135 477 149 450 Q167 456 184 422',
 'M192 396 C129 383 103 291 39 296 C20 296 29 310 61 335 C4 296 -4 337 49 359 C-5 346 12 396 71 379 C21 419 70 436 100 410 C63 467 101 463 110 430 Q132 493 184 422'
 ],
 quills:[
 'M64 493 Q66 485 67 480 M90 512 Q90 504 86 487 M119 514 Q118 498 107 484 M139 496 Q138 483 130 471',
 'M7 397 Q24 397 33 396 M18 431 Q35 426 47 421 M48 458 Q60 449 72 441 M91 473 Q99 465 102 456',
 'M15 311 Q39 321 57 332 M-6 349 Q12 355 43 358 M9 395 Q37 392 64 382 M57 431 Q81 423 94 414'
 ],
 wingShine:[
 'M65 502 Q68 516 78 513 M98 514 Q106 524 113 511 M127 507 Q133 504 132 493',
 'M-2 407 Q-14 419 3 424 M14 444 Q14 457 34 455 M57 473 Q63 483 80 473',
 'M-2 313 Q-21 310 -17 327 M-13 361 Q-32 367 -13 381 M12 419 Q13 437 40 430'
 ],
 rimLight:[
 'M66 459 Q85 412 132 403 M142 401 L147 401',
 'M33 376 Q55 363 108 383 M116 385 L123 387',
 'M41 302 Q69 303 104 344 M111 352 L115 357'
 ],
 scallop:[
 'M69 455 Q63 488 82 494 Q79 490 80 474 Q109 511 99 476 Q118 489 120 478 Q114 482 95 465 Q101 493 81 460 Q79 469 74 478Z',
 'M27 410 Q26 423 62 410 Q52 422 53 423 Q33 446 84 429 Q58 450 83 456 Q77 450 94 421 Q45 442 74 400 Q47 416 39 414Z',
 'M35 360 Q38 378 88 365 Q85 369 71 386 Q44 422 109 396 Q96 424 114 435 Q108 425 126 391 Q63 405 100 359 Q69 372 50 364Z'
 ],
 tuft:[
 'M101 431 Q113 422 130 420 Q114 430 108 440 Q115 427 98 447 Q99 439 101 431 M142 418 Q157 412 165 415 Q148 418 140 425Z',
 'M78 389 Q94 386 108 394 Q91 392 88 405 Q87 394 65 397 Q71 392 78 389 M124 399 Q143 397 150 406 Q139 401 122 406Z',
 'M81 342 Q106 349 111 366 Q99 355 93 358 Q94 353 81 351 Q88 351 81 342 M133 374 Q139 386 154 394 Q139 393 133 374Z'
 ],
 under:[
 'M149 480 Q153 457 191 419 Q165 474 144 524 Q139 519 141 505Z',
 'M149 480 Q167 459 189 424 Q174 463 146 515 Q140 509 144 496Z',
 'M149 480 Q163 462 178 426 Q166 468 145 501 Q143 493 143 487Z'
 ]
};
const curves=Object.fromEntries(Object.entries(sketches).map(([id,list])=>[id,list.map(s=>s.match(/-?[\d.]+/g).map(Number))]));
function pose(id,lift,drag,reach){
 const [p,m,u]=curves[id];
 const r=p.map((v,j)=>{
  // The distal primaries trail their leading edge during a reversal.
  const k=j-j%2, flex=Math.min(1,Math.max(0,(168-m[k])/150));
  const l=Math.max(0,Math.min(1,lift+drag*flex));
  const flat=j%2===0 ? p[j]-(reach*.15)*flex : p[j]+reach*Math.max(0,Math.min(1,(p[j]-392)/90))*Math.max(0,Math.min(1,(150-p[k])/36));
  const from=l<.5?flat:m[j],to=l<.5?m[j]:u[j];
  const d0=m[j]-flat,d1=u[j]-m[j],mid=d0*d1>0?2*d0*d1/(d0+d1):0;
  const r=l<.5?l*2:l*2-1;
  return from+(to-from)*smooth(r)+(l<.5?d0:mid)*r*(1-r)*(1-r)-(l<.5?mid:d1)*r*r*(1-r)
 });
 return r;
}
// Parse the artists' commands once. Replaying the coordinates avoids formatting
// and parsing hundreds of floating point numbers for every idle frame.
const commands=Object.fromEntries(Object.entries(sketches).map(([id,list])=>[id,list[0].match(/[MCQLZ]/g)]));
function featherPath(id,pts) {
 const p=new Path2D();
 let i=0;
 for(const op of commands[id]){
   if(op==='M')p.moveTo(pts[i++],pts[i++]);
   if(op==='L')p.lineTo(pts[i++],pts[i++]);
   if(op==='Q')p.quadraticCurveTo(pts[i++],pts[i++],pts[i++],pts[i++]);
   if(op==='C')p.bezierCurveTo(pts[i++],pts[i++],pts[i++],pts[i++],pts[i++],pts[i++]);
   if(op==='Z')p.closePath();
 }
 if(id==='cover')p.quadraticCurveTo(193,412,192,396);
 if(id==='outline')p.quadraticCurveTo(180,446,177,391);
 return p;
}
function wingEdge(path,pts,reverse){
 const x=i=>reverse?530-pts[pts.length-2-i]:pts[i];
 const y=i=>reverse?pts[pts.length-1-i]:pts[i+1];
 for(let i=2;i<pts.length;i+=6)path.bezierCurveTo(x(i),y(i),x(i+2),y(i+2),x(i+4),y(i+4));
}

export function drawCaptain(g, atlas, t, mode, idle) {
 const stamp=id=>{
   const [x,y,a,b,w,h]=sprites[id];
   g.drawImage(atlas,x,y,w,h,a,b,w,h);
 };
 const rotate=(a,x,y)=>{g.translate(x,y);g.rotate(a*angle);g.translate(-x,-y)};
 const pivot=(id,a,x,y)=>{g.save();rotate(a,x,y);stamp(id);g.restore()};
 const gradient=(x,y,u,v,...colors)=>{
   const fill=g.createLinearGradient(x,y,u,v);
   colors.forEach((c,i)=>fill.addColorStop(i/(colors.length-1),c));
   return fill;
 };
 const ink='#060e2c';
 g.lineCap=g.lineJoin='round';
 const trace=(p,c,w)=>{g.strokeStyle=c;g.lineWidth=w;g.stroke(p)};
 // The caller can know the result before the wheel stops. Never let a
 // different pose or a blink give away that result.
 if(t<8.5) mode='pending';
 const q=t-8.5,win=mode==='win'||mode==='jackpot',jp=mode==='jackpot',elapsed=(jp||mode==='pending')? q-2.48:q;
 const b=idle?Math.sin(idle*TAU/3.375):Math.sin(t*TAU/3.375)*beat(t,0,.32,12.35,13.50);
 const prep=beat(t,1.77,2.38,2.39,2.74),drive=pulse(t,2.75,.175);
 const lean=beat(t,5.67,8.05,8.51,8.87),sad=win?0:beat(q,.12,.68,3.54,4.52);
 const awe=jp?beat(q,.02,.4,2.32,2.76):0;
 const cheer=win?beat(elapsed,.13,.43,2.06,2.55):0;
 const release=win?beat(elapsed,.05,.52,2.05,2.64):0;
 const jump=(start,span)=>{const u=(elapsed-start)/span;return win&&u>0&&u<1?4*u*(1-u):0};
 const first=jump(.27,.75),second=jump(1.19,.54);
 const hop=(first*73+second*38)*(jp?1.32:1),land=win?(pulse(elapsed,.207,.08)+pulse(elapsed,1.07,.08)*.71+pulse(elapsed,1.78,.09)*.37):0;
 const sway=9*lean-5*prep+drive*6+cheer*(8*second-10*first),scale=1+.006*b-.028*land-.014*prep-.028*sad+.013*drive+.018*awe;

 const glance=beat(t,.31,.89,1.43,1.94);
 const dx=9*lean+8*glance-5*prep+6*drive-4*awe,dy=7*sad+5*prep-4*awe-3*first;
 const tilt=keys(t,0,0,.74,-5,1.28,-4,1.94,1,2.36,8,2.77,-9,3.13,-2,3.57,-4,4.83,0,6.1,-3,8.14,-8,8.5,-7,8.84,3,9.52,0)+b*.7+sad*7-7*first+6*second-3*awe;
 const a=tilt*angle;
 const point=(x,y)=>[267+(x-267)*Math.cos(a)-(y-322)*Math.sin(a)+dx,322+(x-267)*Math.sin(a)+(y-322)*Math.cos(a)+dy];
 const L=point(224,343),R=point(310,343);
 const base=keys(t,0,0,.65,2.5,1.65,-2,1.88,0,2.39,-17,2.72,17,3.06,5,3.41,10,4.51,6,5.32,-5,6.42,1,7.81,-7,8.55,-7,8.8,0)+3*sad;
 const stroke=(v,i)=>{

  const tip=win?keys(v-.026*i,0,0,.16,.03,.35,.55,.57,1,.72,.94,.98,.46,1.11,.38,1.4,.88,1.57,.79,1.82,.46,2.03,.62,2.16,.5,2.59,0):0;
  const lift=tip+.15*(i?beat(t,1.77,2.18,2.20,2.48):drive)+.027*(1+Math.sin(3*t+.4*i))*(1-sad)*(1-release)+.08*awe;
  return Math.min(1,lift);
 };
 const wings=[];
 const outlines=[0,1].map(i=>{
  const lift=stroke(elapsed,i);
  const reach=4+2*b+12*sad+(i?1:-1)*base*.68+(i?15*beat(t,2.24,2.44,2.63,2.78):6*prep);

  const lag=(stroke(elapsed-.052,i)-lift)*.68;
  wings.push({lift,lag,reach});
  return pose('outline',lift,lag,reach);
 });
 const chest=new Path2D();
 chest.moveTo(...L);
 chest.bezierCurveTo(L[0],L[1]+24,192,391,177,391);
 wingEdge(chest,outlines[0],false);
 chest.bezierCurveTo(111,533,108,622,172,654);
 chest.quadraticCurveTo(192,666,226,660);
 chest.quadraticCurveTo(264,665,306,658);
 chest.quadraticCurveTo(381,672,412,589);
 chest.bezierCurveTo(423,553,402,504,381,480);
 wingEdge(chest,outlines[1],true);
 chest.bezierCurveTo(338,391,R[0],R[1]+24,...R);
 g.save();
 g.translate(sway,-hop);
 pivot('foot',17*first-7*second,170,650);
 g.save();g.translate(530,0);g.scale(-1,1);
 pivot('foot',20*second-3*first,170,650);
 g.restore();
 g.translate(0,656);g.scale(1,scale);g.translate(0,-656);
 pivot('tail',1.7*b+3*cheer,130,570);
 g.fillStyle=gradient(200,410,315,654,'#fffdf7','#f5f4fb','#bdcdea');
 g.fill(chest);
 g.save();
 g.clip(chest);
 trace(new Path2D('M121 514 Q96 626 190 651'),'#ffe096',5);
 trace(new Path2D('M397 494 Q432 612 337 642'),'#93d5ff',4);
 wings.forEach(({lift,lag,reach},side)=>{
   g.save();
   if(side){g.translate(530,0);g.scale(-1,1)}
   const feather=id=>featherPath(id,pose(id,lift,lag,reach));
   g.fillStyle=gradient(55,345,121,519,'#465b9a','#263d74','#101c47');
   g.fill(featherPath('outline',outlines[side]));
   trace(feather('quills'),'#0a1533',4);
   trace(feather('wingShine'),side?'#86b6ea':'#718ec6',3);
   g.fillStyle=gradient(53,379-90*lift,110,490,'#fff5cd','#fffefa','#e7edf9');
   g.fill(feather('cover'));
   trace(feather('rimLight'),side?'#dceeff':'#ffe6a5',5.5);
   g.fillStyle='#b9cceabf';g.fill(feather('scallop'));
   g.fillStyle='#cad7ed';g.fill(feather('tuft'));
   g.fillStyle=gradient(140,460,188,460,'#91a8d7d9','#bccbea0f');
   g.fill(feather('under'));
   g.restore();
 });
 g.translate(0,-7);
 pivot('medal',1.5*b+3*prep-4*drive-2*first,268,385);
 g.restore();
 trace(chest,ink,9);
 g.translate(dx,dy);rotate(tilt,267,322);
 stamp('head');
 g.save();g.translate(0,-6*cheer-7*awe+5*prep+2*sad);
 pivot('brow',19*prep-22*sad+7*lean,230,218);
 g.restore();
 stamp('browR');
 const shut=idle?pulse(idle%3.375,1.61,.074):Math.min(1,cheer+pulse(t,1.61,.074)+pulse(t,2.56,.082)+pulse(t,4.68,.083)+pulse(t,6.39,.092)+sad*pulse(q,1.47,.45)+pulse(elapsed,3.38,.085));

 g.save();
 g.translate(235+4*(glance+lean)+3*drive,248+sad*5+4*prep-3*awe);
 g.scale(1+.14*awe,Math.max(.05,(1+.18*awe-.18*sad)*(1-shut)));
 g.translate(-235,-248);
 g.globalAlpha*=1-ramp(shut,.56,.91);
 stamp('eye');
 if(awe){g.globalAlpha*=awe*(.64+.35*Math.cos(q*8));g.fillStyle='white';g.fill(new Path2D('M235 233Q237 247 249 248Q237 250 235 262Q233 250 221 248Q233 246 235 233'))}
 g.restore();
 if(shut>.5){
   g.save();g.globalAlpha*=ramp(shut,.5,.89);
   trace(new Path2D('M217 254 Q235 '+(229+38*sad)+' 253 250'),ink,6.8);
   g.restore();
 }
 const openness=.84+.026*b-.66*prep-.59*lean-.59*glance+.46*cheer+.36*awe-.7*sad;

 g.save();
 g.translate(0,sad*5);rotate(1+prep*2-3*cheer-7*sad,300,267);
 g.save();
 g.translate(295,278);g.scale(1-.32*awe,Math.max(.08,openness));g.translate(-295,-278);
 stamp('jaw');
 g.restore();
 g.translate(0,267);g.scale(1,1-.38*sad);g.translate(0,-267);
 stamp('beak');
 g.restore();
 stamp('patch');
 pivot('plume',-2*b+7*prep-12*drive+4*first-6*land,169,157);
 pivot('hat',-1.3*prep+1.6*drive+.58*b+1.5*land,233,189);
 g.restore();
 stamp('base');
 g.translate(265,573);g.scale(1,.87);g.rotate((base+(win?360*ramp(elapsed,.58,2.01):0))*angle);
 stamp('helm');
}
