import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pokerBest, pokerDeck, pokerLimits, pokerStart, pokerStep, pokerView } from './pokerRules.js';
import type { PokerMove, PokerSetup, PokerState } from './pokerRules.js';

function setup(stacks: number[], prefix = ''): PokerSetup {
  const first = prefix ? prefix.split(' ') : [];
  return {
    stacks, button: stacks.length - 1, smallBlind: 5, bigBlind: 10, feePct: 7,
    deck: [...first, ...pokerDeck().filter(c => !first.includes(c))],
  };
}

function play(s: PokerState, ...moves: PokerMove[]): PokerState {
  for (const move of moves) {
    assert.notEqual(s.turn, null);
    const next = pokerStep(s, s.turn!, move);
    assert.ok(next, 'Допустимый ход ' + move + ' места ' + s.turn);
    s = next;
  }
  return s;
}

const rank = (s: string) => pokerBest(s.split(' '));
const sum = (items: number[]) => items.reduce((x, y) => x + y, 0);

describe('Карты холдема', () => {
  it('Принимает от двух до шести участников и ровно 52 разные карты', () => {
    const valid = setup([100, 100]);
    const deck = pokerDeck();
    assert.equal(pokerStart(valid).stack.length, 2);
    assert.equal(pokerStart(setup(Array(6).fill(10))).stack.length, 6);
    for (const bad of [
      { stacks: [100] }, { stacks: Array(7).fill(100) }, { stacks: [100, 0] }, { stacks: [1.1, 5] },
      { stacks: [Number.MAX_SAFE_INTEGER, 1] }, { feePct: -1 }, { feePct: 101 }, { feePct: 0.1 },
      { button: 2 }, { button: -1 }, { smallBlind: 0 }, { bigBlind: 5 }, { bigBlind: NaN },
      { deck: deck.slice(1) }, { deck: ['Ac', ...deck] }, { deck: ['Ac', ...deck.slice(1)] },
      { deck: ['ZZ', ...deck.slice(1)] },
    ]) assert.throws(() => pokerStart({ ...valid, ...bad }));
    assert.throws(() => rank('Qh Qh 2s 3d 7h'));
    assert.throws(() => rank('Qh Qs 9h 7d'));
    assert.throws(() => rank('Qh Qs 9h 7d 4s 2h 5d 6h'));
  });

  it('Упорядочивает все девять классов даже при старших картах в более слабой руке', () => {
    const samples = [
      'Ah Kh Qh Jd 9c', '2h 2c As Kc Qd', '3s 3d 2s 2h 4h', '2s 2h 2c 4d 3h',
      'Ac 2s 3d 4c 5d', '2c 3c 4c 5c 7c', '2c 2h 2d 3s 3h', '2s 2c 2h 2d 3c', 'Ac 2c 3c 4c 5c',
    ].map(rank);
    samples.forEach(({ category, score }, i) => {
      assert.equal(category, i);
      assert.ok(i === 0 || score > samples[i - 1].score);
    });
  });

  it('Учитывает туза в младшем стрите, все кикеры и старший из двух фул-хаусов', () => {
    assert.ok(rank('2s 3d 4c 5d 6d').score > rank('Ac 2s 3d 4c 5d').score);
    assert.ok(rank('As 2s 3s 4s 5s 6s 7d').score > rank('Ac 2c 3c 4c 5c').score);
    assert.ok(rank('As Ah Qc Jd 10s').score > rank('Ad Ac Qd Js 9h').score);
    assert.ok(rank('As 10s 7s 4s 3s').score > rank('Ah 10h 7h 4h 2h').score);
    assert.equal(rank('As Ah 7s 7c 7d Ac Ks').score, rank('Ah Ad Ac 7h 7c').score);
    assert.equal(rank('Kh Kd Qh Qc Js Jh 10d').score, rank('Ks Kc Qs Qd Jc').score);
    assert.equal(rank('As Ah Ac Ad 3s 2s 4h').score, rank('As Ah Ac Ad 4c').score);
  });
});

describe('Очередь ходов, ставки и приватность', () => {
  it('Вдвоём кнопка ставит малый блайнд и ходит первой до флопа, после флопа первой ходит другая сторона', () => {
    const start = pokerStart(setup([100, 100], '2c 3s 4s 5c 7c 8c 9s 10h 2d Jc Qc Kd'));
    assert.deepEqual([start.sb, start.bb, start.turn], [1, 0, 1]);
    assert.deepEqual(start.pairs, [['2c', '4s'], ['3s', '5c']]);
    const reply = play(start, 'call');
    assert.equal(reply.turn, 0);
    assert.deepEqual(pokerLimits(reply), { call: 0, min: 20, max: 100, canRaise: true });
    assert.equal(pokerStep(reply, 0, 'call'), null);
    assert.equal(pokerStep(reply, 0, 'fold'), null);
    const flop = play(reply, 'check');
    assert.equal(flop.turn, 0);
    assert.deepEqual(flop.board, ['8c', '9s', '10h']);
    assert.deepEqual(flop.bet, [0, 0]);
    const river = play(flop, 'check', 'check', 'check', 'check');
    assert.deepEqual(river.board, ['8c', '9s', '10h', 'Jc', 'Kd']);
    assert.equal(river.turn, 0);
    assert.equal(river.street, 3);
    assert.equal(start.pot, 15);
    assert.deepEqual(start.board, []);
  });

  it('Отклоняет чужой ход и повышение вне границ, принимает ровно минимум и максимум', () => {
    const s = pokerStart(setup([150, 100, 70]));
    assert.equal(s.turn, 2);
    assert.equal(pokerStep(s, 1, 'call'), null);
    for (const move of ['check', -1, 0, 19, 20.5, 71, NaN, Infinity] as const)
      assert.equal(pokerStep(s, 2, move), null);
    assert.equal(play(s, 20).pot, 35);
    const raised = play(s, 70);
    assert.deepEqual(pokerLimits(raised), { call: 65, min: 130, max: 150, canRaise: true });
    assert.equal(pokerStep(raised, 0, 129), null);
    assert.equal(play(raised, 130).lastRaise, 60);
    assert.equal(play(raised, 150).lastRaise, 80);
    assert.deepEqual(s.stack, [145, 90, 70]);
  });

  it('Короткий олл-ин позволяет ответить, но не открывает повторное повышение', () => {
    const s = pokerStart(setup([100, 100, 200, 49]));
    const opening = play(s, 30);
    assert.deepEqual(pokerLimits(opening), { call: 30, min: 49, max: 49, canRaise: true });
    const short = play(opening, 49);
    assert.equal(pokerLimits(short)?.min, 69);
    const reply = play(short, 'call', 'fold');
    assert.equal(reply.turn, 2);
    assert.equal(pokerLimits(reply)?.canRaise, false);
    assert.equal(pokerStep(reply, 2, 69), null);
    assert.equal(play(reply, 'call').street, 1);
    const full = play(pokerStart(setup([100, 100, 200, 50])), 30, 50, 'call', 'fold');
    assert.equal(pokerLimits(full)?.canRaise, true);
    assert.equal(play(full, 70).turn, 0);
  });

  it('Суммарное повышение на полный шаг открывает торг лишь местам, встретившим весь шаг', () => {
    const before = play(pokerStart(setup([50, 100, 100, 39, 100])), 30, 39, 'call', 50, 'fold');
    assert.equal(before.turn, 2);
    assert.deepEqual(pokerLimits(before), { call: 20, min: 70, max: 100, canRaise: true });
    const after = play(before, 'call');
    assert.equal(after.turn, 4);
    assert.equal(pokerLimits(after)?.canRaise, false);
    assert.equal(pokerLimits(play(before, 70))?.canRaise, true);
  });

  it('В торгах нужен полный большой блайнд, против единственного олл-ина достаточно фактической суммы', () => {
    const multi = pokerStart(setup([100, 7, 100]));
    assert.deepEqual(pokerLimits(multi), { call: 10, min: 20, max: 100, canRaise: true });
    const headsUp = pokerStart(setup([7, 100]));
    assert.equal(pokerLimits(headsUp)?.call, 2);
    assert.equal(pokerLimits(headsUp)?.canRaise, false);
    assert.equal(pokerStep(headsUp, 1, 100), null);
    assert.equal(play(headsUp, 'call').result?.gross, 14);
    const auto = pokerStart(setup([3, 100]));
    assert.equal(auto.turn, null);
    assert.equal(auto.board.length, 5);
    assert.deepEqual(auto.result?.refunds, [0, 2]);
  });

  it('Зритель не видит колоду, закрытые карты и доступные ходы. Пас не раскрывает руку даже после вскрытия', () => {
    const s = pokerStart(setup([10, 10, 10]));
    const viewer = pokerView(s, null);
    assert.deepEqual(viewer.pairs, [[], [], []]);
    assert.equal('deck' in viewer, false);
    assert.equal(viewer.limits, null);
    const own = pokerView(s, 2);
    assert.deepEqual(own.pairs, [[], [], s.pairs[2]]);
    assert.equal(own.limits?.call, 10);
    own.pairs[2].pop();
    assert.equal(s.pairs[2].length, 2);
    const done = play(s, 'fold', 'call');
    assert.deepEqual(pokerView(done, 2).pairs, [s.pairs[0], s.pairs[1], []]);
    assert.equal(pokerView(done, null).result?.hands[2], null);
  });
});

describe('Возврат, банки и комиссия Капитана', () => {
  it('До флопа победитель получает взносы, сдача возвращается, карты закрыты, комиссия нулевая', () => {
    const s = play(pokerStart(setup([100, 100, 100])), 30, 'fold', 'fold');
    assert.equal(s.result?.fee, 0);
    assert.deepEqual(s.result?.refunds, [0, 0, 20]);
    assert.deepEqual(s.result?.payouts, [0, 0, 25]);
    assert.deepEqual(s.stack, [95, 90, 115]);
    assert.deepEqual(pokerView(s, null).pairs, [[], [], []]);
    assert.equal(pokerStep(s, 2, 'check'), null);
    assert.equal(pokerLimits(s), null);
  });

  it('При вскрытии фул-хаус обыгрывает флеш, при пасе на ривере 70 возвращаются без комиссии', () => {
    const cards = 'Qc As 2c 3c 4c 5c Qd Ks 2d 3d 4d 5d 7h Qh Js 6s 8h 6d 9h 10s';
    const start = pokerStart(setup([1000, 1000, 1220, 695, 950, 1380], cards));
    const river = play(start, 'fold', 'fold', 'fold', 'fold', 30, 'call', 40, 'call', 60, 'call', 'check', 70);
    assert.equal(river.pot, 330);
    const call = play(river, 'call');
    assert.deepEqual(call.result!.hands.map(h => h?.category ?? null), [6, 5, null, null, null, null]);
    assert.deepEqual(call.result!.hands[0]!.cards, ['Qh', '6s', '6d', 'Qc', 'Qd']);
    assert.deepEqual([call.result!.gross, call.result!.fee, call.result!.payouts[0]], [400, 28, 372]);
    assert.deepEqual(call.stack.slice(0, 2), [1172, 800]);
    const fold = play(river, 'fold');
    assert.deepEqual([fold.result!.gross, fold.result!.fee, fold.result!.refunds[1]], [260, 18, 70]);
    assert.equal(fold.result!.showdown, false);
    assert.deepEqual(fold.stack.slice(0, 2), [870, 1112]);
  });

  it('Два побочных банка выигрывают разные места. Комиссия округляется один раз на всю раздачу', () => {
    const cards = 'Ac Kc Qc Jc As Ks Qs Js 5d 2d 3h 6d 9h 8s 10s 10h';
    const done = play(pokerStart(setup([10, 25, 40, 60], cards)), 40, 60, 'call', 'call');
    const result = done.result!;
    assert.equal(result.gross, 115);
    assert.deepEqual(result.pots.map(p => [p.amount, p.fee, p.winners]), [
      [40, 3, [0]], [45, 3, [1]], [30, 2, [2]],
    ]);
    assert.deepEqual(result.refunds, [0, 0, 0, 20]);
    assert.deepEqual(done.stack, [37, 42, 28, 20]);
  });

  it('При общей лучшей доске нечётная фишка идёт первому победителю слева от кнопки', () => {
    const cards = '2d 3d 4d 5d 6d 7d 2c 10h Jh Qh 3c Kh 4c Ah';
    const start = pokerStart({ ...setup([20, 20, 20], cards), feePct: 0 });
    const done = play(start, 'call', 'fold', 'check', 'check', 'check', 'check', 'check', 'check', 'check');
    assert.equal(done.result!.pots.length, 1);
    assert.deepEqual(done.result!.pots[0].winners, [1, 2]);
    assert.deepEqual(done.result!.payouts, [0, 13, 12]);
  });

  it('Ограничивает комиссию тремя большими блайндами и применяет выбранный процент', () => {
    for (const [amount, feePct, fee] of [[200, 5, 20], [200, 7, 28], [214, 7, 29], [215, 7, 30], [1000, 7, 30]]) {
      const done = play(pokerStart({ ...setup([amount, amount]), feePct }), amount, 'call');
      assert.equal(done.result!.fee, fee);
      assert.equal(sum(done.stack) + fee, 2 * amount);
    }
  });

  it('При разных кнопках, стеках и действиях раздача заканчивается с точным балансом', () => {
    let seed = 319;
    const pick = (n: number) => (seed = seed * 16807 % 2147483647) % n;
    for (let k = 0; k < 150; k++) {
      const stacks = Array.from({ length: 2 + k % 5 }, () => pick(100) + 1);
      const total = sum(stacks);
      let s = pokerStart({ ...setup(stacks), button: pick(stacks.length) });
      for (let i = 0; i < 80 && s.turn !== null; i++) {
        assert.equal(sum(s.stack) + s.pot, total);
        const { call, canRaise, min, max } = pokerLimits(s)!;
        const moves: PokerMove[] = call ? ['fold', 'call'] : ['check'];
        if (canRaise) moves.push(min, max);
        s = play(s, moves[pick(moves.length)]);
      }
      assert.ok(s.result);
      assert.equal(s.pot, 0);
      assert.equal(sum(s.stack) + s.result.fee, total);
      assert.equal(sum(s.result.refunds) + sum(s.result.payouts) + s.result.fee, sum(s.paid));
    }
  });
});

describe('Ступени блайндов живого стола', () => {
  it('переходит на следующий уровень ровно по самому короткому стеку и нижней границе резерва', async () => {
    const { pokerBigBlind } = await import('./pokerRules.js');
    assert.equal(pokerBigBlind([], 1500), 10);
    assert.equal(pokerBigBlind([100, 15_000], 10), 10);
    for (const [stack, previous, blind] of [
      [1500, 10, 20], [2500, 20, 30], [4000, 30, 50], [8000, 50, 100], [12_000, 100, 150],
    ]) {
      assert.equal(pokerBigBlind([15_000, stack - 1], 1500), previous);
      assert.equal(pokerBigBlind([stack, 15_000], 1500), blind);
      assert.equal(pokerBigBlind([15_000, 15_000], blind * 10 - 1), previous);
      assert.equal(pokerBigBlind([15_000, 15_000], blind * 10), blind);
    }
    assert.equal(pokerBigBlind([14_925, 15_075], 1500), 150);
  });

  it('при 75/150 не берёт комиссию до флопа и ограничивает её 450 при крупном банке', () => {
    const s = pokerStart({ ...setup([15_000, 15_000]), smallBlind: 75, bigBlind: 150 });
    assert.equal(play(s, 15_000, 'fold').result?.fee, 0);
    const showdown = play(s, 15_000, 'call').result!;
    assert.equal(showdown.fee, 450);
    assert.equal(sum(showdown.payouts), 30_000 - 450);
  });
});
