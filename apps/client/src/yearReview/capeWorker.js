const capeLayers=(()=>{
  function buffer(w,h){
    const c=document.createElement('canvas');c.width=w;c.height=h;
    return c.getContext('2d',{willReadFrequently:true});
  }
return {buffer};})();
const capeRails={draw(ctx){ctx.drawImage($('capeRailsArt'),423,338)}};
const capeBird=(()=>{
  const B=capeLayers.buffer;
  const P=s=>new Path2D(s);
  const gold=P('M142 439 Q146 428 170 412 Q207 366 314 302 Q391 211 443 169 C493 103 541 81 625 82 C747 82 862 249 955 252 Q980 253 987 274 C1019 351 925 460 850 497 Q799 467 775 457 L707 379 Q578 409 490 499 L413 610 Q272 611 190 550 Q141 509 142 439Z');
  const bill=P('M398 469 Q426 421 507 385 Q584 313 727 336 Q759 335 785 396 L806 437 Q863 444 862 506 Q865 579 766 625 Q729 642 747 689 L768 699 Q659 727 541 716 Q524 671 447 644 Q385 612 407 548 Q392 500 398 469Z');
  const tuft=P('M440 174 C414 108 342 52 302 76 C266 94 303 136 338 162 C292 136 234 142 215 174 Q199 216 301 229 C249 239 223 274 255 284 Q279 294 311 285 Q283 328 336 309 L398 275Z');
  const wingA=P('M312 738 C339 660 459 610 524 676 Q541 699 545 724 Q531 722 513 739 Q483 770 452 747 Q432 773 392 770 Q377 765 384 738 Q355 762 325 757 Q305 758 312 738Z');
  const wingB=P('M756 718 Q822 602 932 643 Q1004 668 1012 730 Q1007 753 961 729 Q943 775 881 727 Q856 751 809 719Z');
  const opening=P('M-300 -200H1560V610 L1152 637 L1070 681 L1012 701 L935 715 L901 719 L876 726 L812 729 L774 726 L732 731 L699 732 L677 725 L655 729 L630 736 L607 728 L564 731 L541 728 L506 733 L479 726 L445 717 L388 715 L333 711 L265 692 L162 668 L65 625 L-300 606Z');
  let art,hat,face,plume,left,right,quill;
  function cut(img,mask,x,y,w,h,dx=1060,dy=280,ss=3,clip=null){
    // Retain full precision on fine contours. Single resampling at playback.
    const g=B(w,h);
    g.imageSmoothingQuality='high';
    g.translate(-x,-y);
    g.save();g.clip(mask);g.drawImage(img,-dx*ss,-dy*ss,1672*ss,941*ss);g.restore();
    if(clip){g.globalCompositeOperation='destination-out';g.fill(clip)}
    return {image:g.canvas,x,y};
  }
  function init(src){
    if(art===src)return;
    art=src;
    // Keep an underbrim behind the forehead and a separate front bow above it.
    const crown=P('M325 547 C422 459 549 371 665 346 Q798 322 908 398 L866 552 L660 662 L344 624Z');
    hat=cut(src,gold,134,74,873,546,1060,280,3,crown);
    face=cut(src,bill,387,326,484,411);
    const mantle=face.image.getContext('2d');
    mantle.resetTransform();const transition=mantle.createLinearGradient(0,649-326,0,714-326);
    transition.addColorStop(0,'#000');transition.addColorStop(.50,'rgba(0,0,0,.74)');transition.addColorStop(1,'transparent');
    mantle.globalCompositeOperation='destination-in';mantle.fillStyle=transition;mantle.fillRect(0,0,484,411);
    plume=cut(src,tuft,205,61,247,274);
    left=cut(src,wingA,302,631,254,153);
    right=cut(src,wingB,745,619,281,150);
    const feather=P('M304 644 Q329 650 345 643 L335 628 L354 641 L350 624 L363 637 L367 616 L372 630 L382 606 L383 623 L400 583 L396 607 L413 577 L411 592 Q430 567 450 555 L442 579 L454 573 L448 586 L458 583 L455 598 Q439 620 422 629 L437 626 L421 640 L402 643 L411 647 L390 649 L395 655 L374 656 L380 663 L357 658 L350 665 L341 652 L301 647Z');
    quill=cut(src,feather,296,534,180,139,635,450,2);
  }
  const C=x=>Math.min(1,Math.max(0,x)),S=x=>C(x)**3*(10+C(x)*(-15+C(x)*6));
  const pulse=(a,u,v)=>Math.exp(-(((a-u)/v)**2));
  const part=(g,v)=>g.drawImage(v.image,v.x,v.y);
  const interval=(t,start,dur)=>S((t-start)/dur);
  function pose(t,a,start=99){
    // Anticipation, release of the rim, fall, a tentative peek and rebound.
    const dip=(q)=>interval(q,.225,.382)-interval(q,1.22,.43)+
      .184*(interval(q,1.69,.2)-interval(q,2.035,.446));
    const duck=dip(a),hide=dip(a-.089),settle=pulse(a,2.52,.111)-.31*pulse(a,2.69,.092);
    const reach=interval(a,.067,.256)-interval(a,2.11,.327);
    const entrance=1-interval(start,.97,.55),pop=pulse(start,1.55,.14);
    const alive=1-C(Math.max(duck,entrance)),wind=.64*Math.sin(t*1.91)+.36*Math.sin(t*3.061);
    const up=3.6*(Math.cos(1.91*t)-1)+1.4*Math.sin(2.07*t)-24*pulse(a,.16,.09)-31*settle-28*pop;
    const px=9.7*Math.sin(t*.73)+3.6*Math.sin(t*1.494)+23*pulse(a,1.675,.294);
    const d=duck+entrance;
    const roll=.031*Math.sin(t*.916)+.009*Math.sin(t*1.72)-.116*pulse(a,1.61,.3)+.067*settle+.052*pop;
    const hy=up*.89+713*d-9*pulse(a,.465,.083)+57*pulse(a,1.479,.174)+13*pulse(a,2.4,.15)+20*pop;
    return {up,reach,px,roll,duck,alive,entrance,pop,wind,d,dy:up+713*d,hy,
      hatRoll:roll+.007*Math.sin(2.1*t)+.048*pulse(a,.32,.12)-.057*settle-.058*pop,
      plume:.026*wind+.083*settle-.084*pulse(a,.328,.108),scale:1-.062*d,lag:14*(hide-duck)};
  }
  // Two articulated wings let go in order, tuck inside and re-grip over the snow.
  function grip(g,data,p,s,t,a,starting,under=false){
    const shift=a-(s===1?.066:0);
    const fold=interval(shift,.081,.217)-interval(shift,2.18,.357);
    const rise=90*(pulse(shift,.251,.116)+pulse(shift,2.355,.138))+110*pulse(starting,1.399,.137);
    const behind=fold>.62||p.entrance>.115;

    const v=Math.max(p.entrance,interval(shift,.259,.26)-interval(shift,2.078,.34));
    const x=s>0?823:475,y=s>0?705:697;
    // The soft inner feathers continue behind the grip and down into the
    // opening. They settle against the body before the tips land on the lip.
    const lift=y-rise+212*v+(s*1.5*Math.sin(t*1.91))*(1-fold);
    const cx=x-s*55*fold, r=s*(fold*.52+.031*rise/12-.014*Math.sin(t*1.86));
    if(under&&lift<825){
      const vx=(s===1?10:4)*(1-.24*fold),vy=-35*(1-.072*fold);
      const fx=cx+vx*Math.cos(r)-vy*Math.sin(r),fy=lift+vy*Math.cos(r)+vx*Math.sin(r);
      g.save();g.clip(opening);
      const ex=633+149*s+.5*p.px,ey=Math.max(fy+80,753);
      const contour=g.createRadialGradient(fx-31*s,fy+26,6,fx-15*s,fy+28,132);
      contour.addColorStop(0,'#c4b8c5');contour.addColorStop(.31,s===1?'#978ea8':'#777698');
      contour.addColorStop(.69,'#4e4c71');contour.addColorStop(1,'#26233f');g.fillStyle=contour;
      g.beginPath();g.moveTo(fx+34*s,fy);
      g.bezierCurveTo(fx+64*s,fy+26,ex+90*s,ey-40,ex+53*s,ey);
      g.lineTo(ex-105*s,ey+56);
      g.bezierCurveTo(ex-109*s,ey-61,fx-85*s,fy+14,fx-27*s,fy);
      g.closePath();g.fill();g.restore();
    }
    if(under)return;
    g.save();
    if(behind)g.clip(opening);
    g.translate(cx,lift);
    g.rotate(r);
    g.scale(1-.24*fold,1-.072*fold);g.translate(-x,-y);
    g.shadowColor='rgba(20,9,23,.66)';g.shadowBlur=2.7;g.shadowOffsetY=3.1;
    part(g,data);g.restore()
  }
  function draw(g,t,age,start){
    const p=pose(t,age,start);
    g.save();g.translate(1060,295);g.scale(1/3,1/3);
    g.save();g.clip(opening);
    // Contact shadow falls inside the curved cavity.
    g.save();g.clip(P('M135 602 Q185 511 462 510 Q823 476 1127 523 Q1314 534 1318 610 L1165 793 L159 797Z'));g.translate(671,670);g.scale(1,.3);
    const sh=g.createRadialGradient(0,0,45,0,0,580);
    sh.addColorStop(0,'rgba(9,4,16,.68)');sh.addColorStop(1,'rgba(9,6,16,0)');
    g.globalAlpha=1-.56*Math.max(p.entrance,p.duck);g.fillStyle=sh;g.fillRect(-580,-580,1160,1160);g.restore();
    grip(g,left,p,-1,t,age,start,true);grip(g,right,p,1,t,age,start,true);
    const transform=(q,r,dx=0)=>{g.translate(623+p.px+dx,470+q);g.rotate(r);g.scale(p.scale,p.scale);g.translate(-623,-470)};
    // The inside and silk lining are hidden in the approved key pose. They
    // show briefly while the heavier crown catches up with the lighter head.
    g.save();transform(p.hy,p.hatRoll,p.lag);
    const velvet=g.createRadialGradient(640,319,11,626,300,434);
    velvet.addColorStop(0,'#70513e');velvet.addColorStop(.28,'#221928');velvet.addColorStop(.64,'#090819');velvet.addColorStop(.92,'#131325');velvet.addColorStop(1,'#48292b');
    g.fillStyle=velvet;g.fill(P('M214 458 Q564 31 946 334 L924 440 C874 509 576 616 379 609 Q186 585 214 458Z'));
    g.restore();
    g.save();transform(p.dy,p.roll);
    const neck=g.createLinearGradient(492,670,758,677);
    for(const [u,c]of [[0,'#797ca0'],[.27,'#aaa7bd'],[.7,'#ebe0e0'],[1,'#ffdea3']])neck.addColorStop(u,c);
    g.fillStyle=neck;g.fill(P('M514 618 C590 693 539 692 486 733 Q463 754 454 852 L825 852 C808 700 710 720 743 616Z'));
    const under=g.createLinearGradient(0,243,0,456);
    under.addColorStop(0,'#17101c');under.addColorStop(.54,'#57475c');under.addColorStop(1,'#9991ab');
    g.fillStyle=under;g.fill(P('M416 489 Q417 315 620 274 Q734 277 776 434 L677 473Z'));
    part(g,face);g.restore();
    g.save();transform(p.hy,p.hatRoll,p.lag);
    g.save();g.translate(413,217);g.rotate(p.plume);g.translate(-413,-217);part(g,plume);g.restore();
    part(g,hat);g.restore();g.restore();
    grip(g,left,p,-1,t,age,start);grip(g,right,p,1,t,age,start);g.restore();
  }
  function feather(g,t,a){
    const k=interval(a,.015,.69)-interval(a,.73,1.23);
    const spin=.007*Math.sin(t*2.7)+k*(.51*Math.sin(5.5*a-1)-.4)+.083*pulse(a,2.004,.126);
    const x=827+34*Math.sin(3.41*a)*k,y=755-k*(77+11*Math.cos(5.3*a));
    g.save();g.translate(x,y);g.rotate(spin);g.scale(.5,.5*(1-.34*k*(.5+.5*Math.sin(11*a))));
    g.translate(-384,-610);g.shadowColor='rgba(19,22,57,.51)';g.shadowBlur=2+5*k;g.shadowOffsetY=1.5+4*k;
    part(g,quill);g.restore();
  }
  return {init,draw,feather,pose};
})();

;/* Classical script. The destination already contains the clean sky and moving sea. */

const capeBrig = (() => {
  const width = 1672;
  const height = 941;
  const pivot = [530, 452];
  const tau = 2 * Math.PI;
  const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => {
    const u = clamp((v - a) / (b - a));
    return u * u * (3 - 2 * u);
  };
  let art;


function init(){
       const sheet=$('capeFleet');art={"hull":{"x":424,"y":372,"w":235,"h":84,"boxInAtlas":[0,0,235,84]},"spars":{"x":468,"y":252,"w":132,"h":180,"boxInAtlas":[0,238,132,180]},"rig":{"x":432,"y":266,"w":205,"h":154,"boxInAtlas":[0,84,205,154]},"shrouds":{"x":470,"y":316,"w":123,"h":106,"boxInAtlas":[0,418,123,106]},"sails":[{"box":[476,336,17,18],"at":[476,339,493,337],"phase":0.9,"x":476,"y":336,"w":17,"h":18,"boxInAtlas":[0,524,17,18]},{"box":[490,333,21,19],"at":[490,337,510,334],"phase":0.5,"x":490,"y":333,"w":21,"h":19,"boxInAtlas":[0,542,21,19]},{"box":[507,329,25,20],"at":[507,334,531,330],"phase":0.1,"x":507,"y":329,"w":25,"h":20,"boxInAtlas":[0,561,25,20]},{"box":[535,305,19,18],"at":[536,309,553,306],"phase":0.65,"x":535,"y":305,"w":19,"h":18,"boxInAtlas":[0,581,19,18]},{"box":[551,301,23,21],"at":[551,306,573,302],"phase":0.28,"x":551,"y":301,"w":23,"h":21,"boxInAtlas":[0,599,23,21]},{"box":[571,299,21,20],"at":[571,303,591,300],"phase":-0.15,"x":571,"y":299,"w":21,"h":20,"boxInAtlas":[0,620,21,20]}],"flag":{"x":551,"y":264,"w":14,"h":14,"boxInAtlas":[0,640,14,14]},"buoy":{"x":656,"y":441,"w":24,"h":18,"boxInAtlas":[0,654,24,18]}};
       for(const entry of [art.hull,art.rig,art.spars,art.shrouds,...art.sails,art.flag,art.buoy]){
         if(!entry)continue;
         const [x,y,w,h]=entry.boxInAtlas;
         const ctx=capeLayers.buffer(w,h);
         ctx.drawImage(sheet,x,y,w,h,0,0,w,h);
         entry.image=ctx.canvas;
       }
    }
  function line(g, ax, ay, cx, cy, bx, by) {
    g.beginPath();
    g.moveTo(ax, ay);
    g.quadraticCurveTo(cx, cy, bx, by);
  }


  // A traveling swell and two smaller swells drive both floats and local water.
  function sea(x, t) {
    const u = x - pivot[0];
    return 2.65 * Math.sin(tau * (t / 8.6 - u / 515) + .65) +
      .83 * Math.sin(tau * (t / 5.3 - u / 281) - .9) +
      .42 * Math.sin(tau * (t / 12.9 + u / 404) + 1.3);
  }

  function motion(t) {
    const rear = sea(458, t - .27), front = sea(587, t - .27);
    const x = 2.55 * Math.cos(tau * t / 8.6 + .85) + .62 * Math.cos(tau * t / 12.9 - .35);
    const y = .72 * (rear + front) / 2;
    const angle = .76 * (front - rear) / 129 + .0021 * Math.sin(tau * t / 5.3 - .5);
    const c = Math.cos(angle), s = Math.sin(angle);
    const point = (px, py) => {
      const dx = px - pivot[0], dy = py - pivot[1];
      return [pivot[0] + x + dx * c - dy * s, pivot[1] + y + dx * s + dy * c];
    };
    const buoyX = -.25 + .47 * Math.sin(tau * t / 8.6 + .3);
    const buoyY = .49 * sea(668, t - .13);
    const buoyAngle = .047 * Math.sin(tau * t / 5.3 - 1.1) +
      .025 * Math.sin(tau * t / 8.6 - .8);
    return { x, y, angle, point, buoyX, buoyY, buoyAngle };
  }

  function puff(age, delay) {
    if (!Number.isFinite(age)) return 0;
    const elapsed = age - delay;
    return smooth(0, .39, elapsed) * (1 - smooth(.48, 1.7, elapsed));
  }

  function put(g, sprite) {
    g.drawImage(sprite.image, sprite.x, sprite.y);
  }

  function cloth(g, t, age) {
    for (const sail of art.sails) {
      const [ax, ay, bx, by] = sail.at;
      const wind = puff(age, .29 + sail.phase * .16);
      for (let i = 0; i < sail.w; i++) {
        const x = sail.x + i;
        const u = clamp((x + .5 - ax) / (bx - ax));
        const tied = Math.sin(Math.PI * u) ** 2;
        const hinge = mix(ay, by, u);
        const stretch = 1 + tied * (.042 * Math.sin(tau * t / 4.7 - 2.4 * u + sail.phase) +
          .155 * wind * (.82 + .18 * Math.sin(tau * (age - .2 * u) / 1.18)));
        g.drawImage(sail.image, i, 0, 1, sail.h, x,
          hinge + (sail.y - hinge) * stretch, 1, sail.h * stretch);
      }
    }
    const pennant = art.flag;
    for (let i = 0; i < pennant.w; i++) {
      const free = clamp((563.4 - (pennant.x + i + .5)) / 11);
      const wind = puff(age, .15 + .22 * free);
      const deflection = free * free * (
        .49 * Math.sin(tau * t / 2.26 - 3.2 * free) +
        wind * (1.85 * Math.sin(tau * age / 1.22 - 2.4 * free) - 1.15));
      g.drawImage(pennant.image, i, 0, 1, pennant.h,
        pennant.x + i, pennant.y + deflection, 1, pennant.h);
    }
  }

  function mooring(g, t, pose) {
    const bow = pose.point(638.8, 390.4);
    const bx = 668.2 + pose.buoyX + 8.1 * Math.sin(pose.buoyAngle);
    const by = 452 + pose.buoyY - 8.1 * Math.cos(pose.buoyAngle);
    const reach = Math.hypot(bx - bow[0], by - bow[1]);
    // The slack travels down the bight as the hull and buoy rise independently.
    const sag = Math.sqrt(Math.max(4, 69 ** 2 - reach ** 2)) * .47;
    const cx = mix(bow[0], bx, .29);
    const cy = mix(bow[1], by, .60) + sag;
    g.lineCap = 'round';
    const rope = g.createLinearGradient(bow[0], bow[1], bx, by);
    rope.addColorStop(0, '#392e33');
    rope.addColorStop(.52, '#4e3a35');
    rope.addColorStop(1, '#91603c');
    line(g, ...bow, cx, cy, bx, by);
    g.strokeStyle = rope;
    g.lineWidth = 1.43;
    g.stroke();
    line(g, bow[0] - .44, bow[1], cx - .45, cy, bx - .24, by);
    g.strokeStyle = '#c79e69a9';
    g.lineWidth = .47;
    g.stroke();

    const stern = pose.point(432.5, 433);
    const washX = 414 + .39 * pose.x;
    const washY = 448.3 + .42 * sea(414, t);
    line(g, ...stern, mix(stern[0], washX, .43), washY - 4.1, washX, washY);
    g.strokeStyle = '#967e60a1';
    g.lineWidth = .85;
    g.stroke();
  }

  function waterY(x, t, pose) {
    return 452.9 + pose.y + .48 * (x - (pivot[0] + pose.x)) * Math.tan(pose.angle) +
      .42 * Math.sin(tau * t / 3.91 - x * .088) + .29 * Math.sin(tau * t / 2.72 - x * .143);
  }

  function reflections(g, t, pose) {
    const hullSprite = art.hull;
    const opacity = g.globalAlpha;
    const start = 438 + pose.x, finish = 609 + pose.x;
    // Reflected hull pigment, reversed and broken into foreshortened wave bands.
    for (let band = 0; band < 8; band++) {
      const depth = 1.15 + band * 1.65;
      const sourceY = 451 - band * 2.05 - hullSprite.y;
      for (let x = start; x < finish; x += 16) {
        const mid = x + 8, end = Math.min(16, finish - x);
        const wave = Math.sin(tau * t / 3.91 - mid * .075 - band * .63);
        const flare = .5 + .5 * Math.sin(tau * t / 6.28 - mid * .095 + band * .92);
        g.globalAlpha = opacity * (.22 - band * .0205) * (.42 + flare * .58);
        g.drawImage(hullSprite.image, x - pose.x - hullSprite.x, sourceY, end, 1.4,
          x + wave * (1.4 + depth * .23), waterY(mid, t, pose) + depth + wave * .6,
          end * (.92 + .16 * flare), .65 + .52 * flare);
      }
    }
    g.globalAlpha = opacity;
  }

  function wetEdge(g, t, pose) {
    const opacity = g.globalAlpha;
    g.lineCap = 'round';
    const strips = [
      [416, 12, 1.4, .45, '#a5bcca', .55],
      [426, 18, 1.1, 1.55, '#bfd0cc', .64],
      [441, 15, 2.25, 2.9, '#6396b2', .43],
      [457, 22, .58, 2.1, '#659ab9', .44],
      [483, 13, 1.18, 4, '#78a4bb', .39],
      [522, 16, 1.4, 4.8, '#6791aa', .36],
      [552, 25, 1.82, 2.55, '#86abc1', .4],
      [590, 23, .95, 4.95, '#85a9bc', .55],
      [610, 11, 1.35, 6, '#dbc29c', .55],
    ];
    for (const [base, span, depth, phase, color, strength] of strips) {
      const wave = tau * t / 3.91 + phase;
      const x = base + pose.x + 1.65 * Math.sin(wave);
      const y = waterY(x + span / 2, t, pose) + depth;
      const extension = span * (.82 + .18 * Math.cos(wave - .7));
      const wash = g.createLinearGradient(x, y, x + extension, y);
      wash.addColorStop(0, color + '00');
      wash.addColorStop(.34, color);
      wash.addColorStop(.61, color + '96');
      wash.addColorStop(1, color + '00');
      g.globalAlpha = opacity * strength * (.69 + .31 * Math.cos(wave));
      g.strokeStyle = wash;
      g.lineWidth = .57 + .48 * (.5 + .5 * Math.sin(wave));
      g.beginPath();
      g.moveTo(x, y + .69);
      g.bezierCurveTo(x + extension * .23, y - .62, x + extension * .68, y - .82, x + extension, y + .27);
      g.stroke();
    }
    const bx = 668 + pose.buoyX, by = 456 + pose.buoyY;
    const glint = g.createLinearGradient(bx - 11, by, bx + 11, by);
    glint.addColorStop(0, '#eab27900');
    glint.addColorStop(.4, '#eab279');
    glint.addColorStop(.75, '#b4c6cc87');
    glint.addColorStop(1, '#b4c6cc00');
    g.strokeStyle = glint;
    g.globalAlpha = opacity * (.23 + .091 * Math.cos(tau * t / 3.91));
    g.lineWidth = .83;
    line(g, bx - 11, by + 1.6, bx - 1, by + .15, bx + 11, by + 1.25);
    g.stroke();
    g.globalAlpha = opacity;
  }

  function draw(ctx, t, age = 99) {
    if (!art) throw new Error('Call capeBrig.init before draw');
    const pose = motion(t);
    const windAge = Number.isFinite(age) ? age : 99;
    ctx.save();
    ctx.beginPath();
    ctx.rect(403, 235, 277, 238);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    reflections(ctx, t, pose);
    mooring(ctx, t, pose);
    ctx.save();
    // The near water crest can cover the bottom of the painted planking.
    ctx.beginPath();
    ctx.moveTo(403, 235);
    ctx.lineTo(668, 235);
    for (let x = 668; x >= 403; x -= 5) ctx.lineTo(x, waterY(x, t, pose));
    ctx.closePath();
    ctx.clip();
    ctx.translate(pivot[0] + pose.x, pivot[1] + pose.y);
    ctx.rotate(pose.angle);
    ctx.translate(-pivot[0], -pivot[1]);
    put(ctx, art.rig);
    if (art.shrouds) put(ctx, art.shrouds);
    cloth(ctx, t, windAge);
    put(ctx, art.spars);
    put(ctx, art.hull);
    ctx.restore();

    ctx.save();
    ctx.translate(668 + pose.buoyX, 452 + pose.buoyY);
    ctx.rotate(pose.buoyAngle);
    ctx.translate(-668, -452);
    put(ctx, art.buoy);
    ctx.restore();
    wetEdge(ctx, t, pose);
    ctx.restore();
  }


  return {init,draw};})();
const capeEngine=(()=>{
 const W=1672,H=941, screen=document.createElement('canvas'),out=document.createElement('canvas');
 out.width=screen.width=W; out.height=screen.height=H;
 const ctx=out.getContext('2d',{alpha:false});
 let base,program,gl,lit,clock,u,v,fail='',lost=false;
 function setup(){
   if(lost||lit)return;
   try{
    const img=$('capeBase'),clean=$('capeClean');
    if(!base){
     if(!['capeBase','capeClean','capeDrawing','capeFleet','capeRailsArt','capeHill','capeSurf'].every(k=>$(k).naturalWidth))return;
     stamp("setup");base=$('capeDrawing');capeBird.init(img);capeBrig.init();stamp('brig');
    }
    lit=true;
    gl=screen.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,premultipliedAlpha:false,depth:false,stencil:false});
    if(!gl){fail='2D';return}
    const prog=gl.createProgram();
    function attach(type,code){
      const sh=gl.createShader(type);gl.shaderSource(sh,code);gl.compileShader(sh);

      gl.attachShader(prog,sh);gl.deleteShader(sh)
    }
    attach(gl.VERTEX_SHADER,'#version 300 es\nvoid main(){vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(2.*v-1.,0.,1.);}');
    attach(gl.FRAGMENT_SHADER,$('capeGL').textContent.trim());
    stamp('compile');linkSceneProgram(gl,prog,async()=>{stamp('link');
    gl.useProgram(prog);
    const tex=(name,unit,src)=>{
      const id=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,id);
      for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
      for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);
      gl.uniform1i(gl.getUniformLocation(prog,name),unit);if(background)gl.flush();stamp('tex'+unit);
    };
    tex('drawing',0,base);await breathe();tex('master',1,img);await breathe();tex('blank',2,clean);
    await breathe();tex('surfMap',3,$('capeSurf'));await breathe();tex('hillMap',4,$('capeHill'));
    clock=gl.getUniformLocation(prog,'clock');u=gl.getUniformLocation(prog,'pulses');v=gl.getUniformLocation(prog,'reply');
    gl.viewport(0,0,W,H);gl.disable(gl.DITHER);program=prog;fail='';stamp('upload')},()=>{},()=>!lost)
   }catch(e){fail=String(e);console.error(fail)}
 }
 screen.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;program=null});
 screen.addEventListener('webglcontextrestored',()=>{lost=false;lit=false});
 function draw(t,hits,start=99){
   setup();
   if(program){
    gl.uniform1f(clock,t);gl.uniform4f(u,hits[0],hits[1],hits[2],hits[3]);
    gl.uniform4f(v,hits[4],hits[5],hits[6],hits[7]);
    gl.drawArrays(gl.TRIANGLES,0,3);ctx.drawImage(screen,0,0)
   }else if(base)ctx.drawImage(base,0,0);
   else return $('capeBase');
   capeBrig.draw(ctx,t,hits[2]);
   capeRails.draw(ctx);
   capeBird.feather(ctx,t,hits[5]);
   capeBird.draw(ctx,t,hits[0],start);
   return out;
 }
 return {draw,prepare:setup,check:()=>({ready:!!program,failure:fail,gl:gl?.getError()??0,lost})}
})();

;
;// All material coordinates belong to the approved 1672 by 941 frame.
