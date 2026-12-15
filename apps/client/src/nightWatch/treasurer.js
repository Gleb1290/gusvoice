// Atlas coordinates from the red treasurer: feet at y=665, shoulder at (470, 523).
const ink = '#080e2a';
const tau = 2 * Math.PI;
const clamp = x => Math.min(1, Math.max(0, x));
const mix = (a, b, x) => a + (b - a) * x;
const ease = (x, a, b) => {
  const u = clamp((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};
const pulse = (x, a, b, c, d) => ease(x, a, b) - ease(x, c, d);

const paths = new Map();
const idlePhases = new WeakMap();
function shape(g, d, fill, width = 0, line = ink) {
  // Moving feathers use the canvas pen directly. Cache only the fixed drawings.
  if (!paths.has(d)) paths.set(d, new Path2D(d));
  const path = paths.get(d);
  if (fill) {
    g.fillStyle = fill;
    g.fill(path);
  }
  if (width) {
    g.lineJoin = g.lineCap = 'round';
    g.lineWidth = width;
    g.strokeStyle = line;
    g.stroke(path);
  }
}
function oval(g, x, y, rx, ry, fill) {
  g.fillStyle = fill;
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, tau);
  g.fill();
}
function gradient(g, x, y, x2, y2, light, dark) {
  const wash = g.createLinearGradient(x, y, x2, y2);
  wash.addColorStop(0, light);
  wash.addColorStop(1, dark);
  return wash;
}

function lit(dark, bright, light) {
  const channels = dark.match(/\w\w/g).map((hex, i) =>
    Math.round(mix(parseInt(hex, 16), parseInt(bright.slice(1 + i * 2, 3 + i * 2), 16), light)));
  return 'rgb(' + channels.join(',') + ')';
}

const release = .52;
const catchTime = 1.43;
const blinkTimes = [.28, 1.49, 3.12, 5.41, 7.24, 9.91, 11.84];
function blink(t) {
  let lid = 0;
  for (const at of blinkTimes) {
    lid = Math.max(lid, pulse(t, at - .065, at, at + .028, at + .14));
  }
  return lid;
}

export function treasurerPose(t, win, calm, idle = 0, context) {
  const q = t - 8.5;
  // Hold the last idle phase as the shot starts, then let its weight ease out.
  if (context && !calm) {
    if (t === .08) idlePhases.set(context, idle);
    else idle = idlePhases.get(context) ?? idle;
  }
  const steady = t === .08 ? 1 : 1 - ease(t, .08, .27);
  const attention = calm ? 0 : pulse(t, .17, .51, 1.08, 1.43);
  const follow = calm ? 0 : pulse(t, .49, .85, 1.12, 1.46);
  const receive = calm ? 0 : pulse(t, 1.29, 1.45, 1.50, 1.76);
  const wait = calm ? 0 : pulse(t, 6.32, 8.05, 8.50, 8.95);
  // Blink and lower the coin into the original painted pose after the result.
  const loss = win === false ? ease(q, 0, .18) : 0;
  const breath = calm ? 0 : steady * 2.8 * Math.sin(idle * 2.1);
  const lid = calm ? 0 : Math.max(blink(t), blink(.18 + (idle % 5.1)) * steady);
  const brace = calm || !win ? 0 : pulse(q, .04, .20, .22, .36) + .62 * pulse(q, .69, .79, .84, .96);
  return {
    loss,
    height: -breath - 10 * receive - 5 * wait - 16 * brace,
    drift: 6 * attention,
    lean: -.05 * attention + .07 * receive - .03 * loss,
    head: .16 * follow - .07 * receive + .11 * wait - .19 * loss + .018 * breath,
    gazeX: -3.4 * wait - 3.6 * follow - 2 * loss,
    gazeY: -9 * follow + 7 * loss + 1.5 * receive,
    lid: Math.max(lid, loss),
    worry: Math.max(loss, .5 * wait),
    joy: win && calm ? .48 : .22 * follow,
    left: -.39 - .22 * attention + .22 * receive + 1.54 * loss + .009 * breath,
    right: .97 - .06 * attention - .04 * wait + .06 * loss + .009 * breath,
    spread: 0,
    lag: 0,
    tuck: 0,
    light: .3,
  };
}

export function flightPose(base, q, height, spread, jackpot, light) {
  const phase = tau * (1.55 * q + .25 * Math.sin(2.4 * q));
  const beat = Math.sin(phase);
  const lag = Math.sin(phase - .68);
  const glide = jackpot ? .60 * pulse(q, 3.05, 3.6, 6.25, 7.26) : 0;
  const stroke = beat * (1 - glide);
  const joy = jackpot ? .87 * pulse(q, .10, 1.55, 7.12, 9.94) + .12 * ease(q, 8.4, 9.94)
    : pulse(q, .17, .50, .98, 3.42);
  return {
    ...base,
    height: base.height + height + 12 * spread * lag * (1 - glide),
    drift: base.drift + spread * (-20 * Math.sin(q * 2.5) + 10 * lag),
    lean: base.lean + spread * (.12 * lag - .05),
    head: base.head + spread * (.11 - .12 * lag),
    gazeX: mix(base.gazeX, jackpot ? -2.7 : -1.7, spread),
    gazeY: mix(base.gazeY, jackpot ? -6 : -2, spread),
    lid: base.lid * (1 - .68 * spread),
    worry: base.worry * (1 - spread),
    joy: Math.max(base.joy, joy),
    left: mix(base.left, -.32 + .75 * stroke, spread),
    right: mix(base.right, -.28 + .84 * Math.sin(phase - .22) * (1 - glide), spread),
    spread,
    lag: spread * lag,
    tuck: spread * (.78 + .19 * lag),
    light,
  };
}

function breast(g, light) {
  shape(g, 'M376 469 C342 488 348 513 341 539 Q347 548 353 540 Q344 572 362 586 Q367 627 395 635'
    + ' Q411 645 432 631 Q462 648 487 630 Q504 645 515 628 Q534 634 534 612 C551 582 518 519 492 495'
    + ' C474 474 406 453 376 469Z', gradient(g, 367, 482, 508, 626, lit('#ff432b', '#ff6935', light), '#e6101d'), 7);
  shape(g, 'M367 508 Q367 536 386 529 Q366 550 358 534 Q352 526 367 508Z'
    + ' M388 524 Q383 547 410 545 Q398 558 385 548 Q379 540 388 524Z'
    + ' M417 536 Q429 557 450 546 Q439 570 425 555 Q418 549 417 536Z'
    + ' M374 563 Q383 587 406 584 Q392 601 377 580Z'
    + ' M413 572 Q437 603 459 586 Q453 610 430 595Z'
    + ' M388 603 Q400 622 424 622 Q408 632 396 620Z', '#d31322');
  shape(g, 'M373 489 Q392 473 417 478 Q378 490 366 518 Q362 505 373 489Z'
    + ' M370 545 Q390 569 402 566 Q391 577 377 564Z', lit('#ff5735', '#ff8b45', light));
}

function head(g, pose) {
  g.save();
  g.translate(420, 481);
  g.rotate(pose.head);
  g.translate(-420, -481);
  shape(g, 'M319 427 C324 391 358 354 400 344 L412 341 C393 336 406 306 422 309 Q433 309 429 339'
    + ' C443 303 483 281 497 291 Q517 304 470 335 C500 316 527 315 529 331 Q531 346 495 350'
    + ' Q528 353 527 368 Q524 382 497 367 C516 386 524 409 522 438 L513 431 Q532 463 518 475 L511 467'
    + ' C503 492 480 495 455 494 Q408 509 389 483 Q351 486 329 465 Q315 454 319 427Z',
  gradient(g, 382, 330, 489, 490, '#ff4a30', '#fa2225'), 7);
  shape(g, 'M429 338 Q458 307 494 297 Q483 311 454 333 Q446 338 429 338Z'
    + ' M469 346 Q506 334 521 329 Q513 340 488 347 Q520 354 519 367 Q499 364 469 346Z'
    + ' M500 400 Q515 418 512 436 Q523 450 517 466 L511 456 Q504 482 478 486 Q504 465 500 400Z', '#db1421');
  shape(g, 'M338 409 Q355 370 372 371 Q388 372 379 399 C373 416 380 436 370 460'
    + ' C361 480 329 464 322 449 Q315 432 338 409Z'
    + ' M410 416 Q431 367 468 374 Q489 380 490 432 C507 454 496 481 467 486 L471 492'
    + ' Q449 490 436 481 L439 489 C409 486 396 461 410 416Z', '#fff7e6');
  oval(g, 340, 434, 11, 10, '#ffc3a5');
  oval(g, 472, 452, 14, 11, '#ffc0a1');
  eye(g, 360, 410, 15, 11, pose, -9);
  eye(g, 454, 425, 23, 14, pose, -12);
  beak(g, pose.joy);
  g.restore();
}

function eye(g, x, y, w, h, pose, slant) {
  g.save();
  g.translate(x, y);
  g.rotate(slant * Math.PI / 180);
  const opening = 1 - .94 * pose.lid + .1 * pose.joy;
  const top = -h * opening;
  const bottom = .63 * h * opening;
  g.beginPath();
  g.moveTo(-w, 0);
  g.bezierCurveTo(-w * .67, top * 1.8, w * .8, top * 1.55, w, 0);
  g.quadraticCurveTo(w * .86, bottom * .77, w * .53, bottom);
  g.quadraticCurveTo(-w * .24, bottom * .37, -w, 0);
  g.save();
  g.clip();
  oval(g, 0, 0, w + 1, h + 1, '#fffdf8');
  const px = .22 * w + .83 * pose.gazeX;
  const py = .17 * h + .72 * pose.gazeY;
  oval(g, px, py, w * .54, h * 1.02, ink);
  oval(g, px + .17 * w, py - .35 * h, Math.max(2.2, w * .19), Math.max(2.2, w * .19), '#fffafa');
  g.restore();
  g.beginPath();
  g.moveTo(-w, 0);
  g.bezierCurveTo(-w * .67, top * 1.8, w * .8, top * 1.55, w, 0);
  g.strokeStyle = ink;
  g.lineWidth = w > 20 ? 4.5 : 3.6;
  g.lineCap = 'round';
  g.stroke();
  g.translate(1, -h * (1.9 - .35 * pose.lid));
  g.rotate(-.29 * pose.worry);
  g.beginPath();
  g.moveTo(-w * .61, 3);
  g.quadraticCurveTo(0, mix(-13, 9, pose.worry), w * .64, -2 * pose.worry + 4);
  g.quadraticCurveTo(w * .16, 0, -w * .61, 3);
  g.fillStyle = ink;
  g.fill();
  g.restore();
}

function beak(g, joy) {
  g.save();
  g.translate(414, 438);
  g.rotate(-.55 * joy);
  shape(g, 'M0 0 Q-8 22 -28 30 Q-43 32 -38 12 L-25 -9Z',
    gradient(g, -31, -1, -22, 32, '#ffc132', '#ed7c05'), 5);
  shape(g, 'M-2 0 Q-15 17 -31 21 Q-37 18 -34 9 L-24 -6Z', '#76202a');
  shape(g, 'M-15 11 Q-19 18 -30 20 Q-35 17 -31 14 Q-27 9 -15 11Z', '#ff775a');
  g.restore();
  shape(g, 'M426 438 C410 435 421 409 399 402 C383 394 369 410 361 429 C354 445 358 463 371 473'
    + ' Q375 474 380 460 Q385 447 397 450 Q410 454 426 438Z',
  gradient(g, 367, 408, 414, 461, '#ffdf62', '#ffab00'), 5.8);
  shape(g, 'M367 448 Q364 422 386 407 Q397 400 404 411 Q382 403 367 448Z', '#fff2a1');
  oval(g, 398, 422, 3.5, 4, '#a95810');
}

function feet(g, tuck, lag) {
  for (const [x, y, angle] of [[406, 632, -.20], [461, 634, .01]]) {
    g.save();
    g.translate(x + 9 * tuck, y - tuck * (12 + 6 * lag));
    g.rotate(angle - .8 * tuck);
    shape(g, 'M-9 -16 Q2 -19 9 -12 L9 1 C26 2 32 11 23 14 Q15 15 8 12'
      + ' Q1 30 -9 29 Q-16 27 -9 15 Q-28 25 -31 16 Q-32 8 -11 2Z',
    gradient(g, -11, -9, 12, 26, '#ffcd49', '#ff8f00'), 5);
    shape(g, 'M-9 5 Q-21 7 -25 13 M2 11 L-5 23', null, 2.6, '#ffd568');
    g.restore();
  }
}

function tail(g, lag, light) {
  g.save();
  g.translate(493, 606);
  g.rotate(.20 * lag);
  shape(g, 'M-15 -15 C20 7 87 -25 117 -28 Q135 -29 113 -9 Q91 8 66 8'
    + ' Q121 -11 129 1 Q140 13 102 26 Q142 26 112 43 Q96 50 68 45 Q88 62 56 60'
    + ' C17 55 -9 26 -20 9Z', '#12275d', 7);
  shape(g, 'M-8 -8 Q46 2 106 -24 Q132 -31 107 -11 Q58 26 -8 3Z', '#ff382b');
  shape(g, 'M4 13 Q49 23 115 3 Q128 4 114 15 Q85 40 14 23Z', '#008cef');
  shape(g, 'M4 19 Q42 41 75 40 Q96 51 76 52 Q31 48 4 19Z', '#ff492d');
  shape(g, 'M18 29 Q40 49 61 48 Q77 59 59 58 Q39 54 18 29Z', '#026ee2');
  shape(g, 'M21 0 Q57 0 101 -18', null, 3, lit('#ff6542', '#ffb162', light));
  g.restore();
}

// Each primary widens from its root and tapers back to a rounded tip. The
// three overlapping rows share the same fan, including its delayed outer edge.
const primaries = [
  [145, -23, 124, -13], [149, 2, 128, 4], [135, 29, 116, 22],
  [113, 55, 102, 41], [84, 76, 80, 56], [57, 91, 56, 63], [31, 94, 29, 57],
];
const foldedFarTips = [[105, 5], [104, 22], [94, 43], [77, 65], [55, 81], [25, 88], [3, 80]];

function traceFeather(g, x, y, endX, endY, width) {
  const dx = endX - x;
  const dy = endY - y;
  const length = Math.hypot(dx, dy);
  const nx = -dy / length * width;
  const ny = dx / length * width;
  g.moveTo(x, y);
  g.bezierCurveTo(x + dx * .28 - nx * .62, y + dy * .28 - ny * .62,
    endX - dx * .27 - nx, endY - dy * .27 - ny, endX - nx * .52, endY - ny * .52);
  g.bezierCurveTo(endX + dx * .17 - nx * .14, endY + dy * .17 - ny * .14,
    endX + dx * .07 + nx * .69, endY + dy * .07 + ny * .69, endX - dx * .18 + nx * .71, endY - dy * .18 + ny * .71);
  g.quadraticCurveTo(x + dx * .27 + nx, y + dy * .27 + ny, x, y);
  g.closePath();
}

function wing(g, pose, side) {
  const far = side < 0;
  g.save();
  g.translate(far ? 366 : 469, far ? 513 : 519);
  g.scale(side, 1);
  g.rotate(far ? pose.left : pose.right);
  const fan = primaries.map(([openX, openY, nearX, nearY], index) => {
    const [foldX, foldY] = far ? foldedFarTips[index] : [nearX, nearY];
    const s = clamp(pose.spread + pose.lag * (.11 - .02 * index));
    return {
      x: mix(foldX, openX, s),
      y: mix(foldY, openY, s) - (.82 - index * .085) * pose.lag * 18,
      rootX: 30 - index * 3.4,
      rootY: 3 + index * 2.7,
    };
  });

  // One silhouette binds the quills and coverts at the shoulder.
  function row(start, length, width, fill) {
    g.fillStyle = fill;
    g.beginPath();
    for (const {x, y, rootX, rootY} of fan) {
      traceFeather(g, rootX * start, rootY * start,
        mix(rootX, x, length), mix(rootY, y, length), width);
    }
    g.fill();
  }
  shape(g, 'M-17 1 C-15 -13 7 -26 33 -20 Q49 -16 53 -4 L43 28'
    + ' Q16 46 -1 28 Q-16 20 -17 1Z', '#d21a26', 5);
  row(1, 1.038, 19, ink);
  row(1, 1, 15, far ? '#112050' : '#142b68');
  row(.55, .81, 14, gradient(g, 13, 8, 118, 47, '#168bff', far ? '#0660cf' : '#0074ee'));
  row(.42, .61, 13, gradient(g, 16, -2, 90, 43, lit('#ffe146', '#fff1a0', pose.light), '#ffbf15'));
  row(.32, .36, 12, gradient(g, 7, -9, 56, 28, '#ff5537', '#ed1922'));

  shape(g, 'M-14 3 C-12 -12 7 -23 30 -17 Q47 -14 54 -4 Q56 2 47 7'
    + ' Q42 13 32 10 Q33 20 21 21 Q15 23 11 18 Q2 26 -6 19 Q-17 16 -14 3Z',
  gradient(g, 1, -17, 26, 19, '#ff462e', '#e71a24'));
  shape(g, 'M-8 0 Q7 -19 31 -14 Q14 -10 3 2Z', lit('#ff6643', '#ffad68', pose.light));
  g.beginPath();
  for (const {x, y, rootX, rootY} of fan.slice(0, 3)) {
    const lift = -3.5;
    g.moveTo(mix(rootX, x, .66), mix(rootY, y, .66) + lift);
    g.quadraticCurveTo(mix(rootX, x, .79), mix(rootY, y, .79) + lift - 2, mix(rootX, x, .89), mix(rootY, y, .89) + lift);
  }
  g.lineWidth = 2.6;
  g.lineCap = 'round';
  g.strokeStyle = lit('#3281c6', '#93d7f0', pose.light);
  g.stroke();
  g.restore();
}

function toScene(pose, x, y) {
  const c = Math.cos(pose.lean);
  const s = Math.sin(pose.lean);
  return [426 + pose.drift + (x - 426) * c - (y - 655) * s,
    655 - pose.height + (x - 426) * s + (y - 655) * c];
}

function wingCoin(pose) {
  const x = 366 - (74 * Math.cos(pose.left) + 27 * Math.sin(pose.left));
  const y = 513 + 74 * Math.sin(pose.left) - 27 * Math.cos(pose.left);
  // The wing folds over the breast on the way down to the coin in red-sad.png.
  const fold = pose.loss ** 2;
  return [mix(x, 338, fold), mix(y, 523, fold)];
}

function gold(g, x, y, turn, tilt, flash) {
  g.save();
  g.translate(x, y);
  g.rotate(tilt);
  const face = Math.cos(turn);
  const w = 3.8 + 27 * Math.abs(face);
  oval(g, 2 * Math.sin(turn), 0, w + 2.8, 33, ink);
  oval(g, 2 * Math.sin(turn), 0, w + .8, 30, '#bd6b0d');
  oval(g, 0, 0, w, 30, gradient(g, -w, -24, w, 27, '#ffef83', '#f4a600'));
  oval(g, 0, 0, w * .77, 24.9, '#c5740f');
  oval(g, 0, 0, w * .70, 23.8, '#ffc317');
  g.beginPath();
  g.ellipse(0, 0, w * .88, 27, 0, -2.74, -.88);
  g.strokeStyle = '#fff3a7';
  g.lineWidth = 2;
  g.lineCap = 'round';
  g.stroke();
  g.beginPath();
  g.moveTo(-w * .57, -1);
  g.quadraticCurveTo(-w * .1, -18, w * .34, -22);
  g.quadraticCurveTo(w * .56, -19, w * .59, -13);
  g.quadraticCurveTo(w * .16, 2, -w * .53, 14);
  g.closePath();
  g.fillStyle = lit('#ffdd56', '#fff3b2', flash);
  g.fill();
  g.restore();
}

export function tossedCoin(t) {
  if (t <= release || t >= catchTime) return undefined;
  const u = (t - release) / (catchTime - release);
  const start = treasurerPose(release, false, false);
  const end = treasurerPose(catchTime, false, false);
  const [x0, y0] = toScene(start, ...wingCoin(start));
  const [x1, y1] = toScene(end, ...wingCoin(end));
  return {
    x: mix(x0, x1, u) - 46 * 4 * u * (1 - u),
    y: mix(y0, y1, u) - 310 * 4 * u * (1 - u),
    turn: tau * 2 * u,
    tilt: mix(-.22 + start.lean, -.22 + end.lean, u) + tau * u,
    flash: pulse(u, .3, .46, .52, .66),
  };
}

function drawFarWing(g, pose, coinInAir) {
  if (!coinInAir) {
    const carry = ease(pose.spread, .13, .57);
    const [x, y] = wingCoin(pose);
    gold(g, mix(x, 409, carry), mix(y, 625, carry), carry * .82, -.22, pose.light);
  }
  wing(g, pose, -1);
}

export function paintTreasurer(g, pose, coinInAir) {
  if (coinInAir) {
    const {x, y, turn, tilt, flash} = coinInAir;
    gold(g, x, y, turn, tilt, mix(.3, 1, flash));
    if (flash > 0) {
      g.save();
      g.translate(x + 23, y - 25);
      g.scale(flash, flash);
      shape(g, 'M0 -15 Q2 -2 12 0 Q2 2 0 15 Q-2 2 -12 0 Q-2 -2 0 -15Z', '#fff5c9');
      g.restore();
    }
  }

  g.save();
  g.translate(426 + pose.drift, 655 - pose.height);
  g.rotate(pose.lean);
  g.translate(-426, -655);
  const folded = pose.loss > .5;
  if (!folded) drawFarWing(g, pose, coinInAir);
  tail(g, pose.lag, pose.light);
  feet(g, pose.tuck, pose.lag);
  breast(g, pose.light);
  if (folded) drawFarWing(g, pose, coinInAir);
  head(g, pose);
  wing(g, pose, 1);
  g.restore();
}
