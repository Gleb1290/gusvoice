import { pokerDeck, pokerStart, pokerStep, pokerLimits, type PokerMove, type PokerLimits } from '@gusvoice/shared';
import type { Beat } from './soundtrack';

// Постановка задаёт колоду и выбор соперников. Право хода и расчёт принадлежат правилам холдема.
export const names = ['Вы', 'Риф', 'Штиль', 'Лоцман', 'Боцман', 'Искра'];
const prefix = [
  'Qc',
  'As',
  '2c',
  '3c',
  '4c',
  '5c',
  'Qd',
  'Ks',
  '2d',
  '3d',
  '4d',
  '5d',
  '7h',
  'Qh',
  'Js',
  '6s',
  '8h',
  '6d',
  '9h',
  '10s',
];
const startChips = [1000, 1000, 1220, 695, 950, 1380];
const initial = pokerStart({
  button: 5,
  stacks: startChips,
  smallBlind: 5,
  bigBlind: 10,
  feePct: 7,
  deck: [...prefix, ...pokerDeck().filter((c) => !prefix.includes(c))],
});
export const pairs = initial.pairs;
export const cards = [...prefix.slice(13, 16), prefix[17], prefix[19]];
export const suitNames = {
  s: ['♠', 'spade', 'пик'],
  d: ['♦', 'diamond', 'бубен'],
  c: ['♣', 'club', 'треф'],
  h: ['♥', 'heart', 'червей'],
};
const streets = ['До флопа', 'Флоп', 'Тёрн', 'Ривер'];
export const filmMoves: PokerMove[] = [30, 40, 60, 'check', 'call'];
type Frame = {
  stack: number[];
  bet: number[];
  tags: string[];
  held: number[];
  out: boolean[];
  pot: number;
  fee: number;
  paid: number;
  log: [string, string, number][];
  stage: string;
  street: number;
  board: number;
  face: boolean;
  show: boolean;
  win: number | null;
  gross: number;
  choices: PokerLimits | null;
};
type Event = Beat & { title: string; s: Frame; n?: number; choice?: PokerMove };
export function limits(s: Frame) {
  const { call, min, max, canRaise } = s.choices ?? { call: 0, min: 0, max: 0, canRaise: false };
  const half = Math.min(max, Math.max(min, s.bet[1] + Math.floor((s.pot + call) / 2)));
  const full = Math.min(max, Math.max(min, s.bet[1] + s.pot + call));
  return { call, min, max, half, full, canRaise };
}
export function choices(s: Frame, x: PokerMove) {
  if (!s.choices) return false;
  const { call, min, max, canRaise } = limits(s);
  return (
    (call > 0 ? x === 'call' || x === 'fold' : x === 'check') ||
    (canRaise && typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max)
  );
}
export function story(moves: PokerMove[] = [], movie = false) {
  let hand = initial;
  const move = (i: number, action: PokerMove) => {
    const next = pokerStep(hand, i, action);
    if (!next) throw Error('Недопустимый ход в сценарии');
    hand = next;
  };
  const timeline: Event[] = [],
    s: Frame = {
      gross: 0,
      choices: null,
      stack: [...startChips],
      bet: Array(6).fill(0),
      tags: Array(6).fill(''),
      held: Array(6).fill(0),
      out: Array(6).fill(false),
      pot: 0,
      fee: 0,
      paid: 0,
      log: [],
      stage: 'Посадка',
      street: 0,
      board: 0,
      face: false,
      show: false,
      win: null,
    };
  let now = 0,
    index = 0;
  const total = startChips.reduce((a, b) => a + b, 0);
  function beat(
    type: string,
    ms: number,
    title: string,
    who = -1,
    params: Partial<Pick<Event, 'tag' | 'sum' | 'j' | 'n' | 'choice'>> = {},
  ) {
    if (s.stack.reduce((a, b) => a + b, 0) + s.pot + s.fee !== total || s.pot < 0 || s.stack.some((n) => n < 0))
      throw Error('Несходящийся банк');
    timeline.push({ type, ms, title, who, start: now, s: structuredClone(s), ...params });
    now += ms;
  }
  function log(t: string) {
    s.log.push([s.stage, t, s.pot]);
  }
  function pay(i: number, n: number, label: string, ms = 780) {
    if (s.stage !== 'Блайнды') move(i, n === pokerLimits(hand)?.call ? 'call' : s.bet[i] + n);
    if (!Number.isInteger(n) || n <= 0 || n > s.stack[i]) throw Error('Некорректная ставка');
    const all = n === s.stack[i];
    const tag = all ? 'Олл-ин ' + n : label;
    beat('bet', ms, names[i] + ' · ' + tag, i, { sum: n, tag });
    s.stack[i] -= n;
    s.bet[i] += n;
    s.pot += n;
    s.tags[i] = tag;
    log(names[i] + ' · ' + tag + (label.startsWith('До ') ? ' (+' + n + ')' : ''));
  }
  function check(i: number) {
    move(i, 'check');
    beat('check', 620, names[i] + ' · Чек', i);
    s.tags[i] = 'Чек';
    log(names[i] + ' · Чек');
  }
  function muck(i: number, late = false) {
    move(i, 'fold');
    beat('fold', i === 0 ? 810 : 485, names[i] + (late ? ' · Время вышло' : ' · Пас'), i);
    s.held[i] = 0;
    s.out[i] = true;
    s.tags[i] = 'Пас';
    if (i < 2) log(names[i] + (late ? ' · Время вышло, пас' : ' · Пас'));
  }
  function settle(fold = false) {
    const result = hand.result;
    if (!result) throw Error('Расчёт до конца раздачи');
    const winner = result.payouts.findIndex((n) => n > 0);
    if (fold) {
      const n = result.refunds[1];
      if (n > 0) {
        beat('refund', 940, 'Возврат Рифу · ' + n, 1, { sum: n });
        s.stack[1] += n;
        s.pot -= n;
        s.bet[1] -= n;
        log('Неуравнённая часть ставки возвращена · ' + n);
      }
      s.stage = 'Без вскрытия';
      beat('collect', 610, 'Риф не показывает карты', 1);
      s.held[1] = 0;
      s.tags[1] = 'Победа';
      beat('stay', 790, 'Риф забирает банк', 1);
    } else {
      s.stage = 'Вскрытие';
      beat('reveal', 940, 'Риф открывает карты', 1);
      s.show = true;
      s.tags[1] = 'Флеш';
      beat('stay', 1370, 'Риф · флеш от туза', 1);
      s.tags[0] = 'Фул-хаус';
      s.win = 0;
      beat('point', 1970, 'Фул-хаус старше флеша', 0);
    }
    s.win = winner;
    s.gross = s.pot;
    const { fee } = result;
    if (fee) {
      beat('fee', 1070, 'Комиссия Капитана · ' + fee, -1, { sum: fee });
      s.fee = fee;
      s.pot -= fee;
      log('Комиссия Капитана · ' + fee);
    }
    beat('award', 1370, (winner ? 'Риф получает ' : 'Вы получаете ') + s.pot + ' GC', winner, { sum: s.pot });
    s.paid = s.pot;
    s.stack[winner] += s.paid;
    s.pot = 0;
    s.tags[winner] = 'Победа';
    if (s.paid !== result.payouts[winner] || s.stack.some((n, i) => n !== hand.stack[i]))
      throw Error('Стек разошёлся с расчётом');
    log((winner ? 'Риф получает ' : 'Вы получаете ') + s.paid + ' GC');
    s.stage = 'Итог';
    beat('done', 2000, winner ? 'Банк у Рифа' : 'Победа', winner);
  }
  function decision() {
    if (hand.turn !== 0) throw Error('Очередь хода нарушена');
    s.choices = pokerLimits(hand);
    if (index === moves.length) {
      beat('input', 0, 'Ваш ход', 0);
      return null;
    }
    const x = moves[index++];
    if (!choices(s, x)) throw Error('Недоступный ход');
    if (movie) beat('think', 1080, 'Ваш ход', 0, { choice: x });
    s.choices = null;
    return x;
  }
  function result() {
    return { events: timeline, duration: now, last: timeline.at(-1)!, used: index };
  }
  beat('shuffle', 1900, 'Капитан снимает колоду');
  s.stage = 'Блайнды';
  pay(0, 5, 'МБ 5', 625);
  pay(1, 10, 'ББ 10', 625);
  s.stage = 'Раздача';
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 6; i++) {
      beat(
        'deal',
        [620, 610, 560, 580, 570, 590][i] + (i === 0 ? 80 : 0) + (j ? 0 : 20),
        'Круг ' + (j + 1) + ' из 2 · ' + names[i],
        i,
        { j },
      );
      s.held[i]++;
    }
  beat('peek', 680, 'Ваши карты', 0);
  s.face = true;
  s.stage = streets[0];
  beat('stay', 690, 'До флопа · банк 15');
  for (let i = 2; i < 6; i++) muck(i);
  log('Штиль, Лоцман, Боцман и Искра сыграли пас');
  for (let k = 0; k < 4; k++) {
    if (k) {
      s.tags[0] = s.tags[1] = '';
      s.bet.fill(0);
      s.street = k;
      s.stage = streets[k];
      beat('burn', 580, 'Капитан снимает верхнюю карту');
      beat(
        'board',
        k === 1 ? 1650 : 1270,
        ['', 'Капитан открывает флоп', 'Четвёртая карта', 'Последняя карта'][k],
        -1,
        { n: k === 1 ? 3 : 1 },
      );
      s.board = k + 2;
      log(
        'На столе ' +
          cards
            .slice(0, s.board)
            .map((c) => c.slice(0, -1) + suitNames[c.slice(-1) as keyof typeof suitNames][0])
            .join(' '),
      );
      beat('stay', 815, streets[k] + ' · банк ' + s.pot);
    }
    if (s.stack[0] === 0) continue;
    let x = decision();
    if (x === null) return result();
    if (x === 'check') {
      check(0);
      const n = Math.min(s.stack[1], [0, 40, 60, 70][k]);
      pay(1, n, 'Ставка ' + n);
      beat('stay', 515, 'Ответить · ' + n + ' GC', 1);
      x = decision();
      if (x === null) return result();
    }
    if (x === 'fold') {
      muck(0);
      settle(true);
      return result();
    }
    if (x === 'call') {
      const n = s.bet[1] - s.bet[0];
      pay(0, n, 'Колл ' + n);
      if (!k) check(1);
    } else {
      if (typeof x !== 'number') throw Error('После ставки возможны только пас, колл или повышение');
      pay(0, x - s.bet[0], s.bet[1] ? 'До ' + x : 'Ставка ' + x);
      beat('stay', 420, 'Риф думает', 1);
      const n = x - s.bet[1];
      pay(1, n, 'Колл ' + n);
    }
    if (s.stack[0] !== s.stack[1]) throw Error('Незакрытые ставки');
    beat('stay', 650, 'Банк · ' + s.pot);
  }
  settle();
  return result();
}
export function moment(reel: ReturnType<typeof story>, at: number): [Event, number] {
  let i = reel.events.length - 1;
  while (i > 0 && reel.events[i].start > at) i--;
  const e = reel.events[i];
  return [e, e.ms ? Math.min(1, Math.max(0, (at - e.start) / e.ms)) : 1];
}
