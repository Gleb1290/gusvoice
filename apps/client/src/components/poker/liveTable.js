import { POKER_BUY_IN_MAX, POKER_BUY_IN_MIN, pokerBigBlind } from '@gusvoice/shared';
import { mountHandGuide } from './handGuide';
import { combinationCards, handIndex, hands, visibleHand } from './handRanks';
import { makeCaptain, cast, clamp } from './captain';
import { RELEASE, soundtrack, crossed } from './soundtrack';
import { pokerMixer } from './pokerMixer';
import liveStyle from './liveTable.css?inline';
import head from '../../assets/mascot/head.png';
import red from '../../assets/launch/boom/red-hello.png';
import sleepy from '../../assets/mascot/head-sleepy.png';
import judge from '../../assets/launch/boom/judge-hello.png';
import hostBird from '../../assets/launch/boom/host-hello.png';
import mini from '../../assets/mascot/mini.png';

const avatars = [head, hostBird, sleepy, judge, mini, red];

const streets = ['Префлоп', 'Флоп', 'Тёрн', 'Ривер'];
const suits = {
  s: ['♠', 'spade', 'пик'],
  d: ['♦', 'diamond', 'бубен'],
  c: ['♣', 'club', 'треф'],
  h: ['♥', 'heart', 'червей'],
};
const positions = [[], [0], [0, 3], [0, 2, 4], [0, 1, 3, 4], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5]];
const fmt = new Intl.NumberFormat('ru-RU').format;

// Один снимок = одна проекция сервера. В клиенте нет колоды, имитации ходов или расчёта выплат.
export function mountLiveTable(root, initialWindow, sendCommand, train) {
  let host = initialWindow,
    state = null,
    lastShowdown = null,
    pending = null,
    disposed = false,
    confirmation = null;
  let frame = 0,
    viewport,
    lastSecond = -1,
    lastPaint = -Infinity;
  let effects = [],
    sounds = [],
    start = 0,
    before = -1;
  const $ = (id) => root.getElementById(id);
  const el = (tag, cls = '', label = '') => {
    const node = root.ownerDocument.createElement(tag);
    node.className = cls;
    node.textContent = label;
    return node;
  };
  const txt = (id, value) => {
    $(id).textContent = value;
  };
  // В итогах считаем в ББ завершённой раздачи. Согласие на следующую даётся отдельно.
  const nextBlind = () => state.nextBigBlind ?? 10;
  const bigBlind = () => state.hand?.bigBlind ?? nextBlind();
  const blinds = (bb) => bb / 2 + ' / ' + bb;
  const ceiling = (bb) => (bb > 10 ? 'до ' : '') + blinds(bb);
  const entryBlind = (amount) => Math.min(nextBlind(), pokerBigBlind([amount], state.maxRisk));
  const chips = (n) => ($('bb').checked ? fmt(n / bigBlind()) + ' ББ' : fmt(n));
  const sound = pokerMixer();
  const draw = makeCaptain(root);
  const markHand = mountHandGuide(root);
  const style = el('style', '', liveStyle);
  root.append(style);
  $('frame').classList.add('live');
  const layer = el('canvas');
  layer.id = 'wingTop';
  layer.setAttribute('aria-hidden', 'true');
  $('cap').after(layer);
  const lobby = el('div', 'centered liveWelcome');
  const title = el('strong');
  const subtitle = el('span');
  lobby.append(title, subtitle);
  const alert = el('div', 'liveAlert');
  alert.hidden = true;
  alert.setAttribute('role', 'status');
  $('scene').append(lobby, alert);
  const options = $('optionsDialog').querySelectorAll('p');
  options[1].textContent =
    'На ход отводится 25 секунд. Когда время истечёт, Капитан примет чек, если он доступен, иначе пас.';
  const feeNote = $('history').querySelector('p');
  $('betSize').setAttribute('aria-label', 'Итого за этот круг в GusCoins');
  for (const id of [
    'seek',
    'restart',
    'speed',
    'run',
    'bonus',
    'result',
    'villain',
    'controls',
    'playback',
    'pot',
    'board',
  ])
    $(id).hidden = true;
  txt('terms', '');
  const account = $('terms').parentElement.lastElementChild;
  account.id = 'account';
  account.textContent = '';
  $('speed').dataset.action = 'topup';
  $('speed').setAttribute('aria-label', 'Докупить фишки за GusCoins');
  $('speed').removeAttribute('title');
  txt('speed', 'Докупка');
  $('unit').title = 'Показать суммы в больших блайндах или GusCoins';
  $('timer').title = 'До автоматического хода';
  $('timer').tabIndex = -1;
  $('timer').setAttribute('aria-disabled', 'true');
  $('reduce').checked = host.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Переподключение при показе экрана не должно отменять маскировку карт.
  const maskKey = 'poker-hide-cards';
  try {
    $('mask').checked = sessionStorage.getItem(maskKey) === '1';
  } catch { /* Хранилище вкладки недоступно. */ }
  $('pause').dataset.action = 'leave';
  txt('pause', 'Встать');
  txt('phase', 'Стол');
  title.textContent = 'Ждём ответ стола…';
  txt('potValue', '0');
  txt('call', 'Уравнять');
  const slot = (index) => {
    const n = state.players.length;
    return positions[n][(index - (state.me ?? 0) + n) % n];
  };
  const player = (index) => (index === state.me ? 'Вы' : state.players[index]);
  const limits = () => (state?.me != null && state.hand?.turn === state.me ? state.hand.limits : null);
  function card(value, cls = '') {
    if (!value) {
      const back = el('div', 'card backface');
      back.setAttribute('aria-label', 'Закрытая карта');
      return back;
    }
    const [sign, color, name] = suits[value.at(-1)];
    const rank = value.slice(0, -1);
    const node = el('div', 'card ' + color + ' ' + cls);
    node.setAttribute('aria-label', rank + ' ' + name);
    node.append(el('span', '', rank), el('span', 'suitSmall', sign), el('span', 'suit', sign));
    return node;
  }
  function stackOf(value) {
    const stack = [];
    for (const [unit, color, edge] of [
      [100, '#3b478c', '#131b54'],
      [25, '#0e8d75', '#044134'],
      [10, '#387ed0', '#192d5a'],
      [5, '#da4826', '#641c0e'],
      [1, '#efa621', '#9a4f0e'],
    ]) {
      let count = Math.floor(value / unit);
      value %= unit;
      while (count > 0 && stack.length < 4) {
        const chip = el('i', count > 1 ? 'high' : '');
        chip.style.setProperty('--chip', color);
        chip.style.setProperty('--edgeChip', edge);
        chip.append(el('em', '', unit));
        stack.push(chip);
        count -= 4;
      }
    }
    return stack;
  }
  function finalRank(i, view = state) {
    if (i === view.me && $('mask').checked) return null;
    return view.hand?.result?.hands[i] ?? null;
  }
  function revealed(i, view = state) {
    const h = view.hand;
    return h.result?.showdown && !h.out[i] && h.pairs[i].length === 2 && finalRank(i, view);
  }
  function seat(name, i) {
    const { hand: h, me } = state;
    const pos = slot(i),
      winner = h?.result?.payouts[i] > 0;
    const node = el('section', 'seat');
    node.id = 'p' + pos;
    node.classList.toggle('chosen', h?.turn === i || winner);
    node.classList.toggle('out', !!h?.out[i]);
    node.classList.toggle('bird', [1, 3, 5].includes(pos));
    const portrait = el('div', 'portrait');
    const img = el('img');
    img.src = avatars[pos];
    img.alt = '';
    portrait.append(img);
    const who = el('div', 'who');
    const playing = h && !h.result;
    who.append(el('b', 'nickname', player(i)), el('strong', 'stack', chips(playing ? h.stack[i] : state.funds[i])));
    node.append(portrait, who);
    if (!playing) {
      const ready = state.ready[i];
      node.dataset.ready = String(ready);
      const badge = el('span', 'readyBadge', ready ? '✓' : '−');
      badge.title = ready ? 'Готов' : 'Не готов';
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', badge.title);
      node.append(badge);
    }
    if (!h) return node;
    const marker = i === h.button ? (i === h.sb ? 'D · МБ' : 'D') : i === h.sb ? 'МБ' : i === h.bb ? 'ББ' : '';
    if (marker) node.append(el('span', i === h.button ? 'pos dealer' : 'pos', marker));
    let tag = h.bet[i] ? chips(h.bet[i]) : '';
    if (h.out[i]) tag = 'Пас';
    else if (h.result) tag = winner ? '+' + chips(h.result.payouts[i]) : '';
    else if (i === h.turn) tag = me === i ? 'Ваш ход' : 'Ходит';
    else if (!h.stack[i]) tag = 'Олл-ин';
    node.append(el('span', 'tag', tag));
    if (i !== me && !h.out[i]) {
      const pocket = el('div', 'pocket');
      const rank = revealed(i);
      if (rank) {
        pocket.classList.add('openPocket');
        pocket.title = hands[handIndex(rank)].name;
        const best = winner ? combinationCards(rank) : [];
        for (const c of h.pairs[i]) pocket.append(card(c, best.includes(c) ? 'winning' : ''));
      } else {
        pocket.setAttribute('aria-label', 'Закрытые карты');
        pocket.append(el('i', 'back'), el('i', 'back'));
      }
      node.append(pocket);
    }
    return node;
  }
  function bankDetails() {
    // Посадка, докупка и уход обнуляют hand. В истории до новой сдачи оставляем
    // вскрытие с исходными местами, чтобы карты не переехали к другому игроку.
    const view = lastShowdown ?? state;
    const h = view.hand;
    const nameAt = (i) => i === view.me ? 'Вы' : view.players[i];
    const log = $('log');
    const showdown = h?.result?.showdown;
    const heading = showdown ? (state.hand ? 'Вскрытие и банк' : 'Последнее вскрытие') : 'Расчёт банка';
    $('history').classList.toggle('four', $('palette').checked);
    $('htitle').firstChild.textContent = heading;
    $('showHistory').setAttribute('aria-label', heading);
    $('showPot').title = heading;
    const bb = h?.bigBlind ?? nextBlind();
    feeNote.textContent = 'Блайнды ' + (h ? blinds(bb) : ceiling(bb)) +
      ' GC. После флопа Капитан берёт 7%, до трёх больших блайндов (' +
      3 * bb + ' GC). Неуравнённая часть ставки возвращается.';
    log.replaceChildren();
    function entry(label, text) {
      const line = el('li');
      line.append(el('b', '', label), text);
      log.append(line);
      return line;
    }
    if (!h) return entry('Блайнды ' + ceiling(nextBlind()) + ' GC', 'Ждём первую ставку.');
    const notation = (c) => c.slice(0, -1) + suits[c.at(-1)][0];
    if (showdown) entry('Общие карты', h.board.map(notation).join('  '));
    for (const [i, paid] of h.paid.entries()) {
      const refund = h.result?.refunds[i] ?? 0;
      const payout = h.result?.payouts[i] ?? 0;
      const label = nameAt(i) + (payout ? ' · выплата ' + fmt(payout) : h.out[i] ? ' · пас' : '');
      const line = entry(label, el('span', '', 'Вложено ' + fmt(paid) + (refund ? ' · возврат ' + fmt(refund) : '')));
      const rank = revealed(i, view);
      if (!rank) continue;
      const pair = el('div', 'revealed');
      for (const c of h.pairs[i]) {
        const [, suit, name] = suits[c.at(-1)];
        const tile = el('strong', suit, notation(c));
        tile.setAttribute('aria-label', c.slice(0, -1) + ' ' + name);
        pair.append(tile);
      }
      line.prepend(pair);
      const main = combinationCards(rank);
      const kickers = rank.cards.filter(c => !main.includes(c));
      const summary = el('div', 'handSummary', hands[handIndex(rank)].name + ' · ' + main.map(notation).join(' '));
      if (kickers.length) {
        summary.append(el('span', '', (kickers.length === 1 ? ' · кикер ' : ' · кикеры ') + kickers.map(notation).join(' ')));
      }
      line.append(summary);
    }
    if (h.result) {
      h.result.pots.forEach((p, i) =>
        entry(
          (i ? 'Побочный банк ' + i : 'Основной банк') + ' · ' + fmt(p.amount),
          'Комиссия ' + p.fee + ' · ' + p.winners.map(nameAt).join(', '),
        ),
      );
    }
  }
  function accountLine() {
    const { hand, me, funds, risk, wallet, ready, players } = state;
    const playing = hand && !hand.result;
    const stack = me == null ? '' : ' · за столом ' + fmt(funds[me]);
    account.textContent = 'Кошелёк ' + fmt(wallet) + stack + ' GC';
    txt('terms', playing
      ? 'Блайнды ' + blinds(hand.bigBlind) + (me != null ? ' · В игре до ' + fmt(risk[me]) + ' GC' : ' GC')
      : (players.length > 1 ? 'Готовы ' + ready.filter(Boolean).length + ' из ' + players.length + ' · ' : '') +
        'Блайнды ' + ceiling(nextBlind()) + ' GC');
    if (buyIn.open) previewBuyIn();
  }
  function render() {
    if (!state || disposed) return;
    const { players, me, hand: h, round } = state;
    const result = h?.result;
    const playing = h && !result;
    const mine = me == null ? [] : (h?.pairs[me] ?? []);
    const hidden = $('mask').checked;
    $('frame').classList.toggle('four', $('palette').checked);
    $('frame').dataset.rev = String(state.rev);
    $('frame').dataset.round = String(round);
    $('players').replaceChildren(...players.map(seat));
    accountLine();
    txt('unit', $('bb').checked ? 'ББ' : 'GC');
    $('unit').setAttribute('aria-pressed', String($('bb').checked));
    const bb = bigBlind();
    const stakes = h ? blinds(bb) : ceiling(bb);
    options[0].textContent = '1 большой блайнд ' + (h || bb === 10 ? '= ' : 'до ') + bb +
      ' GC. На кнопках ставки указаны в GusCoins.';
    root.querySelector('.meta').textContent = 'Холдем · ' + stakes + ' · ' + players.length + ' из 6';
    txt('phase', !h ? 'Сбор игроков' : result ? 'Итог' : streets[h.street]);
    lobby.hidden = !!h;
    $('board').hidden = $('pot').hidden = !h;
    title.textContent = 'Холдем';
    subtitle.textContent = players.length + ' из 6 · ' + stakes + ' GC';
    const pot = result?.gross ?? h?.pot ?? 0;
    txt('bankTitle', result?.showdown ? 'Вскрытие' : result ? 'Разыграно' : 'Банк');
    txt('potValue', chips(pot));
    $('coins').replaceChildren(...stackOf(pot));
    const winners = result?.payouts.flatMap((n, i) => (n ? [i] : [])) ?? [];
    const primary = winners.includes(me) ? me : winners.length === 1 ? winners[0] : null;
    const highlight = primary == null ? [] : combinationCards(finalRank(primary));
    const shown = (c) => card(c, highlight.includes(c) ? 'winning' : '');
    $('board').replaceChildren(
      ...Array.from({ length: 5 }, (_, i) => (h?.board[i] ? shown(h.board[i]) : el('div', 'card empty'))),
    );
    $('hole').replaceChildren(...mine.map((c) => (hidden ? card() : shown(c))));
    const currentRank = visibleHand(mine, h?.board ?? [], !hidden && $('hint').checked && me != null && !h?.out[me]);
    markHand(currentRank);
    let caption = '';
    if (me != null && h?.out[me]) caption = 'Вы сбросили карты';
    else if (mine.length && hidden) caption = 'Карты скрыты';
    else if (mine.length && $('hint').checked) caption = currentRank == null ? 'Ваши карты' : hands[currentRank].name;
    else if (h && me == null) caption = 'Наблюдаете';
    if (result?.showdown && caption && !hidden && me != null && !h.out[me] && $('hint').checked)
      caption = 'У вас · ' + caption.toLowerCase();
    txt('caption', caption);
    bankDetails();
    const watching = playing && me == null;
    $('controls').hidden = !playing || watching;
    $('playback').hidden = !!playing && !watching;
    const range = tableRange();
    $('speed').hidden = me == null || !!playing || state.funds[me] > range.max - POKER_BUY_IN_MIN;
    $('pause').dataset.action = me == null ? 'train' : 'leave';
    txt('pause', me == null ? 'Тренировка' : 'Встать');
    $('pause').title = me == null ? 'Сыграть без списаний' : 'Вернуть в кошелёк ' + fmt(state.funds[me]) + ' GC';
    $('play').hidden = !!watching;
    if (watching) {
      txt('where', 'Раздача №' + round + ' · ' + streets[h.street]);
      txt('line', 'Ходит ' + player(h.turn));
    } else if (playing) {
      const l = limits();
      txt('timeTitle', l ? 'Ваш ход' : 'Ходит ' + player(h.turn));
      txt(
        'remaining',
        l ? 'После ответа ' + chips(h.stack[me] - l.call) : 'Раздача №' + round + ' · ' + streets[h.street],
      );
      txt('call', l ? (l.call ? (l.call === h.stack[me] ? 'Олл-ин ' : 'Уравнять ') + l.call : 'Чек') : 'Уравнять');
      txt('raise', h.bet.some(Boolean) ? 'Повысить…' : 'Ставка…');
    } else {
      const free = players.length < 6;
      txt(
        'where',
        result ? 'Банк ' + fmt(result.gross) + ' · комиссия ' + result.fee : me == null ? (range.min === range.max ? `Вход ${fmt(range.min)} GC` : `Вход от ${fmt(range.min)} до ${fmt(range.max)} GC`) : 'В раздаче до ' + fmt(Math.min(state.funds[me], state.maxRisk)) + ' GC',
      );
      txt(
        'line',
        result
          ? winners
              .map((i) => {
                const rank = winners.length === 1 ? finalRank(i) : null;
                return (
                  player(i) +
                  ' +' +
                  fmt(result.payouts[i]) +
                  (rank ? ' · ' + hands[handIndex(rank)].name.toLowerCase() : '')
                );
              })
              .join(' · ')
          : me == null
            ? free
              ? 'Присоединяйтесь к игре'
              : 'За столом нет свободных мест'
            : state.funds[me] < 10
              ? 'Для игры нужно хотя бы 10 GC'
              : players.length < 2
              ? 'Ждём соперника'
              : state.ready.every((yes, i) => yes || i === me) ? 'Можно сдавать карты' : 'Подтвердите участие в раздаче',
      );
      $('play').dataset.action = me == null ? 'join' : 'start';
      const canDeal = state.ready.every((yes, i) => yes || i === me);
      txt('play', me == null ? 'Занять место' : canDeal ? 'Раздать карты' : state.ready[me] ? 'Отменить готовность' : 'Я готов');
    }
    lastSecond = -1;
    updateTimer();
    buttons();
  }
  function buttons() {
    if (!state || disposed) return;
    const { me, players, hand, deadline } = state;
    const l = limits(),
      locked = pending !== null || !l || !deadline || deadline <= Date.now();
    $('call').disabled = locked;
    $('raise').disabled = locked || !l.canRaise;
    $('fold').disabled = locked || !l.call;
    $('pause').disabled = pending !== null || (me != null && !!(hand && !hand.result));
    $('speed').disabled = pending !== null || me == null || !!(hand && !hand.result);
    $('play').disabled =
      pending !== null || (me == null ? players.length >= 6 : players.length < 2 || state.funds[me] < 10) || !!(hand && !hand.result);
    $('allinYes').disabled = locked;
    $('send').disabled = locked || !validSize();
  }
  function updateTimer() {
    const ms = Math.max(0, (state?.deadline || 0) - Date.now());
    const sec = Math.ceil(ms / 1000);
    if (sec === lastSecond) return;
    if (lastSecond > 5 && sec === 5 && limits()) sound.play({ cue: 'warning', gain: 0.35, rate: 1 });
    lastSecond = sec;
    $('timer').style.setProperty('--progress', clamp(ms / 25000) * 100 + '%');
    $('timer').classList.toggle('urgent', sec <= 5 && !!limits());
    txt('sec', sec);
    root.querySelectorAll('.clockRead').forEach((n) => (n.textContent = sec ? ' · ' + sec + ' с' : ''));
    if (!sec) buttons();
  }
  function resetBet() {
    confirmation = null;
    for (const id of ['danger', 'sizeDialog', 'pokerMoney']) if ($(id).open) $(id).close();
    deposit = null;
    $('previewCards').replaceChildren();
  }
  async function send(action, move, amount) {
    if (pending !== null || disposed || !state) return;
    const rev = state.rev;
    if (action === 'move' && (!limits() || state.deadline <= Date.now())) return;
    pending = rev;
    resetBet();
    buttons();
    alert.hidden = true;
    try {
      // Старый API отклоняет незнакомые поля. На новом подтверждаем только показанный предел.
      const consent = state.nextBigBlind != null && (action === 'join' || action === 'start')
        ? { maxBigBlind: action === 'join' ? entryBlind(amount) : nextBlind() } : {};
      await sendCommand({ action, rev, move, amount, ...consent });
    } catch (error) {
      if (disposed || pending !== rev) return;
      alert.hidden = false;
      alert.textContent = error.message || 'Ход не принят. Проверьте очередь и повторите.';
    } finally {
      if (!disposed && pending === rev) {
        pending = null;
        buttons();
      }
    }
  }
  function validSize() {
    const l = limits(),
      n = $('betSize').valueAsNumber;
    return l?.canRaise && Number.isInteger(n) && n >= l.min && n <= l.max;
  }
  function size(value, manual = false) {
    const l = limits();
    if (!l?.canRaise) return;
    if (!manual) $('betSize').value = String(Math.max(l.min, Math.min(l.max, value)));
    const n = $('betSize').valueAsNumber,
      ok = validSize();
    if (ok) $('range').value = String(n);
    $('minus').disabled = ok && n === l.min;
    $('plus').disabled = ok && n === l.max;
    root
      .querySelectorAll('[data-size]')
      .forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.size) === n)));
    txt(
      'predict',
      ok
        ? 'Добавите ' + fmt(n - state.hand.bet[state.me]) + ' · останется ' + fmt(l.max - n)
        : 'Введите целое число от ' + l.min + ' до ' + l.max,
    );
    txt('send', !ok ? 'Проверьте сумму' : n === l.max ? 'Олл-ин…' : 'Поставить до ' + fmt(n));
    buttons();
  }
  function openRaise() {
    const l = limits();
    if (!l?.canRaise || $('raise').disabled) return;
    const { hand: h, me } = state;
    txt('minus', '−' + h.bigBlind);
    txt('plus', '+' + h.bigBlind);
    $('minus').setAttribute('aria-label', 'Уменьшить на ' + h.bigBlind);
    $('plus').setAttribute('aria-label', 'Увеличить на ' + h.bigBlind);
    const top = Math.max(...h.bet);
    const opts = [
      [l.min, 'Мин.'],
      [top + Math.floor((h.pot + l.call) / 2), '½ банка'],
      [top + h.pot + l.call, 'Банк'],
      [l.max, 'Олл-ин'],
    ];
    const presets = new Map(opts.filter(([n]) => n >= l.min && n <= l.max));
    $('presets').replaceChildren(
      ...Array.from(presets, ([n, label]) => {
        const b = el('button', 'choice', label);
        b.dataset.size = n;
        b.append(el('br'), fmt(n));
        b.onclick = () => size(n);
        return b;
      }),
    );
    $('presets').style.gridTemplateColumns = 'repeat(' + presets.size + ',1fr)';
    $('previewCards').classList.toggle('four', $('palette').checked);
    $('previewCards').replaceChildren(
      ...h.board.map((c) => card(c)),
      ...($('mask').checked ? [] : h.pairs[me].map((c) => card(c, 'private'))),
    );
    txt('raiseTitle', top ? 'Повысить до' : 'Ставка');
    txt('note', 'Банк ' + fmt(h.pot) + ' · ответ ' + fmt(l.call) + ' · стек ' + fmt(h.stack[me]));
    for (const id of ['betSize', 'range']) {
      $(id).min = l.min;
      $(id).max = l.max;
    }
    size(l.min);
    $('sizeDialog').showModal();
  }
  function allIn(move) {
    confirmation = { rev: state.rev, move };
    txt('allInfo', 'Весь стек этой раздачи в банк · ' + fmt(state.hand.stack[state.me]) + ' GC.');
    $('danger').showModal();
    $('cancelAll').focus();
  }
  const buyIn = el('dialog');
  buyIn.id = 'pokerMoney';
  buyIn.setAttribute('aria-labelledby', 'buyTitle');
  buyIn.innerHTML = `
    <div class="flex">
      <h2 id="buyTitle">Занять место</h2>
      <button id="buyCancel" type="button" class="secondary">Отмена</button>
    </div>
    <p id="buyBalance"></p>
    <label for="buyAmount">Из кошелька за стол, GC</label>
    <input id="buyAmount" type="number" step="1" min="${POKER_BUY_IN_MIN}" inputmode="numeric" aria-describedby="buyHint">
    <div id="buyPresets"></div>
    <div id="buyHint" aria-live="polite"></div>
    <p id="buyBlinds" aria-live="polite"></p>
    <p id="buyLimit"></p>
    <p>Капитан берёт 7% после флопа, до трёх больших блайндов. Вход подтверждает первую раздачу. «Встать» возвращает остаток в кошелёк между раздачами. Если закрыть стол или выйти из голоса, место сохранится примерно на 90 секунд. Остаток вернётся, когда раздача закончится.</p>
    <button id="buyAccept" type="button" class="action primary">Подтвердить</button>
  `;
  root.querySelector('.shell').append(buyIn);
  let deposit = null;

  function tableRange() {
    return state.buyIn ?? { min: POKER_BUY_IN_MIN, max: POKER_BUY_IN_MAX };
  }
  function availableDeposit() {
    const stack = state.me == null ? 0 : state.funds[state.me];
    const range = tableRange();
    const min = state.me == null ? range.min : POKER_BUY_IN_MIN;
    return { stack, min, max: Math.min(state.wallet, range.max - stack) };
  }
  function previewBuyIn() {
    if (!deposit) return;
    const { stack, min, max } = availableDeposit();
    const input = $('buyAmount');
    input.min = String(min);
    input.max = String(Math.max(min, max));
    const n = input.valueAsNumber;
    const ok = Number.isInteger(n) && n >= min && n <= max;
    txt('buyBalance', 'Кошелёк ' + fmt(state.wallet) + ' GC · за столом ' + fmt(stack) + ' GC');
    txt('buyHint', ok
      ? 'Останется ' + fmt(state.wallet - n) + ' GC · за столом будет ' + fmt(stack + n) + ' GC'
      : max < min
        ? (stack > tableRange().max - min
          ? 'До лимита осталось меньше ' + fmt(POKER_BUY_IN_MIN) + ' GC.'
          : 'В кошельке нужно не менее ' + fmt(min) + ' GC.')
        : 'Введите целое число от ' + fmt(min) + ' до ' + fmt(max) + ' GC.');
    const joining = deposit.action === 'join';
    txt('buyBlinds', !ok ? '' : joining
      ? 'Блайнды ' + ceiling(entryBlind(n)) + ' GC · комиссия до ' + 3 * entryBlind(n) + ' GC'
      : 'Блайнды увидите перед раздачей');
    const explain = joining && state.nextBigBlind != null
      ? 'До раздачи один игрок ставит малый блайнд, другой — большой. Эти роли переходят по кругу. Суммы зависят от наименьшего остатка за столом и лимитов игроков. '
      : '';
    txt('buyLimit', explain + 'За раздачу можно потерять до ' + fmt(ok ? Math.min(state.maxRisk, stack + n) : state.maxRisk) + ' GC. Дневной лимит может снизить эту сумму.');
    txt('buyAccept', ok ? (deposit.action === 'join' ? 'Сесть за ' : 'Добавить ') + fmt(n) + ' GC' : 'Проверьте сумму');
    $('buyAccept').disabled = !ok || pending !== null;
    input.setAttribute('aria-invalid', String(!ok));
    for (const b of $('buyPresets').children) {
      b.setAttribute('aria-pressed', String(n === Number(b.dataset.sum)));
      b.disabled = Number(b.dataset.sum) > max;
    }
  }
  function openBuyIn() {
    if (!state || pending !== null || (state.hand && !state.hand.result) || buyIn.open) return;
    const { min, max } = availableDeposit();
    const initial = Math.max(min, Math.min(300, max));
    deposit = { action: state.me == null ? 'join' : 'topup', rev: state.rev };
    txt('buyTitle', state.me == null ? 'Занять место' : 'Докупить фишки');
    $('buyAmount').value = String(initial);
    drawPresets();
    previewBuyIn();
    buyIn.showModal();
    $('buyCancel').focus();
  }
  function drawPresets() {
    const { min, max } = availableDeposit();
    const amounts = [...new Set([min, 300, max].filter(n => n <= max && n >= min))];
    $('buyPresets').replaceChildren(...amounts.map(n => {
      const button = el('button', 'choice', fmt(n));
      button.type = 'button';
      button.dataset.sum = String(n);
      button.onclick = () => {
        $('buyAmount').value = String(n);
        previewBuyIn();
      };
      return button;
    }));
  }
  function confirmBuyIn() {
    if (!buyIn.open || !deposit || deposit.rev !== state?.rev || pending !== null) return;
    previewBuyIn();
    if (!$('buyAccept').disabled) return send(deposit.action, undefined, $('buyAmount').valueAsNumber);
  }
  $('buyCancel').onclick = () => buyIn.close();
  $('buyAccept').onclick = confirmBuyIn;
  $('buyAmount').oninput = previewBuyIn;
  buyIn.onkeydown = (event) => {
    if (event.key === 'Enter' && event.target !== $('buyCancel')) event.preventDefault();
  };
  buyIn.onclose = () => { if (!buyIn.open) deposit = null };
  $('play').onclick = () => state?.me == null ? openBuyIn() : send('start');
  $('pause').onclick = () => state?.me == null ? train() : send('leave');
  $('speed').onclick = openBuyIn;
  $('fold').onclick = () => send('move', 'fold');
  $('call').onclick = () => {
    const l = limits();
    if (!l) return;
    if (l.call === state.hand.stack[state.me]) allIn('call');
    else send('move', l.call ? 'call' : 'check');
  };
  $('raise').onclick = openRaise;
  $('range').oninput = (e) => size(e.target.valueAsNumber);
  $('betSize').oninput = () => size(null, true);
  $('minus').onclick = () => size((Number($('betSize').value) || 0) - bigBlind());
  $('plus').onclick = () => size((Number($('betSize').value) || 0) + bigBlind());
  $('send').onclick = () => {
    if (!$('sizeDialog').open || !validSize()) return;
    const n = $('betSize').valueAsNumber;
    if (n === limits().max) allIn(n);
    else send('move', n);
  };
  $('cancelAll').onclick = () => $('danger').close();
  $('allinYes').onclick = () => {
    if ($('danger').open && confirmation?.rev === state.rev) send('move', confirmation.move);
  };
  $('danger').onkeydown = (e) => {
    if (e.key === 'Enter') e.preventDefault();
  };
  $('options').onclick = () => $('optionsDialog').showModal();
  $('showHistory').onclick = $('showPot').onclick = () => $('history').showModal();
  $('unit').onclick = () => {
    $('bb').checked = !$('bb').checked;
    refresh();
  };
  for (const id of ['bb', 'palette', 'hint', 'reduce']) $(id).onchange = refresh;
  $('mask').onchange = () => {
    try {
      sessionStorage.setItem(maskKey, $('mask').checked ? '1' : '0');
    } catch { /* На время текущего подключения. */ }
    refresh();
  };
  root.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
  let remembered = sound.volume || 65;
  function soundControls() {
    const on = !!sound.volume;
    $('soundLevel').value = String(sound.volume);
    $('soundValue').textContent = sound.volume + '%';
    $('pokerSound').setAttribute('aria-pressed', String(on));
    const text = on ? 'Выключить звук стола' : 'Включить звук стола';
    $('pokerSound').title = text;
    $('pokerSound').setAttribute('aria-label', text);
    $('waves').style.display = on ? '' : 'none';
    $('muted').style.display = on ? 'none' : '';
  }
  $('pokerSound').onclick = () => {
    if (sound.volume) remembered = sound.volume;
    sound.setVolume(sound.volume ? 0 : remembered);
    soundControls();
  };
  $('soundLevel').oninput = (e) => {
    sound.setVolume(Number(e.target.value));
    soundControls();
  };

  function refresh() {
    resetBet();
    clearAnimation();
    render();
  }
  function clearAnimation() {
    effects = [];
    sounds = [];
    $('flight').replaceChildren();
    $('scene')
      .querySelectorAll('.skip')
      .forEach((e) => e.classList.remove('skip'));
    lastPaint = -Infinity;
  }
  // Match the position and velocity of the wing at the physical release point.
  function flight(node, beat, offset, j = 0) {
    const from = cast(viewport, beat, j);
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const turnOver = beat.type === 'board' || (node.classList.contains('card') && !node.classList.contains('backface'));
    const matrix = new host.DOMMatrix(
      host.getComputedStyle(node).transform === 'none' ? undefined : host.getComputedStyle(node).transform,
    );
    const angle = Math.atan2(matrix.b, matrix.a);
    const w = node.offsetWidth || box.width,
      h = node.offsetHeight || box.height;
    const target = { x: box.left - offset.left + box.width / 2, y: box.top - offset.top + box.height / 2 };
    const f = el('div', 'flightCard');
    f.style.width = w + 'px';
    f.style.height = h + 'px';
    f.style.fontSize = host.getComputedStyle(node).fontSize;
    f.append(el('div', 'backface'), turnOver ? node.cloneNode(true) : el('div', 'backface'));
    f.hidden = true;
    $('flight').append(f);
    node.classList.add('skip');
    effects.push((_, time) => {
      const p = (time - beat.start) / beat.ms;
      if (p < RELEASE) return;
      if (p >= 1) {
        f.hidden = true;
        node.classList.remove('skip');
        return;
      }
      const q = clamp((p - RELEASE) / (1 - RELEASE));
      const u = q * q * (3 - 2 * q),
        v = q * (1 - q) * (1 - q) * (1 - RELEASE);
      const x = from.x + (target.x - from.x) * u + from.vx * v - w / 2;
      const y = from.y + (target.y - from.y) * u + from.vy * v - h / 2;
      const sx = ((from.w / w) * (1 - u) + u) * (turnOver ? Math.abs(Math.cos(Math.PI * q)) : 1);
      const sy = (from.h / h) * (1 - u) + u;
      f.hidden = false;
      f.firstChild.hidden = q >= 0.5;
      f.lastChild.hidden = q < 0.5;
      f.style.transform =
        'translate3d(' +
        x +
        'px,' +
        y +
        'px,0) rotate(' +
        (from.rad * (1 - u) + angle * u) +
        'rad) scale(' +
        sx +
        ',' +
        sy +
        ')';
    });
  }
  function dealCards(beat, hand) {
    const n = state.players.length;
    const offset = $('scene').getBoundingClientRect();
    const order = Array.from({ length: n * 2 }, (_, k) => (hand.button + 1 + k) % n);
    const seats = order.map(slot);
    const ms = n === 2 ? 410 : n <= 4 ? 350 : 305;
    const takeDeck = { type: 'bet', s: { stage: 'Блайнды' }, who: 1, start: 690, ms: 270 };
    const sequence = [{ ...beat, ms: takeDeck.start }, takeDeck];
    for (let k = 0; k < order.length; k++) {
      const who = seats[k],
        j = Math.floor(k / n);
      const event = {
        type: 'deal',
        who,
        j,
        ordinal: k,
        lastDeal: k === order.length - 1,
        prevSeat: seats[k - 1],
        nextSeat: seats[k + 1],
        start: 960 + ms * k,
        ms,
      };
      const pocket = state.me === order[k] ? $('hole') : $('p' + who).querySelector('.pocket');
      sequence.push(event);
      if (pocket?.children[j]) flight(pocket.children[j], event, offset);
    }
    beat.sequence = sequence;
    beat.ms = 960 + ms * order.length;
    const input = limits() ? [{ type: 'input', who: 0, start: beat.ms - 30, ms: 30 }] : [];
    sounds = soundtrack([...sequence, ...input]);
    $('caption').classList.add('skip');
  }
  function animate(previous) {
    if (host.document.hidden || !state.hand || !previous || previous.rev + 1 !== state.rev || previous.me !== state.me)
      return;
    if (previous.round === state.round && previous.hand?.result) return;
    const h = state.hand,
      old = previous.hand,
      actor = old?.turn;
    const type = h.result
      ? 'award'
      : !old || previous.round !== state.round
        ? 'shuffle'
        : h.street !== old.street
          ? 'board'
          : h.out[actor]
            ? 'fold'
            : h.paid[actor] > old.paid[actor]
              ? 'bet'
              : 'check';
    const beat = {
      type,
      start: 0,
      ms: type === 'shuffle' ? 1000 : type === 'board' ? 680 : type === 'award' ? 850 : 500,
      who: actor == null ? -1 : slot(actor),
      s: { stage: streets[h.street], board: old?.board.length || 0 },
      n: h.board.length - (old?.board.length || 0),
      sum: actor == null ? 0 : h.paid[actor] - old.paid[actor],
    };
    start = host.performance.now();
    before = -1;
    effects = [beat];
    sounds = soundtrack(limits() ? [beat, { type: 'input', who: 0, start: 60, ms: 100 }] : [beat]);
    if ($('reduce').checked) return;
    if (type === 'shuffle' && viewport) dealCards(beat, h);
    if (type === 'board' && viewport) {
      const offset = $('scene').getBoundingClientRect();
      for (let j = 0; j < beat.n; j++) {
        const node = $('board').children[beat.s.board + j];
        flight(node, beat, offset, j);
      }
    }
    if (type === 'bet' || type === 'award') {
      const bank = $('pot').getBoundingClientRect(),
        offset = $('scene').getBoundingClientRect();
      const flights =
        type === 'bet' ? [[actor, beat.sum]] : h.result.payouts.map((n, i) => [i, n]).filter(([, n]) => n);
      for (const [index, value] of flights) {
        const seatBox = $('p' + slot(index)).getBoundingClientRect();
        const [from, to] = type === 'bet' ? [seatBox, bank] : [bank, seatBox];
        const parcel = el('div', 'parcel');
        parcel.append(...stackOf(value));
        $('flight').append(parcel);
        effects.push((p) => {
          const u = clamp((p - 0.12) / 0.65),
            k = u * u * (3 - 2 * u);
          const x = (from.x + from.width / 2) * (1 - k) + (to.x + to.width / 2) * k - offset.x;
          const y = (from.y + from.height / 2) * (1 - k) + (to.y + to.height / 2) * k - offset.y;
          parcel.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%,-50%)';
          parcel.style.opacity = String(Math.min(1, 8 * u, 8 * (1 - u)));
        });
      }
    }
  }
  function tick(now) {
    const t = now - start;
    const event = effects[0];
    const still = $('reduce').checked;
    updateTimer();
    if (event && t >= 0) {
      for (const hit of crossed(sounds, before, t)) sound.play(hit);
      before = t;
      if (t >= event.ms) clearAnimation();
    }
    if (viewport && (lastPaint === -Infinity || (!still && (effects.length || now - lastPaint >= 40)))) {
      const current = effects[0]?.sequence?.find((e) => t < e.start + e.ms) ?? effects[0];
      const p = current ? clamp((t - current.start) / current.ms) : 0;
      draw(current ?? { type: 'rest', who: -1 }, p, now, still);
      for (let j = 1; j < effects.length; j++) effects[j](p, t);
      lastPaint = now;
    }
    frame = host.requestAnimationFrame(tick);
  }
  function resize() {
    const width = root.host.clientWidth,
      height = root.host.clientHeight;
    if (!width || !height) return;
    const { width: w, height: h } = $('scene').getBoundingClientRect();
    const port = width <= 590 || (width <= 809 && width <= height),
      low = width > height && width >= 591 && height <= 610;
    const scaled = port ? Math.max(h, w * 1.67) : low ? Math.max(h, w * 0.49) : h;
    const u = (port ? scaled * 0.211 : scaled * 0.254 - (low ? (scaled - h) * 0.13 : 0)) / 241;
    if (u <= 0 || (viewport && viewport.u === u && viewport.w === w)) return;
    viewport = { w, u };
    const scale = Math.min(3, Math.max(1.7, host.devicePixelRatio));
    for (const canvas of [$('cap'), layer]) {
      canvas.style.width = 460 * u + 'px';
      canvas.style.height = 370 * u + 'px';
      canvas.width = Math.round(460 * u * scale);
      canvas.height = Math.round(370 * u * scale);
    }
    clearAnimation();
  }
  function visibility() {
    clearAnimation();
    sound.hide(host.document.hidden);
  }
  let observer;
  function connect(owner) {
    host = owner;
    viewport = null;
    host.document.addEventListener('visibilitychange', visibility);
    observer = new host.ResizeObserver(resize);
    observer.observe(root.host);
    visibility();
    resize();
    frame = host.requestAnimationFrame(tick);
  }
  function unbind() {
    host.cancelAnimationFrame(frame);
    observer.disconnect();
    host.document.removeEventListener('visibilitychange', visibility);
  }
  for (const name of ['pointerdown', 'keydown']) root.addEventListener(name, sound.warm, true);
  soundControls();
  sound.warm();
  connect(host);
  function update(next) {
    if (disposed || (state && next.rev < state.rev)) return;
    if (state && next.rev === state.rev && next.me === state.me) {
      const rangeChanged = state.buyIn?.min !== next.buyIn?.min || state.buyIn?.max !== next.buyIn?.max
        || state.nextBigBlind !== next.nextBigBlind;
      const refreshWallet = state.wallet !== next.wallet || state.maxRisk !== next.maxRisk;
      state = next;
      if (buyIn.open && (rangeChanged || refreshWallet)) drawPresets();
      if (rangeChanged && (!state.hand || state.hand.result)) render();
      else if (refreshWallet) accountLine();
      return;
    }
    const previous = state;
    if (next.hand?.result?.showdown) {
      const { tableId, round, me, players, hand } = next;
      lastShowdown = { tableId, round, me, players, hand };
    } else if (next.hand || next.round !== lastShowdown?.round || next.tableId !== lastShowdown?.tableId) {
      lastShowdown = null;
    }
    state = next;
    pending = null;
    alert.hidden = true;
    // Посадка соседа меняет ревизию. Сохраняем ввод, пока действие ещё применимо.
    const keepDeposit = buyIn.open && deposit && !next.deadline
      && previous?.round === next.round
      && (deposit.action === 'join'
        ? next.me == null && next.players.length < 6
        : next.me != null && previous.me != null && previous.funds[previous.me] === next.funds[next.me]);
    if (keepDeposit) {
      deposit.rev = next.rev;
      drawPresets();
    } else resetBet();
    clearAnimation();
    render();
    animate(previous);
  }
  return {
    update,
    moveTo(owner) {
      if (disposed || host === owner) return;
      unbind();
      sound.stop();
      connect(owner);
      markHand.moveTo(owner);
    },
    dispose() {
      disposed = true;
      state = null;
      lastShowdown = null;
      markHand.dispose();
      unbind();
      sound.close();
      for (const name of ['pointerdown', 'keydown']) root.removeEventListener(name, sound.warm, true);
      root.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
      root.replaceChildren();
    },
  };
}
