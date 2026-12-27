import { makeCaptain, artX, artY, clamp, ease, cast } from './captain';
import { names, pairs, cards, suitNames, filmMoves, limits, choices, story, moment } from './training';
import { RELEASE as off, soundtrack, crossed } from './soundtrack';
import { pokerMixer } from './pokerMixer';
import { mountHandGuide } from './handGuide';
import { visibleHand } from './handRanks';
import head from '../../assets/mascot/head.png';
import red from '../../assets/launch/boom/red-hello.png';
import sleepy from '../../assets/mascot/head-sleepy.png';
import judge from '../../assets/launch/boom/judge-hello.png';
import hostBird from '../../assets/launch/boom/host-hello.png';
import mini from '../../assets/mascot/mini.png';

const avatars = [head, hostBird, sleepy, judge, mini, red];

// One instance per open training table. Only local, pre-scripted names, labels and
// card strings enter the SVG/HTML templates, never player-supplied content.
export function mountTable(root, initialWindow) {
  let host = initialWindow,
    frame = 0,
    hits = [];
  const audio = pokerMixer();
  const $ = (id) => root.getElementById(id);
  const drawCaptain = makeCaptain(root);
  const markHand = mountHandGuide(root);
  const format = (n) => n.toLocaleString('ru-RU');
  const txt = (id, val) => {
    const a = $(id);
    if (a.textContent !== String(val)) a.textContent = val;
  };
  const fmt = (n) => ($('bb').checked ? format(n / 10) + ' ББ' : format(n));
  function face(c, extra = '') {
    const r = c.slice(0, -1),
      [sign, col, word] = suitNames[c.slice(-1)];
    return (
      '<div class="card ' +
      extra +
      ' ' +
      col +
      '" aria-label="' +
      r +
      ' ' +
      word +
      '"><span>' +
      r +
      '</span><span class="suitSmall">' +
      sign +
      '</span><span class="suit">' +
      sign +
      '</span></div>'
    );
  }
  function back(cls = '') {
    return '<div class="card backface ' + cls + '" aria-label="Закрытая карта"></div>';
  }
  function chips(value, travel = false) {
    const options = [
      [100, '#3b478c', '#131b54'],
      [25, '#0e8d75', '#044134'],
      [10, '#387ed0', '#192d5a'],
      [5, '#da4826', '#641c0e'],
      [1, '#efa621', '#9a4f0e'],
    ];
    let html = '',
      i = 0;
    for (const [v, c, edge] of options) {
      let n = Math.floor(value / v);
      value %= v;
      while (n > 0 && i < (travel ? 3 : 4)) {
        html +=
          '<i class="' +
          (n > 1 ? 'high' : '') +
          '" style="--chip:' +
          c +
          ';--edgeChip:' +
          edge +
          '"><em>' +
          v +
          '</em></i>';
        i++;
        n -= 4;
      }
    }
    return html;
  }
  function seat(e, i) {
    const s = e.s,
      out = s.out[i],
      chosen = !out && ((e.who === i && e.type !== 'stay') || s.win === i);
    const pos = i === 5 ? 'D' : i === 1 ? 'ББ' : i === 0 ? 'МБ' : '';
    let tag = s.tags[i];
    if ((e.type === 'input' || e.type === 'think') && i === 0) tag = 'Ваш ход';
    if (e.type === 'bet' && e.who === i) tag = e.tag;
    if (e.type === 'fold' && e.who === i) tag = 'Пас';
    if (e.type === 'check' && e.who === i) tag = 'Чек';
    if (i === 0 && $('mask').checked && tag === 'Фул-хаус') tag = 'Победа';
    const pocket =
      i > 0
        ? '<div class="pocket" aria-label="Закрытые карты">' +
          [0, 1]
            .map(
              (j) =>
                '<i id="b' +
                i +
                j +
                '" class="back ' +
                (s.held[i] > j && !(i === 1 && s.show) ? '' : 'absent') +
                '"></i>',
            )
            .join('') +
          '</div>'
        : '';
    return (
      '<section class="seat ' +
      (out ? 'out ' : '') +
      ([1, 3, 5].includes(i) ? 'bird ' : '') +
      (chosen ? 'chosen' : '') +
      '" id="p' +
      i +
      '">' +
      pocket +
      '<div class="portrait"><img src="' +
      avatars[i] +
      '" alt=""></div><div class="who"><b class="nickname">' +
      names[i] +
      '</b><strong class="stack">' +
      fmt(s.stack[i]) +
      '</strong></div>' +
      (pos
        ? '<span class="pos ' +
          (i === 5 ? 'dealer' : '') +
          '" title="' +
          (i === 5 ? 'Дилер' : i ? 'Большой блайнд' : 'Малый блайнд') +
          '">' +
          pos +
          '</span>'
        : '') +
      '<span class="tag">' +
      tag +
      '</span></section>'
    );
  }
  let viewport,
    callbacks = [],
    drawn = null;
  function setupView() {
    const width = root.host.clientWidth,
      height = root.host.clientHeight;
    const port = width <= 590 || (width <= 809 && width <= height);
    const low = width > height && width >= 591 && height <= 610;
    const box = $('scene').getBoundingClientRect(),
      w = box.width,
      h = box.height;
    const scaled = port ? Math.max(h, w * 1.67) : low ? Math.max(h, w * 0.49) : h;
    const rail = port ? scaled * 0.211 : scaled * 0.254 - (low ? (scaled - h) * 0.13 : 0),
      u = rail / 241;
    const c = $('cap'),
      scale = Math.min(3, Math.max(1.7, host.devicePixelRatio));
    c.style.width = 460 * u + 'px';
    c.style.height = 370 * u + 'px';
    c.width = Math.round(460 * u * scale);
    c.height = Math.round(370 * u * scale);
    let layer = $('wingTop');
    if (!layer) {
      layer = root.ownerDocument.createElement('canvas');
      layer.id = 'wingTop';
      layer.setAttribute('aria-hidden', 'true');
      c.after(layer);
    }
    layer.width = c.width;
    layer.height = c.height;
    layer.style.cssText = c.style.cssText;
    viewport = {
      w,
      h,
      u,
      port,
      rail,
      slot: { x: w / 2 + artX(1146) * u, y: artY(438) * u },
      muck: { x: w / 2 - 119 * u, y: rail + 30 * u },
    };
    drawn = null;
  }
  function center(el) {
    const r = el.getBoundingClientRect(),
      b = $('scene').getBoundingClientRect();
    return { x: r.x - b.x + r.width / 2, y: r.y - b.y + r.height / 2, w: el.offsetWidth, h: el.offsetHeight };
  }
  function flyer(html, cls) {
    const el = root.ownerDocument.createElement('div');
    el.className = cls;
    el.innerHTML = html;
    $('flight').append(el);
    return el;
  }
  const blend = (a, b, q) => a + (b - a) * q;
  function toss(origin, dest, start, end, tilt, front = '', flip = 0, fade = false, sourceTilt = -7) {
    const { w, h, u } = viewport;
    const a = origin.w || 45 * u,
      ah = origin.h || 32 * u,
      b = dest.w || 43 * u,
      bh = dest.h || 31 * u;
    const f = flyer('<div class="backface"></div>' + (front ? face(front) : ''), 'flightCard');
    f.style.width = b + 'px';
    f.style.height = bh + 'px';
    f.style.fontSize = b * 0.388 + 'px';
    const fromFace = front && fade,
      castOff = origin.rad !== undefined;
    callbacks.push((p) => {
      const z = clamp((p - start) / (end - start));
      if (p < start && (castOff || !origin.w)) {
        f.style.visibility = 'hidden';
        return;
      }
      f.style.visibility = 'visible';
      const faceT = front ? ease((z - flip) / Math.max(0.001, 1 - flip)) : 0;
      const show = !!front && (fromFace ? faceT < 0.5 : faceT >= 0.5);
      f.children[0].hidden = show;
      if (front) f.children[1].hidden = !show;
      if (castOff) {
        // The card retains the pose and velocity at the instant the feather lifts.
        // Slip along the baize, damp the initial spin, then turn the board face up.
        const dx = dest.x - origin.x,
          dy = dest.y - origin.y,
          dist = Math.hypot(dx, dy);
        const tau = front ? 0.76 : 1,
          q = clamp(z / tau),
          ramp = q * q * (3 - 2 * q);
        const v = q * (1 - q) * (1 - q) * (end - start) * tau;
        const lift = 16 * q * q * (1 - q) * (1 - q);
        const x = origin.x + dx * ramp + v * origin.vx + lift * dy * 0.033;
        const y = origin.y + dy * ramp + v * origin.vy - lift * Math.min(15 * u, dist * 0.052);
        const angle = blend((origin.rad * 180) / Math.PI, tilt, ramp) + Math.sign(dx) * lift * (front ? 6 : 14);
        const k = ease(z / (front ? 0.84 : 0.99));
        const sx = blend(a / b, 1, k) * Math.max(0.012, Math.abs(Math.cos(Math.PI * faceT)));
        const sy = blend(ah / (bh * 0.48), 1, k) * (1 + 0.035 * lift);
        f.style.opacity = fade ? 1 - ease((z - 0.83) / 0.17) : 1;
        f.style.transform =
          'translate3d(' +
          (x - b / 2) +
          'px,' +
          (y - bh / 2) +
          'px,0) scaleY(' +
          blend(0.48, 1, k) +
          ') rotate(' +
          angle +
          'deg) scale(' +
          sx +
          ',' +
          sy +
          ')';
        return;
      }
      const k = front && !fade ? ease(z * 1.58) : 1 - Math.pow(1 - z, 2.1);
      const arc = Math.sin((front && !fade ? clamp(z * 1.58) : z) * Math.PI);
      const x = blend(origin.x, dest.x, k) + (dest.y - origin.y) * 0.042 * arc;
      const y =
        blend(origin.y, dest.y, k) -
        Math.min(h * 0.074, Math.hypot(dest.x - origin.x, dest.y - origin.y) * 0.13 + 8) * arc;
      const angle = blend(sourceTilt, tilt, k) + arc * Math.sign(dest.x - origin.x) * 10;
      const sx = blend(a / b, 1, k) * (1 + arc * 0.12) * Math.max(0.013, Math.abs(Math.cos(Math.PI * faceT)));
      const sy = blend(ah / bh, 1, k) * (1 + arc * 0.07);
      f.style.opacity = fade ? 1 - ease((z - 0.83) / 0.17) : 1;
      f.style.transform =
        'translate3d(' +
        (x - b / 2) +
        'px,' +
        (y - bh / 2) +
        'px,0) rotate(' +
        angle +
        'deg) scale(' +
        sx +
        ',' +
        sy +
        ')';
    });
  }
  function sendChips(e) {
    const { rail, slot, u } = viewport;
    const own = e.who >= 0 ? center($('p' + e.who)) : slot,
      bank = center($('coins'));
    const out = e.type !== 'bet',
      a = out ? bank : own,
      b = out ? own : bank;
    const group = flyer(chips(e.sum, true) + '<b>' + e.sum + '</b>', 'parcel');
    const label = group.querySelector('b');
    if (viewport.port && e.who === 0 && e.s.board) {
      while (group.querySelectorAll('i').length > 1) group.querySelector('i').remove();
    }
    const move = e.type === 'award',
      pile = $('coins');
    callbacks.push((p) => {
      const z = clamp((p - (move ? 0.21 : 0.12)) / (move ? 0.67 : 0.73)),
        q = ease(z);
      let x = blend(a.x, b.x, q) + u * 15 * Math.sin(Math.PI * z);
      if (e.who === 0 && e.s.board) {
        const along = out ? z : 1 - z;
        const edge = viewport.port ? 0.77 : 0.66;
        const curve = ease(along / 0.32) * (1 - ease((along - edge) / (1 - edge)));
        x = blend(x, viewport.w * (viewport.port ? 0.05 : 0.266), curve);
      }
      const y = blend(a.y, b.y, q) - Math.sin(Math.PI * z) * 18 * u;
      const sc =
        (viewport.port && e.who === 0 && e.s.board ? 0.67 : 1) *
        (0.62 + 0.48 * Math.sin(Math.PI * z)) *
        ease(z * 8) *
        (1 - ease((z - 0.81) / 0.19));
      group.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%,-50%) scale(' + sc + ')';
      if (move) pile.style.opacity = 1 - ease((p - 0.21) / 0.15);
      group.style.opacity = clamp(sc * 3);
      label.style.opacity = clamp((0.9 - z) * 8);
    });
  }
  function prepareMotion(e) {
    callbacks = [];
    $('flight').replaceChildren();
    if ($('reduce').checked) return;
    const s = e.s,
      { muck } = viewport;
    const pair = (i, j) => (i ? $('b' + i + j) : $('hole').children[j]);
    if (e.type === 'deal') toss(cast(viewport, e), center(pair(e.who, e.j)), off, 0.988, e.j ? 7 : -7);
    if (e.type === 'fold' || e.type === 'collect')
      for (let j = 0; j < 2; j++) {
        const el = pair(e.who, j);
        el.style.visibility = 'hidden';
        toss(
          center(el),
          muck,
          j * 0.09,
          0.88 + j * 0.1,
          -22 + j * 11,
          !e.who && !$('mask').checked ? pairs[0][j] : '',
          0,
          true,
          j ? 7 : -7,
        );
      }
    if (e.type === 'burn') toss(cast(viewport, e), muck, off, 0.98, -16, '', 0, true);
    if (e.type === 'peek' || e.type === 'reveal')
      for (let j = 0; j < 2; j++) {
        const i = e.who,
          el = pair(i, j);
        if (!i && $('mask').checked) continue;
        el.style.visibility = 'hidden';
        const dest = i ? $('villain').children[j] : el;
        toss(center(el), center(dest), j * 0.11, 0.85 + j * 0.11, j ? 7 : -7, pairs[i][j], 0.05, false, j ? 7 : -7);
      }
    if (e.type === 'board')
      for (let j = 0; j < e.n; j++) {
        const k = s.board + j;
        toss(
          cast(viewport, e, j),
          center($('board').children[k]),
          off,
          e.n === 1 ? 0.96 : 0.84 + j * 0.073,
          0,
          cards[k],
          0.54,
        );
      }
    if (['bet', 'award', 'fee', 'refund'].includes(e.type)) sendChips(e);
  }
  function display(e) {
    const s = e.s,
      hide = $('mask').checked,
      won = s.win === 0 && !hide;
    $('frame').classList.toggle('four', $('palette').checked);
    $('players').innerHTML = names.map((_, i) => seat(e, i)).join('');
    $('board').innerHTML = cards
      .map((v, i) =>
        i < s.board
          ? face(v, won ? ([0, 2, 3].includes(i) ? 'winning' : 'loser') : '')
          : '<div class="card empty" aria-hidden="true"></div>',
      )
      .join('');
    $('hole').innerHTML = pairs[0]
      .map((v, i) =>
        s.face && !hide && i < s.held[0] ? face(v, won ? 'winning' : '') : back(i < s.held[0] ? '' : 'absent'),
      )
      .join('');
    $('villain').innerHTML = pairs[1].map((v) => (s.show ? face(v) : back('absent'))).join('');
    $('coins').style.opacity = 1;
    $('coins').innerHTML = chips(s.pot);
    $('pot').classList.toggle('final', e.type === 'done');
    txt('bankTitle', e.type === 'done' ? 'Выплата' : 'Банк');
    txt('potValue', fmt(e.type === 'done' ? s.paid : s.pot));
    $('showPot').setAttribute(
      'aria-label',
      $('bankTitle').textContent + ' ' + $('potValue').textContent + '. История раздачи',
    );
    txt('phase', s.stage);
    txt('unit', $('bb').checked ? 'ББ → GC' : 'GC → ББ');
    $('unit').setAttribute('aria-pressed', String($('bb').checked));
    let cap = '';
    if (s.out[0]) cap = 'Вы сбросили карты';
    else if (s.face) {
      if (hide) cap = 'Карты скрыты';
      else if ($('hint').checked || won)
        cap = ['Пара дам', 'Тройка дам', 'Фул-хаус · дамы и шестёрки', 'Фул-хаус · дамы и шестёрки'][
          s.board === 5 ? 3 : s.board === 4 ? 2 : s.board === 3 ? 1 : 0
        ];
      else cap = 'Ваши карты';
    }
    txt('caption', cap);
    markHand(visibleHand(pairs[0], cards.slice(0, s.board),
      s.face && s.held[0] === 2 && !s.out[0] && !hide && $('hint').checked));
    $('log').innerHTML = s.log.length
      ? s.log
          .map(([street, n, v]) => '<li><b>' + street + '<span>Банк ' + format(v) + '</span></b>' + n + '</li>')
          .join('')
      : '<li>Ожидаем блайнды</li>';
    renderControls(e);
    prepareMotion(e);
    drawn = e;
  }
  function paint(at, idleTime = 0) {
    const [e, p] = moment(reel, at);
    const refresh = drawn !== e;
    if (refresh) display(e);
    const still = $('reduce').checked;
    if (refresh || !still) drawCaptain(e, p, at + idleTime, still);
    for (const fn of callbacks) fn(p);
    if (movie) $('seek').value = at;
  }

  let reel,
    movie = true,
    historyMoves = [],
    paused = false,
    at = 0,
    speed = 1,
    lastTime = null,
    idle = 0;
  let pendingAll = null;
  let remaining = 20000,
    running = false,
    credit = true,
    amount = 0,
    timeoutNote = false;
  const osMotion = host.matchMedia('(prefers-reduced-motion: reduce)');
  $('reduce').checked = osMotion.matches;
  const current = () => moment(reel, at)[0];
  const waiting = () => current().type === 'input';
  const opened = () => !!root.querySelector('dialog[open]:not(#handGuide)');
  const closeAll = () => root.querySelectorAll('dialog[open]:not(#handGuide)').forEach((d) => d.close());
  const refresh = () => {
    drawn = null;
    paint(at, idle);
  };
  function reset(auto = true) {
    audio.stop();
    closeAll();
    movie = auto;
    historyMoves = [];
    paused = false;
    at = idle = 0;
    lastTime = null;
    remaining = 20000;
    running = false;
    credit = true;
    timeoutNote = false;
    reel = story(movie ? filmMoves : [], movie);
    hits = soundtrack(reel.events);
    $('seek').max = String(reel.duration);
    refresh();
  }
  function answer(x, timed = false) {
    if (movie || !waiting() || !choices(current().s, x)) return false;
    closeAll();
    timeoutNote = timed;
    historyMoves.push(x);
    reel = story(historyMoves);
    hits = soundtrack(reel.events);
    remaining = 20000;
    running = false;
    idle = 0;
    lastTime = null;
    paused = false;
    refresh();
    return true;
  }
  function timerUi() {
    const n = Math.max(0, Math.ceil(remaining / 1000));
    txt('sec', n);
    $('timer').style.setProperty('--progress', Math.min(100, (100 * remaining) / (credit ? 20000 : 30000)) + '%');
    $('timer').classList.toggle('urgent', n <= 5);
    $('timer').setAttribute('aria-label', 'Осталось ' + n + ' с. ' + (running ? 'Пауза' : 'Запустить таймер'));
    txt('run', running ? 'Пауза' : remaining === 20000 ? 'Запустить таймер' : 'Продолжить');
    $('bonus').disabled = !credit;
    txt('bonus', credit ? '+10 с' : '+10 с взято');
    root.querySelectorAll('.clockRead').forEach((el) => {
      el.textContent = running ? ' · ' + n + ' с' : '';
    });
  }
  function update(now) {
    const dt = lastTime === null ? 0 : Math.max(0, now - lastTime);
    lastTime = now;
    if (host.document.hidden) return;
    if (waiting()) {
      idle += dt;
      if (running) {
        const prev = remaining;
        remaining = Math.max(0, remaining - dt);
        timerUi();
        if (prev > 5000 && remaining <= 5000 && remaining > 0) audio.play({ cue: 'warning', gain: 0.34, rate: 1 });
        if (!remaining) {
          answer(limits(current().s).call ? 'fold' : 'check', true);
          return;
        }
      }
      if (!$('reduce').checked) paint(at, idle);
    } else if (!paused && !opened() && at < reel.duration) {
      const before = at;
      at = Math.min(reel.duration, at + dt * speed);
      paint(at);
      for (const hit of crossed(hits, before, at)) audio.play(hit);
    }
  }
  function tick(t) {
    update(t);
    frame = host.requestAnimationFrame(tick);
  }
  function clockSwitch() {
    update(host.performance.now());
    if (!waiting()) return;
    running = !running;
    timerUi();
  }
  function addTime() {
    update(host.performance.now());
    if (!waiting() || !credit) return;
    remaining += 10000;
    credit = false;
    timerUi();
  }
  function renderControls(e) {
    const s = e.s,
      ready = e.type === 'input',
      done = e.type === 'done',
      l = limits(s);
    $('playback').hidden = ready || done;
    $('controls').hidden = !ready;
    $('result').hidden = !done;
    $('seek').hidden = !movie;
    $('run').hidden = $('bonus').hidden = !ready;
    $('restart').hidden = done || ready;
    $('terms').hidden = movie && !done;
    txt('terms', 'Комиссия 7% до 30 GC');
    txt('pause', paused ? 'Продолжить' : 'Пауза');
    txt('speed', String(speed).replace('.', ',') + '×');
    txt('play', movie ? 'Играть самому' : reel.last.type === 'input' ? 'К ходу' : 'К итогу');
    txt('where', (movie ? 'Показ' : 'Игра') + ' · ' + s.stage);
    const privateTitle = $('mask').checked && e.type === 'point' ? 'Вскрытие' : e.title;
    txt(
      'line',
      timeoutNote && (e.type === 'check' || e.type === 'fold') && e.who === 0
        ? 'Время вышло · ' + (e.type === 'fold' ? 'пас' : 'чек')
        : privateTitle,
    );
    if (ready) {
      txt('timeTitle', s.stage);
      txt('remaining', l.call ? 'После ответа ' + (s.stack[0] - l.call) + ' GC' : 'Стек ' + s.stack[0] + ' GC');
      $('fold').disabled = !l.call;
      txt('call', l.call ? (l.call === s.stack[0] ? 'Олл-ин ' : 'Уравнять ') + l.call : 'Чек');
      $('raise').disabled = !l.canRaise;
      txt('raise', s.bet[1] ? 'Повысить…' : 'Ставка…');
    }
    if (done) {
      const delta = s.stack[0] - 1000;
      txt('outcome', (s.win ? 'Пас · −' : 'Победа · +') + format(Math.abs(delta)) + ' GC');
      txt('resultText', 'Банк ' + format(s.gross) + ' · комиссия ' + s.fee + ' · выплата ' + format(s.paid));
      txt('again', movie ? 'Ещё раз' : 'Повторить');
      txt('another', movie ? 'Играть самому' : 'Смотреть раздачу');
    }
    timerUi();
  }
  function syncBet(v, manual = false) {
    const s = current().s,
      l = limits(s);
    amount = Number(v);
    const good = Number.isInteger(amount) && amount >= l.min && amount <= l.max;
    if (!manual) $('betSize').value = String(amount);
    if (good) $('range').value = String(amount);
    $('send').disabled = !good;
    $('minus').disabled = good && amount === l.min;
    $('plus').disabled = good && amount === l.max;
    root
      .querySelectorAll('[data-size]')
      .forEach((el) => el.setAttribute('aria-pressed', String(Number(el.dataset.size) === amount)));
    $('predict').innerHTML = good
      ? '<div>Добавите <span>' +
        (amount - s.bet[0]) +
        '</span></div><div>Останется <span>' +
        (l.max - amount) +
        ' GC</span></div>'
      : '<div class="err">Введите целое число от ' + l.min + ' до ' + l.max + '</div>';
    txt(
      'send',
      !good
        ? 'Проверьте сумму'
        : amount === l.max
          ? 'Олл-ин ' + s.stack[0] + '…'
          : (s.bet[1] ? 'Повысить до ' : 'Поставить ') + amount,
    );
  }
  function openRaise() {
    if (!waiting()) return;
    const s = current().s,
      l = limits(s);
    if (!l.canRaise) return;
    $('previewCards').classList.toggle('four', $('palette').checked);
    $('previewCards').innerHTML =
      cards
        .slice(0, s.board)
        .map((v) => face(v))
        .join('') + ($('mask').checked ? '' : pairs[0].map((v) => face(v, 'private')).join(''));
    txt('raiseTitle', s.bet[1] ? 'Повысить до' : 'Ставка');
    txt('note', 'Банк ' + s.pot + ' · Ответ ' + l.call + ' · Стек ' + s.stack[0] + ' GC');
    const options = [
      [l.min, 'Мин.'],
      [l.half, '½ банка'],
      [l.full, 'Банк'],
      [l.max, 'Олл-ин'],
    ];
    const unique = new Map(options.filter(([n, name]) => n !== l.max || name === 'Олл-ин').reverse());
    const items = Array.from(unique).reverse();
    $('presets').style.gridTemplateColumns = 'repeat(' + items.length + ',1fr)';
    $('presets').innerHTML = items
      .map(([n, label]) => '<button class="choice" data-size="' + n + '">' + label + '<br>' + n + '</button>')
      .join('');
    $('presets')
      .querySelectorAll('button')
      .forEach((btn) => (btn.onclick = () => syncBet(btn.dataset.size)));
    for (const id of ['range', 'betSize']) {
      $(id).min = l.min;
      $(id).max = l.max;
    }
    syncBet(l.min);
    $('sizeDialog').showModal();
  }
  function changeSize(step) {
    const l = limits(current().s);
    syncBet(Math.min(l.max, Math.max(l.min, Math.trunc(amount || l.min) + step)));
  }
  function allIn(x) {
    const s = current().s;
    pendingAll = x;
    txt('allInfo', 'Вы вложите ' + s.stack[0] + ' GC. До расчёта раздачи в вашем стеке останется 0 GC.');
    txt('allinYes', 'Подтвердить олл-ин ' + s.stack[0]);
    $('danger').showModal();
    $('cancelAll').focus();
  }
  function answerCall() {
    if (!waiting()) return;
    const s = current().s,
      n = limits(s).call;
    if (n === s.stack[0]) {
      allIn('call');
      return;
    }
    answer(n ? 'call' : 'check');
  }
  function place() {
    update(host.performance.now());
    if (!waiting() || $('send').disabled || !$('sizeDialog').open) return;
    const s = current().s;
    if (amount === limits(s).max) {
      allIn(amount);
      return;
    }
    answer(amount);
  }
  function jump(t) {
    audio.stop();
    at = Math.max(0, Math.min(t, reel.duration));
    idle = 0;
    lastTime = null;
    paint(at);
  }
  $('pause').onclick = () => {
    paused = !paused;
    if (paused) audio.stop();
    lastTime = null;
    txt('pause', paused ? 'Продолжить' : 'Пауза');
  };
  $('speed').onclick = () => {
    speed = speed === 1 ? 1.5 : speed === 1.5 ? 2 : speed === 2 ? 0.75 : 1;
    txt('speed', String(speed).replace('.', ',') + '×');
  };
  $('seek').oninput = (e) => jump(Number(e.target.value));
  $('play').onclick = () => {
    if (movie) reset(false);
    else {
      paused = false;
      jump(reel.duration);
    }
  };
  $('again').onclick = $('restart').onclick = () => reset(movie);
  $('another').onclick = () => reset(!movie);
  $('timer').onclick = $('run').onclick = clockSwitch;
  $('bonus').onclick = addTime;
  $('fold').onclick = () => {
    update(host.performance.now());
    answer('fold');
  };
  $('call').onclick = () => {
    update(host.performance.now());
    answerCall();
  };
  $('raise').onclick = openRaise;
  $('range').oninput = (e) => syncBet(e.target.value);
  $('betSize').oninput = (e) => syncBet(e.target.value, true);
  $('minus').onclick = () => changeSize(-10);
  $('plus').onclick = () => changeSize(10);
  $('send').onclick = place;
  $('cancelAll').onclick = () => $('danger').close();
  $('allinYes').onclick = () => {
    update(host.performance.now());
    if (
      waiting() &&
      $('danger').open &&
      (pendingAll === 'call'
        ? limits(current().s).call === current().s.stack[0]
        : pendingAll === limits(current().s).max)
    )
      answer(pendingAll);
  };
  $('danger').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') e.preventDefault();
  });
  $('showHistory').onclick = $('showPot').onclick = () => {
    $('history').showModal();
    $('history').scrollTop = $('history').scrollHeight;
  };
  $('options').onclick = () => $('optionsDialog').showModal();
  $('unit').onclick = () => {
    $('bb').checked = !$('bb').checked;
    refresh();
  };
  for (const id of ['palette', 'bb', 'hint', 'mask', 'reduce']) $(id).onchange = refresh;
  root.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));

  let remembered = audio.volume || 65;
  function soundControls() {
    const on = !!audio.volume;
    $('soundLevel').value = String(audio.volume);
    $('soundValue').textContent = audio.volume + '%';
    $('pokerSound').setAttribute('aria-pressed', String(on));
    const text = on ? 'Выключить звук стола' : 'Включить звук стола';
    $('pokerSound').title = text;
    $('pokerSound').setAttribute('aria-label', text);
    $('waves').style.display = on ? '' : 'none';
    $('muted').style.display = on ? 'none' : '';
  }
  $('pokerSound').onclick = () => {
    if (audio.volume) remembered = audio.volume;
    audio.setVolume(audio.volume ? 0 : remembered);
    soundControls();
  };
  $('soundLevel').oninput = (e) => {
    audio.setVolume(Number(e.target.value));
    soundControls();
  };
  function visibility() {
    lastTime = null;
    audio.hide(host.document.hidden);
  }
  function reduce() {
    $('reduce').checked = osMotion.matches;
    refresh();
  }
  function resize() {
    if (!root.host.isConnected || !root.host.clientWidth || !root.host.clientHeight) return;
    setupView();
    refresh();
  }
  const observer = new ResizeObserver(resize);
  const gestures = ['pointerdown', 'keydown'];
  function unbind() {
    host.cancelAnimationFrame(frame);
    host.document.removeEventListener('visibilitychange', visibility);
    observer.disconnect();
  }
  function connect(owner) {
    host = owner;
    host.document.addEventListener('visibilitychange', visibility);
    visibility();
    observer.observe(root.host);
    resize();
    frame = host.requestAnimationFrame(tick);
  }
  for (const name of gestures) root.addEventListener(name, audio.warm, { capture: true });
  osMotion.addEventListener('change', reduce);
  soundControls();
  audio.warm();
  setupView();
  reset(true);
  connect(host);
  return {
    moveTo(owner) {
      if (host === owner) return;
      unbind();
      audio.stop();
      connect(owner);
      markHand.moveTo(owner);
    },
    dispose() {
      markHand.dispose();
      unbind();
      audio.close();
      closeAll();
      osMotion.removeEventListener('change', reduce);
      for (const name of gestures) root.removeEventListener(name, audio.warm, { capture: true });
      root.replaceChildren();
    },
  };
}
