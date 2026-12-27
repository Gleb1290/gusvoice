import { RELEASE as off } from './soundtrack';
// Pose drawings in the coordinates of the approved 1672px deal frame.
// Each complete outline runs from the leading edge at the shoulder along the
// overlapping primary feathers and back up the trailing edge to the breast.
// Unlike a pivoted cutout, the shoulder does not follow the tips around.
const scaleArt = 0.536,
  artX = (x) => (x - 842) * scaleArt,
  artY = (y) => 241 + (y - 423) * scaleArt;
const TAU = Math.PI * 2,
  clamp = (x) => Math.min(1, Math.max(0, x)),
  ease = (x) => {
    x = clamp(x);
    return x * x * (3 - 2 * x);
  };
const pulse = (p, a, b, c) => (p < b ? ease((p - a) / (b - a)) : 1 - ease((p - b) / (c - b)));
const mixPose = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const resting = [
  775, 344, 704, 309, 592, 376, 569, 421, 561, 437, 581, 430, 548, 472, 577, 469, 612, 445, 595, 491, 628, 491, 662,
  450, 658, 481, 688, 476, 712, 437, 721, 460, 744, 442, 751, 415, 765, 429, 779, 409, 784, 385,
];
const tuck = [
  760, 329, 686, 306, 623, 371, 648, 425, 656, 443, 661, 425, 669, 472, 692, 472, 707, 435, 724, 484, 754, 464, 752,
  425, 774, 453, 799, 434, 789, 400, 809, 419, 822, 400, 808, 378, 799, 360, 783, 348, 772, 345,
];
const takeCard = [
  763, 336, 691, 315, 631, 367, 696, 427, 712, 441, 711, 429, 739, 463, 783, 465, 776, 442, 850, 470, 897, 437, 842,
  416, 899, 423, 906, 390, 845, 384, 877, 375, 854, 353, 815, 355, 793, 337, 773, 338, 755, 342,
];
const carry = [
  767, 330, 691, 315, 626, 374, 629, 441, 631, 459, 645, 446, 634, 483, 662, 499, 689, 456, 675, 519, 725, 502, 734,
  447, 743, 485, 778, 466, 771, 427, 786, 451, 803, 426, 797, 398, 792, 374, 782, 357, 775, 353,
];
const reachLeft = [
  771, 342, 700, 323, 589, 391, 573, 409, 562, 422, 583, 414, 538, 437, 509, 489, 563, 447, 488, 511, 505, 546, 608,
  466, 558, 529, 623, 513, 651, 450, 635, 497, 679, 480, 698, 428, 710, 431, 718, 400, 775, 373,
];
const reachNear = [
  771, 333, 688, 310, 607, 396, 600, 464, 598, 484, 614, 470, 590, 528, 629, 515, 658, 476, 624, 556, 689, 543, 714,
  468, 712, 518, 752, 509, 763, 449, 771, 485, 798, 461, 792, 415, 793, 396, 783, 378, 777, 373,
];
const reachRight = [
  745, 329, 675, 310, 616, 390, 703, 467, 718, 480, 730, 476, 777, 514, 805, 499, 785, 474, 867, 516, 890, 479, 834,
  451, 889, 469, 897, 439, 845, 422, 881, 421, 862, 399, 823, 394, 797, 379, 791, 361, 769, 353,
];
const showBank = [
  769, 338, 668, 321, 580, 481, 602, 559, 605, 572, 616, 558, 596, 617, 639, 619, 649, 566, 610, 663, 681, 665, 705,
  568, 706, 610, 747, 589, 750, 532, 763, 559, 798, 517, 787, 470, 785, 416, 780, 385, 772, 377,
];
const hover = [
  768, 334, 693, 306, 588, 351, 569, 393, 559, 406, 580, 403, 544, 447, 577, 442, 612, 420, 591, 464, 628, 462, 658,
  423, 658, 454, 688, 452, 711, 414, 722, 431, 744, 422, 752, 397, 767, 405, 778, 390, 783, 373,
];
// Cubic Hermite spacing. Interior tangents are limited by the two adjacent
// secants, so a bent joint eases around its extremum without a disconnected tip.
function poseAt(keys, t) {
  let i = 0;
  while (i + 2 < keys.length && t > keys[i + 1][0]) i++;
  const a = keys[i],
    b = keys[i + 1],
    h = b[0] - a[0],
    z = clamp((t - a[0]) / h);
  const before = keys[i - 1],
    after = keys[i + 2];
  const slope = (l, r) => (l * r > 0 ? (2 * l * r) / (l + r) : 0);
  return a[1].map((x, k) => {
    const y = b[1][k],
      v = (y - x) / h;
    const m = before ? h * slope((x - before[1][k]) / (a[0] - before[0]), v) : 0;
    const n = after ? h * slope(v, (after[1][k] - y) / (after[0] - b[0])) : 0;
    return x + (y - x) * z * z * (3 - 2 * z) + z * (1 - z) * ((1 - z) * m - z * n);
  });
}
function addPose(a, x, y) {
  return a.map((v, i) => v + (i % 2 ? y : x));
}
function tipOf(v) {
  // Cubic low point of the long third primary. This point rides the card.
  const z = 0.5,
    q = 1 - z;
  return [0, 1].map(
    (i) => q ** 3 * v[16 + i] + 3 * q * q * z * v[18 + i] + 3 * q * z * z * v[20 + i] + z ** 3 * v[22 + i],
  );
}
function activeStroke(e) {
  if (e.type === 'burn') return 0.93;
  if (e.type === 'board') return e.s.board === 0 ? 0.48 : e.s.board === 3 ? -0.1 : -0.38;
  return [0.1, 0.99, 0.86, -0.76, -0.88, -0.25][e.who] || 0;
}
const isThrow = (e) => ['deal', 'burn', 'board'].includes(e.type);
function poseSequence(e) {
  const dir = activeStroke(e),
    l = Math.abs(dir);
  const cross = Math.max(0, -dir);
  const target = mixPose(reachNear, dir >= 0 ? reachLeft : reachRight, l);
  // Across the breast, build momentum before the little outward push.
  // Most displacement comes from extending the primaries. Keep the root fixed.
  for (let i = 4; i < 38; i += 2) {
    const t = i <= 6 ? 0.12 : i <= 10 ? 0.3 : i <= 16 ? 0.76 : i <= 31 ? 1 : 0.5;
    target[i] += cross * t * 58;
    target[i + 1] += cross * t * 15;
  }
  const nearYaw = e.type === 'deal' && e.j ? 9 : 0;
  const ready = addPose(tuck, 0, -12);
  const kick = addPose(target, -dir * 13, -3 - 15 * l);
  const glide = addPose(mixPose(carry, target, 0.58), -dir * 5, -20);
  const entry = addPose(takeCard, -19, -10);
  const pull = addPose(mixPose(mixPose(takeCard, target, 0.26), carry, 0.73 * cross), 5, 7 + nearYaw * 0.35);
  for (let i = 10; i < 38; i += 2) {
    const lag = Math.sin(((i - 8) * Math.PI) / 31);
    // Tip drag on the pull, spring open just after release, fold on recovery.
    pull[i + 1] -= lag * 8;
    kick[i] -= lag * dir * 13;
    kick[i + 1] += lag * 11;
    glide[i + 1] += lag * 13;
  }

  const last = e.type === 'deal' && (e.lastDeal ?? (e.who === 5 && e.j === 1));
  const start = e.type === 'burn' ? resting : ready;
  const finish = e.type === 'board' || last ? resting : ready;
  return [
    [0, start],
    [0.135, entry],
    [0.195, takeCard],
    [0.314, pull],
    [0.52, target],
    [0.625, kick],
    [0.772, glide],
    [1, finish],
  ];
}
function leftPose(e, p) {
  if (isThrow(e)) return poseAt(poseSequence(e), p);
  const ready = addPose(tuck, 0, -12);
  switch (e.type) {
    case 'shuffle':
      return poseAt(
        [
          [0, resting],
          [0.09, hover],
          [0.23, takeCard],
          [0.4, addPose(carry, -12, -54)],
          [0.51, addPose(carry, -32, -21)],
          [0.65, addPose(carry, -22, -55)],
          [0.81, takeCard],
          [0.94, addPose(tuck, 0, -15)],
          [1, resting],
        ],
        p,
      );
    case 'bet':
      if (e.s.stage === 'Блайнды' && e.who === 1)
        return poseAt(
          [
            [0, resting],
            [0.46, hover],
            [1, ready],
          ],
          p,
        );
      break;
    case 'point':
      return poseAt(
        [
          [0, resting],
          [0.14, hover],
          [0.36, addPose(reachLeft, 18, -7)],
          [0.57, mixPose(reachLeft, reachNear, 0.63)],
          [0.73, addPose(reachNear, 7, -4)],
          [1, resting],
        ],
        p,
      );
    case 'fee':
      return poseAt(
        [
          [0, resting],
          [0.125, addPose(showBank, -8, -19)],
          [0.31, addPose(carry, 14, 6)],
          [0.54, addPose(takeCard, 18, -16)],
          [0.77, tuck],
          [1, resting],
        ],
        p,
      );
    case 'award':
      return poseAt(
        [
          [0, resting],
          [0.074, hover],
          [0.225, showBank],
          [0.325, addPose(mixPose(showBank, reachLeft, 0.39), -30, 22)],
          [0.49, addPose(reachLeft, -14, 2)],
          [0.78, hover],
          [1, resting],
        ],
        p,
      );
    case 'check':
      return poseAt(
        [
          [0, resting],
          [0.25, addPose(resting, 4, -10)],
          [0.41, addPose(resting, 4, 4)],
          [0.65, addPose(resting, 0, -5)],
          [1, resting],
        ],
        p,
      );
    case 'reveal':
      return poseAt(
        [
          [0, resting],
          [0.26, hover],
          [0.58, addPose(reachLeft, 22, -11)],
          [1, resting],
        ],
        p,
      );
    case 'fold':
      return mixPose(resting, hover, 0.39 * pulse(p, 0.07, 0.45, 0.96));
    case 'think':
      return mixPose(resting, tuck, 0.18 * pulse(p, 0, 0.4, 1));
  }
  return resting;
}
const deckHome = [983, 413, -0.018],
  deckAtHand = [916, 412, 0.025];
function deckPose(e, p) {
  const first = e.type === 'bet' && e.s.stage === 'Блайнды' && e.who === 1;
  if (first)
    return poseAt(
      [
        [0, deckHome],
        [0.35, [990, 409, 0.004]],
        [0.92, deckAtHand],
        [1, deckAtHand],
      ],
      p,
    );
  if (e.type === 'shuffle')
    return poseAt(
      [
        [0, deckHome],
        [0.22, [925, 419, 0.015]],
        [0.43, [953, 401, 0.09]],
        [0.53, [949, 421, 0.006]],
        [0.68, [950, 397, 0.08]],
        [0.82, [942, 416, 0.01]],
        [1, deckHome],
      ],
      p,
    );
  if (!isThrow(e)) return deckHome;
  const start = e.type === 'burn' ? deckHome : deckAtHand;
  const end =
    (e.type === 'deal' && !(e.lastDeal ?? (e.who === 5 && e.j === 1))) || e.type === 'burn' ? deckAtHand : deckHome;
  return poseAt(
    [
      [0, start],
      [0.18, [907, 415, -0.018]],
      [0.39, [931, 405, 0.04]],
      [0.72, [916, 412, 0.025]],
      [1, end],
    ],
    p,
  );
}
function releasePoint(e, p) {
  const dir = activeStroke(e),
    deck = deckPose(e, p),
    tip = tipOf(leftPose(e, p));
  const z = ease((p - 0.12) / 0.184);
  const a = [deck[0], deck[1], deck[2]],
    b = [tip[0] - dir * 31, tip[1] + 25, -0.35 * dir * ease((p - 0.2) / 0.3) - 0.055];
  return mixPose(a, b, z);
}

function cast(viewport, e, j = 0) {
  const a = releasePoint(e, off),
    b = releasePoint(e, off - 0.021),
    u = viewport.u;
  return {
    x: viewport.w / 2 + u * artX(a[0] + 7 * j),
    y: u * artY(a[1] - 3 * j),
    w: 142 * scaleArt * u,
    h: 96 * scaleArt * u,
    vx: ((a[0] - b[0]) * scaleArt * u) / 0.021,
    vy: ((a[1] - b[1]) * scaleArt * u) / 0.021,
    rad: a[2] + j * 0.062,
  };
}
// Animation is timed in real milliseconds. Pose keys for the sampler are relative
// to the actual recipient so the gaze anticipates the next cast rather than
// returning to the centre between two seats.
function actor(e, p, t, quiet) {
  const seats = [-0.14, -0.96, -0.73, 0.63, 0.95, 0.26];
  let look = 0,
    down = 0,
    nod = 0,
    cheer = 0,
    lean = 0;
  const type = e.type;
  if (type === 'deal') {
    const n = e.ordinal ?? e.j * 6 + e.who,
      dir = seats[e.who];
    const prev = n ? seats[e.prevSeat ?? (n + 5) % 6] : -dir,
      next = (e.lastDeal ?? n === 11) ? -dir : seats[e.nextSeat ?? (n + 1) % 6];
    look = poseAt(
      [
        [0, [(dir + prev) / 2]],
        [0.32, [dir]],
        [0.67, [dir]],
        [1, [(next + dir) / 2]],
      ],
      p,
    )[0];
    down =
      (n === 0 ? ease(p / 0.4) : (e.lastDeal ?? n === 11) ? 1 - ease((p - 0.5) / 0.5) : 1) *
      (0.68 + 0.12 * Math.sin(TAU * p));
    lean = look * 9;
    nod = 0.17 * pulse(p, 0.15, 0.44, 0.9);
  } else {
    const side = seats[e.who] || 0;
    look = side * pulse(p, 0.02, 0.37, 0.98);
    if (type === 'shuffle') {
      look = 0.46 * Math.sin(TAU * (p + 0.15)) * Math.sin(Math.PI * p);
      down = pulse(p, 0, 0.4, 1);
      nod = 0.53 * pulse(p, 0.58, 0.82, 1);
    }
    if (type === 'burn') down = ease(p);
    if (type === 'board') {
      down = 1 - ease((p - 0.53) / 0.47);
      look = -activeStroke(e) * pulse(p, 0, 0.54, 1) * 0.52;
    }
    if (type === 'point') {
      look = poseAt(
        [
          [0, [0]],
          [0.32, [-0.76]],
          [0.72, [0.1]],
          [1, [0]],
        ],
        p,
      )[0];
      down = pulse(p, 0.02, 0.43, 0.97);
      cheer = pulse(p, 0.23, 0.55, 0.95);
    }
    if (type === 'peek' || type === 'check' || type === 'reveal' || type === 'award') nod = pulse(p, 0.04, 0.39, 0.87);
    if (type === 'fee') {
      look = -0.63 * pulse(p, 0, 0.37, 1);
      down = pulse(p, 0, 0.4, 1);
    }
    if (type === 'award') {
      look = -0.47 * pulse(p, 0.01, 0.25, 0.96);
      cheer = pulse(p, 0.23, 0.61, 1);
    }
    lean = look * 12;
  }
  const blink = quiet
    ? 0
    : Math.max(
        ...[2330, 5490, 9140, 12800, 14900, 19020, 24100, 26970, 31020, 33990, 37730, 40780, 44400].map((at) =>
          pulse(t % 49000, at, at + 77, at + 171),
        ),
      );
  const breath = quiet ? 0 : Math.sin(t * 0.00203) * 2.65 + 0.65 * Math.sin(t * 0.00388);
  const tilt = 0.054 * look - 0.032 * down - 0.047 * nod + 0.027 * cheer;
  return {
    look,
    nod,
    down,
    blink,
    lean,
    tilt,
    breath,
    cheer,
    dx: lean + look * 6,
    dy: breath + down * 9 + nod * 12 - cheer * 4,
    plume: 0.045 * Math.sin(t * 0.0037) + 0.095 * nod - 0.065 * look,
  };
}
function captainPortrait(pt, a, v) {
  const { g, fill, oval, grad, ink } = pt;
  const { dx, dy, tilt, breath, nod, down, look, blink, cheer, plume } = a;
  // Shoulder and neck contour meets the underside of the head, behind the rail.
  g.save();
  g.beginPath();
  g.rect(545, 0, 600, 424);
  g.clip();
  const topL = 806 + dx,
    topR = 915 + dx,
    neckY = 249 + dy;
  const rootX = v[0] - 38,
    rootY = v[1] + 13;
  const neck =
    'M' +
    rootX +
    ' ' +
    rootY +
    ' C' +
    (rootX + 43) +
    ' ' +
    (rootY - 18) +
    ' ' +
    (842 + dx) +
    ' 319 ' +
    topL +
    ' ' +
    neckY;
  const body = neck + ' L' + topR + ' ' + neckY + ' Q' + (863 + dx) + ' 308 939 330 Q1022 337 1030 428L708 430Z';
  fill(body, grad(766, 288, 929, 432, '#fff0c8', '#fff3df', '#fff5e0', '#f4e3d8', '#c9cce6'), ink, 6);
  g.save();
  g.translate(1, 2.1);
  fill(neck, null, '#ffb25d', 2.8);
  g.restore();
  g.clip(new Path2D(body));

  fill('M727 368L799 343L776 386L809 360L781 423L715 426M916 345L952 379L935 370L969 417L945 419', '#a8b8d95c');
  fill(
    'M' +
      (798 + dx) +
      ' ' +
      (253 + dy) +
      ' Q' +
      (872 + dx) +
      ' ' +
      (244 + dy) +
      ' ' +
      (894 + dx) +
      ' ' +
      (275 + dy) +
      ' Q' +
      (859 + dx) +
      ' ' +
      (256 + dy) +
      ' ' +
      (803 + dx) +
      ' ' +
      (310 + dy) +
      ' Q' +
      (831 + dx) +
      ' ' +
      (278 + dy) +
      ' ' +
      (798 + dx) +
      ' ' +
      (253 + dy),
    '#6874ae28',
  );
  g.restore();
  g.save();
  g.translate(850 + dx, 257 + dy);
  g.rotate(tilt);
  g.translate(-850, -257);
  fill(
    'M811 269 C773 261 732 231 764 193 C751 129 790 76 849 75 C914 75 948 119 948 171 C998 202 969 238 919 258 Q896 267 897 280',
    grad(798, 93, 853, 266, '#bcc2df', '#fff2dd', '#fffaec', '#fff3e1', '#efdfd6'),
    ink,
    6.6,
  );
  fill('M764 198 Q741 249 816 267', null, '#ffbc5a', 3.4);
  fill('M948 176Q993 219 931 249', null, '#81ddfa', 3.2);
  fill('M774 169Q850 97 938 150 Q925 97 871 96Q796 83 768 153Z', '#26335f28');
  fill('M809 263 C839 265 852 255 833 293 Q821 312 808 315 Q830 273 809 263', '#d6d9e7');
  g.save();
  g.translate(look * 14, down * 6 + nod * 2);
  oval(798, 225, 17.4, 13.2, grad(786, 213, 813, 236, '#ffaf93', '#ffc9b3'));
  oval(941, 208, 15.2, 12.8, '#ffbc9f');
  fill(
    'M799 172Q812 ' + (141 - 5 * cheer) + ' 834 165Q815 156 799 172M898 142Q906 116 924 139Q907 130 898 142',
    ink,
    ink,
    2.4,
  );
  const gx = 822 + look * 5.2,
    gy = 192 + down * 5,
    op = 1 - blink;
  if (op > 0.11) {
    oval(
      gx,
      gy + 4 * blink,
      16.3,
      19.5 * op,
      grad(gx, gy - 19, gx, gy + 20, '#030921', '#091639', '#203560'),
      ink,
      1.2,
    );
    if (op > 0.3) {
      oval(gx - 3, gy - 7 * op, 5, 5 * op, '#fffcef');
      oval(gx + 7, gy + 10 * op, 2, 2 * op, '#739ac6');
    }
    fill('M' + (gx - 11) + ' ' + (gy + 17 * op) + 'q11 -4 23 0l-3 5h-17Z', '#fff2e2');
  } else fill('M805 193Q819 207 838 192', null, ink, 5.4);
  fill('M797 95L912 166', null, '#050d28', 9.2);
  fill('M804 99L908 163', null, '#354064', 2);
  fill(
    'M892 152Q916 148 945 166 C950 207 902 214 893 178 Q890 169 892 152Z',
    grad(901, 158, 938, 202, '#253764', '#18264d', '#101a3c'),
    ink,
    5.8,
  );
  fill('M898 156Q922 157 940 167', null, '#41517a', 2);
  g.save();
  g.translate(look * 8, down * 1.6);
  const jaw = 244 + cheer * 7 - 4 * down;
  fill('M845 218Q861 ' + (jaw + 3) + ' 878 ' + jaw + 'Q895 ' + (jaw + 6) + ' 907 214Z', '#76200f', '#6b1c08', 5);
  fill('M853 217Q878 243 893 220', '#330c11');
  fill('M863 230Q881 225 888 ' + (jaw - 3) + 'Q876 ' + (jaw + 5) + ' 863 230', '#ff7750');
  fill(
    'M845 213 C861 211 865 189 879 190 C889 189 895 203 912 205 Q924 212 908 218 C890 220 881 229 854 222 Q840 220 845 213Z',
    grad(874, 188, 880, 225, '#ffc540', '#ffa324', '#ff8415'),
    '#771905',
    4.6,
  );
  fill('M860 208 Q878 180 893 201', null, '#ffcc59', 2.9);
  oval(880, 204, 3.2, 2.4, '#792304');
  g.restore();
  g.restore();
  // Feather and dark crown, then curled brim and a worn line of gold braid.
  g.translate(0, -13 - down * 2);
  g.save();
  g.translate(746, 104);
  g.rotate(plume);
  g.translate(-746, -104);
  fill(
    'M727 122 Q670 121 694 89 C655 75 679 44 711 58 C686 4 745 5 777 60L746 120Z',
    grad(719, 28, 743, 106, '#fff8e9', '#fff8e9', '#e2e4ef', '#d1d2e2'),
    ink,
    6,
  );
  fill(
    'M710 59Q741 69 755 92 Q735 54 707 48 M689 89Q722 97 739 111 Q718 85 691 82M694 110Q723 103 731 115L698 119',
    '#b6bedf',
  );
  g.restore();
  fill('M718 143 Q736 66 805 44 L932 79 L955 157Z', grad(750, 49, 771, 136, '#283e73', '#101c43'), ink, 6);
  const hat =
    'M682 132C753 135 786 16 851 17C909 12 918 91 987 75C1016 80 1015 136 943 164 C930 111 895 111 852 120C793 132 755 163 763 198C708 201 668 171 682 132Z';
  fill(hat, grad(832, 20, 864, 184, '#314879', '#253a70', '#1d315d', '#101c40', '#080f29'), ink, 8);
  fill(
    'M683 136C761 134 789 23 851 22C910 18 928 99 987 81Q1015 83 980 134Q995 96 984 93C920 108 900 29 852 35C803 31 764 148 698 144 Q687 169 720 188 Q673 169 683 136Z',
    grad(751, 30, 817, 161, '#ffdc64', '#ffc41a', '#ffab00', '#eb7903'),
  );
  fill('M689 135C751 131 789 21 851 23C899 21 929 97 987 81', null, '#ffe79d', 2.8);
  fill('M765 169C806 120 867 104 915 120', null, '#425681', 3.5);
  fill('M890 44Q934 77 958 77', null, '#65c8ff', 2.4);
  g.save();
  g.translate(858, 66);
  g.rotate(-0.07);
  for (const d of [1, -1]) {
    g.save();
    g.scale(d, 1);
    fill('M-21 14L21 37', null, '#fff7e7', 5.7);
    for (const [x, y] of [
      [-22, 16],
      [-20, 11],
      [21, 40],
      [24, 35],
    ])
      oval(x, y, 4.1, 4.1, '#fff7e7');
    g.restore();
  }
  oval(0, -1, 16, 15.3, '#fff7ec');
  fill('M-9 5H9V16H-9Z', '#fff7ec');
  oval(-6, 1, 4.6, 4.8, ink);
  oval(6, 1, 4.6, 4.8, ink);
  oval(0, 8, 2.3, 2, ink);
  fill('M-4 14V17M3 14V17', null, ink, 2.5);
  g.restore();
  g.restore();
}

export { cast, artX, artY, clamp, ease };
const blend = (a, b, q) => a + (b - a) * q;
export function makeCaptain(root) {
  const cardPaint = root.ownerDocument.createElement('canvas');
  function studio(g) {
    const ink = '#050e2c';
    function grad(x, y, X, Y, ...stops) {
      const c = g.createLinearGradient(x, y, X, Y);
      stops.forEach((s, i) => c.addColorStop(i / (stops.length - 1), s));
      return c;
    }
    function fill(path, c, b, w = 2.7) {
      const q = typeof path === 'string' ? new Path2D(path) : path;
      if (c) {
        g.fillStyle = c;
        g.fill(q);
      }
      if (b) {
        g.strokeStyle = b;
        g.lineWidth = w;
        g.stroke(q);
      }
    }
    function oval(x, y, w, h, c, b, l) {
      const q = new Path2D();
      q.ellipse(x, y, w, h, 0, 0, TAU);
      fill(q, c, b, l);
    }
    function soft(x, y, w, h, r, c, b, d) {
      const q = new Path2D();
      q.roundRect(x, y, w, h, r);
      fill(q, c, b, d);
    }
    return { g, grad, fill, oval, soft, ink };
  }
  function drawBack() {
    const c = cardPaint;
    c.width = 426;
    c.height = 600;
    const g = c.getContext('2d'),
      { fill, grad, oval, soft, ink } = studio(g);
    g.scale(3, 3);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    soft(2, 2, 138, 196, 11, '#fff1c8', ink, 4);
    soft(7, 7, 128, 186, 8, grad(10, 12, 134, 179, '#243970', '#091839', '#152c55'), ink, 1.8);
    soft(13, 13, 116, 174, 6, null, '#ffc34a', 3.3);
    soft(18, 18, 106, 164, 5, null, '#c27a26', 1.5);
    g.translate(71, 100);
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        g.save();
        g.scale(j ? 1 : -1, 1);
        fill(
          'M-54 -64Q-35 -65 -36 -83M-52 -49Q-46 -71 -33 -73 Q-22 -80 -22 -72 Q-24 -66 -28 -71M-45 -34Q-52 -25 -46 -20',
          null,
          '#fabc35',
          4,
        );
        fill('M0 -71C-2 -59 -22 -62 -15 -73 Q-9 -63 0 -71M-10 -52L0 -66L0 -48Z', '#f3ac29');
        oval(-44, -72, 3, 3, '#ffb627');
        g.restore();
      }
      g.rotate(Math.PI);
    }
    oval(0, 0, 31, 31, '#0d2147', '#f2af38', 2);
    fill('M0 -8V19M-13 -6L13 -6M-21 0Q-16 13 0 19Q16 13 21 0M-22 8L-21 0L-13 3M22 8L21 0L13 3', null, '#ffbe3d', 4);
    oval(0, -15, 6, 6, null, '#ffbe3d', 4);
    root.host.style.setProperty('--coat', 'url("' + c.toDataURL() + '")');
  }
  drawBack();
  function packet(pt, x, y, rad, depth = 0) {
    const { g, ink, oval, fill, soft, grad } = pt;
    g.save();
    g.translate(x, y);
    g.scale(1, 0.48);
    g.rotate(rad);
    if (depth) {
      soft(-73, -98 + depth * 1.95, 143, 201, 16, '#111531', ink, 4);
      for (let k = depth; k > 0; k -= 3)
        soft(
          -70,
          -99 + k * 2,
          140,
          200,
          12,
          grad(-67, 93, 66, 79, '#eeaa5c', '#fff2c2', '#f8ce92', '#ac6841'),
          '#70442d',
          1.55,
        );
    }
    g.drawImage(cardPaint, -71, -100, 142, 200);
    g.restore();
  }
  function hold(pt, a, deck, e, p, press) {
    const { g, ink, fill, oval, grad } = pt;
    const dx = deck[0] - 983 - press * 8,
      dy = deck[1] - 413 - press * 5;
    const slide = e.type === 'shuffle' ? pulse(p, 0.24, 0.45, 0.69) : 0;
    g.save();
    g.translate(dx, dy + 8 * slide);
    const squeeze = press * 0.055;
    g.translate(1033, 312);
    g.rotate(-0.048 * press - 0.05 * slide);
    g.scale(1 - squeeze * 0.64, 1 + squeeze);
    g.translate(-1033, -312);
    // The far wing cups the deck. Foreshortened primaries turn over the edge,
    // with the tips tucked under the leading feather, never spread like digits.
    const rim = 'M939 364 C956 311 1013 286 1066 321 C1105 345 1124 405 1086 419';
    const skin =
      rim +
      ' C1064 426 1067 406 1087 373 C1069 410 1035 421 1056 361 C1021 421 988 399 1028 346 C973 428 945 407 988 343 C952 401 925 404 939 364Z';
    g.save();
    g.translate(0, 7);
    fill(skin, '#162345', ink, 5.3);
    g.restore();
    fill(skin, grad(1001, 314, 1026, 410, '#fff4db', '#fff5e8', '#e7e8f7', '#bec8e3'), ink, 4.4);
    g.save();
    g.clip(new Path2D(skin));
    fill(
      'M936 341Q930 392 976 352L1004 324 Q982 347 980 374 Q1002 365 1028 348 Q1009 376 1024 380 Q1042 380 1059 357Q1044 398 1088 372Q1070 425 1110 382L1112 429H929Z',
      '#91a3cf36',
    );
    fill(
      'M941 343C965 305 1056 287 1094 360Q1083 386 1081 352Q1054 389 1060 346Q1016 388 1033 337Q973 386 992 328Q940 376 941 343',
      '#fff6e6',
    );
    g.save();
    g.translate(0, 4);
    fill(rim, null, '#52d3ff', 5);
    g.restore();
    g.restore();
    g.restore();
  }
  function wingShape(v, offset) {
    const q = new Path2D();
    q.moveTo(v[0], v[1]);
    q.bezierCurveTo(v[2], v[3], v[4], v[5] + offset, v[6], v[7] + offset);
    q.quadraticCurveTo(v[8], v[9] + offset, v[10], v[11] + offset * 0.48);
    for (let i = 12; i <= 30; i += 6)
      q.bezierCurveTo(v[i], v[i + 1] + offset, v[i + 2], v[i + 3] + offset, v[i + 4], v[i + 5] + offset * 0.58);
    q.bezierCurveTo(v[36], v[37] + offset * 0.44, v[38], v[39], v[40], v[41]);
    return q;
  }
  function dealingWing(pt, v, a) {
    const { g, ink, fill, grad, oval } = pt;
    const tip = tipOf(v);
    const under = wingShape(v, 8),
      skin = wingShape(v, 0);
    fill(under, '#172648', ink, 5.4);
    const axis = grad(v[0], v[1] - 4, tip[0], tip[1] + 13, '#ffefd8', '#fff5e0', '#fff7e8', '#e5e6f4', '#c8cfe4');
    fill(skin, axis, ink, 4.3);
    // One feathered shoulder across the breast. The dark key line tapers away
    // at the root rather than leaving a visible attachment or loose joint.
    const [ax, ay] = v,
      ex = v[40],
      ey = v[41];
    const bridge = new Path2D();
    if (ey - ay > 12) {
      bridge.moveTo(ax - 12, ay + 3);
      bridge.quadraticCurveTo(ax, ay - 1, ax + 8, ay + 3);
      bridge.quadraticCurveTo(ax + 11, ay + 8, ax + 29, ay + 3);
      bridge.quadraticCurveTo(ex + 8, ey - 7, ex - 7, ey + 1);
      bridge.lineTo(ax - 14, ay + 8);
      fill(bridge, grad(ax - 6, ay + 1, ax + 26, ay + 16, '#fff0d9', '#fff1db', '#fff3df'));
    }
    g.save();
    g.clip(skin);
    for (let i = 10; i < 36; i += 6) {
      const x = v[i],
        y = v[i + 1],
        dx = v[0] - x,
        dy = v[1] - y;
      const shiftX = dx * 0.23,
        shiftY = dy * 0.31;
      const q = new Path2D();
      q.moveTo(x, y);
      q.quadraticCurveTo(x + shiftX * 0.27, y + shiftY * 0.63, x + shiftX, y + shiftY);
      q.quadraticCurveTo(x + shiftX * 0.45 + 4, y + shiftY * 0.1, x + 7, y + 6);
      fill(q, grad(x, y, x + shiftX, y + shiftY, '#758bc275', '#b3c2e144', '#bcc1ee05'));
    }
    const lit = new Path2D();
    lit.moveTo(v[0], v[1] + 4);
    lit.bezierCurveTo(v[2], v[3] + 3, v[4] + 3, v[5] + 2, v[6] + 4, v[7]);
    fill(lit, null, '#ffba43', 3.65);
    const gleam = new Path2D();
    gleam.moveTo(v[0] - 3, v[1] + 8);
    gleam.bezierCurveTo(v[2], v[3] + 5, v[4] + 3, v[5] + 6, v[6] + 10, v[7] - 3);
    fill(gleam, null, '#fffae7', 4);
    g.restore();
  }
  function drawCaptain(e, p, t, still) {
    const canvas = root.getElementById('cap'),
      g = canvas.getContext('2d'),
      U = canvas.width / 460;
    g.setTransform(U, 0, 0, U, 230 * U, 0);
    g.clearRect(-230, 0, 460, 370);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.imageSmoothingQuality = 'high';
    g.translate(0, 241);
    g.scale(scaleArt, scaleArt);
    g.translate(-842, -423);
    if (still) {
      e = { type: 'rest', who: -1 };
      p = 0.5;
      t = 0;
    }
    const a = actor(e, p, t, still);
    const pt = studio(g),
      { fill, soft, oval, grad, ink } = pt;
    const deck = deckPose(e, p),
      [x, y, r] = deck;
    const left = leftPose(e, p);
    const v = left.slice();
    if (e.type === 'shuffle') {
      const lift = pulse(p, 0.25, 0.405, 0.535) + pulse(p, 0.54, 0.643, 0.773);
      for (const [i, n] of [
        [0, 33],
        [2, 9],
        [38, 16],
        [40, 30],
      ])
        v[i + 1] += lift * n;
    }
    // Quiet movement continues between actions. Tips slide only on a deliberate gesture.
    if (!isThrow(e) && e.type !== 'shuffle' && e.type !== 'award' && e.type !== 'fee') {
      const rest = e.type === 'rest' ? 0 : 0.5 - 0.5 * Math.cos(p * TAU);
      for (let n = 4; n < 38; n += 2) {
        const offset = rest * Math.sin(t * 0.0047 - n * 0.06);
        v[n] += offset * 1.6;
        v[n + 1] += offset * 2.1;
      }
    }
    for (const n of [0, 2, 38, 40]) {
      v[n] += a.lean * 0.4;
      v[n + 1] += a.breath * 0.6;
    }
    captainPortrait(pt, a, v);
    const tip = tipOf(v);
    const contact = isThrow(e) ? pulse(p, 0.03, 0.19, 0.56) : 0;
    soft(1097, 427, 98, 24, 10, grad(1100, 426, 1100, 454, '#fff9aa', '#f1a428', '#6b2613'), ink, 3.2);
    soft(1106, 433, 79, 10, 4, '#1a1025', '#ffda7c', 2);
    for (const q of [1102, 1190]) oval(q, 438, 2.4, 2.4, '#f6ce5f');
    oval(x + 10, y + 65, 95, 24, '#02091c66');
    oval(x + 9, y + 68, 78, 15, '#03071b80');
    if (e.type === 'shuffle') {
      // Lift a real packet. Its centre rides just under the primary until
      // both stacks coincide again. The lower stack shrinks as it separates.
      const z = ease((p - 0.18) / 0.125) * (1 - ease((p - 0.728) / 0.1));
      const a = blend(x, tip[0] + 38, z),
        b = blend(y, tip[1] + 10, z);
      packet(pt, x, y + 11 * z, r, 29 - 11 * z);
      g.save();
      g.globalAlpha = z;
      oval(a + 7, y + 50, 76, 15, '#0d122244');
      g.restore();
      packet(pt, a, b, r - 0.092 * z, 11);
    } else packet(pt, x, y, r, 29);
    if (isThrow(e) && p < off) {
      const [cx, cy, rad] = releasePoint(e, p);

      if (p > 0.12) {
        g.save();
        g.globalAlpha = ease((p - 0.12) / 0.2) * (1 - ease((p - 0.38) / 0.098));
        oval(cx + 7, cy + 47, 63, 12, '#080e202e');
        g.restore();
        const n = e.type === 'board' ? e.n : 1;
        for (let i = n - 1; i >= 0; i--) packet(pt, cx + 7 * i, cy - 3 * i, rad + 0.062 * i, 0);
      }
    }
    const sh = 0.12 + 0.62 * ease((tip[1] - 420) / 78);
    g.save();
    g.globalAlpha = sh;
    oval(tip[0] + 36, Math.min(641, Math.max(435, tip[1] + 18)), 78, 17, '#01132455');
    oval(x + 21, y + 9, 69, 11, '#070d2440');
    g.restore();
    const fg = root.getElementById('wingTop').getContext('2d');
    fg.resetTransform();
    fg.clearRect(0, 0, canvas.width, canvas.height);
    fg.setTransform(g.getTransform());
    fg.lineCap = 'round';
    fg.lineJoin = 'round';
    const top = studio(fg);
    hold(top, a, deck, e, p, contact);
    dealingWing(top, v, a);
  }

  return drawCaptain;
}
