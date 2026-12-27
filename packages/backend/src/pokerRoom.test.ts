import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PokerRoom, type PokerRoomCommand } from './pokerRoom.js';

function issue(room: PokerRoom, actor: string, action: PokerRoomCommand['action'], move?: PokerRoomCommand['move'], now = 100) {
  const { rev } = room.view(null);
  return room.command(actor, { id: String(rev), rev, action, move }, now);
}

function started(count = 2) {
  const room = new PokerRoom();
  for (let i = 0; i < count; i++) assert.equal(issue(room, String(i), 'join'), null);
  assert.equal(issue(room, '0', 'start'), null);
  return room;
}

describe('Учебный стол Капитана', () => {
  it('один участник не раздаёт, вдвоём платят оба блайнда, седьмой остаётся зрителем', () => {
    const room = new PokerRoom();
    assert.equal(issue(room, '0', 'join'), null);
    assert.equal(issue(room, '0', 'start'), 'too_few');
    assert.equal(issue(room, '0', 'join'), 'already_seated');
    assert.equal(issue(room, '1', 'join'), null);
    assert.equal(issue(room, '1', 'start'), null);
    assert.deepEqual(room.view(null).stacks, [995, 990]);
    assert.equal(room.view(null).hand?.pot, 15);
    const full = started(6);
    assert.equal(issue(full, '3', 'move', 'fold'), null);
    for (const actor of ['4', '5', '0', '1']) assert.equal(issue(full, actor, 'move', 'fold'), null);
    assert.equal(full.view(null).hand?.result?.fee, 0);
    assert.equal(issue(full, '6', 'join'), 'full');
    assert.equal(issue(full, '4', 'leave'), null);
    assert.equal(issue(full, '6', 'join'), null);
    assert.equal(full.view('6').me, 5);
  });

  it('шесть участников видят по разной паре, зритель не получает карт и на очереди только один игрок', () => {
    const room = started(6);
    const spectator = room.view(null);
    assert.deepEqual(room.view('guest'), spectator);
    assert.deepEqual(spectator.hand!.pairs.map(pair => pair.length), [0, 0, 0, 0, 0, 0]);
    assert.equal(spectator.hand!.limits, null);
    assert.equal('deck' in spectator.hand!, false);
    const cards: string[] = [];
    for (const name of spectator.players) {
      const { hand, me } = room.view(name);
      assert.equal(me, Number(name));
      assert.equal(hand!.pairs.flat().length, 2);
      cards.push(...hand!.pairs[me!]);
      assert.equal(Boolean(hand!.limits), hand!.turn === me);
    }
    assert.equal(new Set(cards).size, 12);
    spectator.players[0] = 'guest';
    spectator.stacks[1] = 0;
    spectator.hand!.pairs[0].push('As');
    assert.deepEqual(room.view('guest'), room.view(null));
    assert.deepEqual(room.view(null).hand!.pairs[0], []);
    assert.equal(room.view(null).stacks[1], 995);
  });

  it('зритель не начинает и не ходит, отказ не меняет ни срок, ни ревизию, ни фишки', () => {
    const room = started();
    const before = room.save();
    assert.equal(issue(room, 'guest', 'start'), 'not_seated');
    assert.equal(issue(room, 'guest', 'move', 100), 'not_seated');
    assert.equal(issue(room, 'guest', 'join'), 'in_hand');
    assert.equal(issue(room, '0', 'leave'), 'in_hand');
    assert.equal(issue(room, '1', 'start'), 'in_hand');
    assert.equal(issue(room, '1', 'move', 'check'), 'not_turn');
    assert.equal(issue(room, '0', 'move', 19), 'invalid_move');
    assert.equal(room.save(), before);
    assert.equal(issue(room, '0', 'move', 20), null);
  });

  it('повтор после перезапуска не дублирует ставку, конкурентный старый ход не проходит', () => {
    const room = started();
    const cmd = { id: 'key', rev: 3, action: 'move', move: 30 } as const;
    assert.equal(room.command('0', cmd, 150), null);
    const restored = PokerRoom.restore(room.save());
    assert.equal(restored.command('0', cmd, 160), null);
    assert.equal(restored.command('0', { ...cmd, move: 50 }, 160), 'id_conflict');
    assert.equal(restored.command('1', { ...cmd, move: 'call' }, 160), 'stale');
    assert.equal(restored.save(), room.save());
    assert.equal(restored.command('1', { ...cmd, move: 'call', rev: 4 }, 160), null);
    assert.equal(restored.view(null).hand!.pot, 60);
  });

  it('ровно по истечении 25 секунд против ставки автоматический пас, до него можно уравнять', () => {
    const room = started();
    assert.equal(room.view(null).deadline, 25100);
    assert.equal(room.tick(25099), false);
    const copy = PokerRoom.restore(room.save());
    assert.equal(issue(copy, '0', 'move', 'call', 25099), null);
    assert.equal(copy.view(null).deadline, 50099);
    assert.equal(issue(room, '0', 'move', 'call', 25100), 'stale');
    assert.equal(room.tick(25100), false);
    assert.equal(room.view(null).deadline, null);
    assert.deepEqual(room.view(null).stacks, [995, 1005]);
    assert.deepEqual(room.view(null).hand!.pairs, [[], []]);
  });

  it('без ставки таймер делает чек, после простоя следующий ход длится полные 25 секунд', () => {
    const room = started();
    assert.equal(issue(room, '0', 'move', 'call'), null);
    assert.equal(room.tick(100000), true);
    assert.equal(room.view(null).hand!.street, 1);
    assert.equal(room.view(null).deadline, 125000);
    assert.equal(room.tick(100000), false);
    assert.equal(room.tick(125000), true);
    assert.equal(room.view(null).hand!.turn, 0);
  });

  it('перезапуск сохраняет закрытые карты, доску, таймер и остаток колоды до вскрытия', () => {
    const a = started();
    assert.equal(issue(a, '0', 'move', 200), null);
    assert.equal(issue(a, '1', 'move', 'call'), null);
    const b = PokerRoom.restore(a.save());
    for (let i = 0; i < 6; i++) {
      for (const name of ['0', '1', null]) assert.deepEqual(a.view(name), b.view(name));
      for (const room of [a, b]) assert.equal(issue(room, String(1 - i % 2), 'move', 'check'), null);
    }
    assert.deepEqual(a.view(null), b.view(null));
    const { hand, stacks } = a.view(null);
    assert.equal(hand!.result!.gross, 400);
    assert.equal(hand!.result!.fee, 28);
    assert.equal(stacks[0] + stacks[1], 1972);
    assert.equal(hand!.pairs.flat().length, 4);
    assert.equal(issue(a, '1', 'start'), null);
    assert.equal(a.view(null).hand!.button, 1);
    assert.equal(a.view(null).round, 2);
    assert.deepEqual(a.view(null).hand!.pairs, [[], []]);
  });

  it('после выхода дилера кнопка достаётся следующему и при пересадке прошлая рука уже недоступна', () => {
    const room = started(3);
    assert.equal(issue(room, '0', 'move', 'fold'), null);
    assert.equal(issue(room, '1', 'move', 'fold'), null);
    assert.equal(issue(room, '0', 'leave'), null);
    assert.equal(issue(room, 'guest', 'join'), null);
    assert.equal(room.view('guest').hand, null);
    assert.deepEqual(room.view(null).stacks, [995, 1005, 1000]);
    const next = PokerRoom.restore(room.save());
    assert.equal(issue(next, 'guest', 'start'), null);
    assert.equal(next.view('1').me, next.view(null).hand!.button);
  });

  it('олл-ин завершается вскрытием и комиссия ограничена тремя большими блайндами', () => {
    const room = started();
    assert.equal(issue(room, '0', 'move', 1000), null);
    assert.equal(issue(room, '1', 'move', 'call'), null);
    const { hand, stacks } = room.view(null);
    assert.equal(hand!.result!.fee, 30);
    assert.equal(stacks[0] + stacks[1], 1970);
    const restored = PokerRoom.restore(room.save());
    assert.equal(issue(restored, '1', 'start'), null);
    assert.deepEqual(restored.view(null).stacks, [(stacks[0] || 1000) - 10, (stacks[1] || 1000) - 5]);
  });

  it('повреждённая копия с незаконным ходом или без срока не возобновляет игру', () => {
    const room = started();
    const data = JSON.parse(room.save());
    assert.throws(() => PokerRoom.restore(JSON.stringify({ ...data, deadline: null })));
    data.deal.moves.push('check');
    assert.throws(() => PokerRoom.restore(JSON.stringify(data)));
    assert.deepEqual(PokerRoom.restore(room.save()).view(null), room.view(null));
  });
});

describe('Подтверждённые блайнды денежного стола', () => {
  function pair(maxBigBlind?: number) {
    const room = new PokerRoom(true);
    for (const [rev, actor] of ['a', 'b'].entries()) {
      const cmd = { id: actor, rev, action: 'join' as const, amount: 15_000, maxBigBlind };
      assert.equal(room.command(actor, cmd, 100), null);
    }
    return room;
  }

  it('восстанавливает ставку, очередь и допустимые ходы из новой руки без пересчёта по резерву', () => {
    const room = pair(150);
    const cmd = { id: 'deal', rev: 2, action: 'start' as const, maxBigBlind: 150 };
    assert.equal(room.command('a', cmd, 100, [1500, 1499], 150), 'unfunded');
    assert.equal(room.command('a', cmd, 100, [1500, 1500], 150), null);
    assert.equal(issue(room, 'a', 'move', 300), null);
    const restored = PokerRoom.restore(room.save(), true);
    assert.deepEqual(restored.view('b'), room.view('b'));
    assert.equal(restored.view('b').hand?.limits?.min, 450);
    const bad = JSON.parse(room.save());
    bad.deal.bigBlind = 75;
    assert.throws(() => PokerRoom.restore(JSON.stringify(bad), true));
  });

  it('старая готовность и старая сохранённая раздача остаются на 5/10 даже с большими стеками', () => {
    const old = JSON.parse(pair().save());
    delete old.readyBlind;
    const room = PokerRoom.restore(JSON.stringify(old), true);
    const cmd = { id: 'deal', rev: 2, action: 'start' as const, maxBigBlind: 150 };
    assert.equal(room.blindCeiling(), 10);
    assert.equal(room.command('a', cmd, 100, [1500, 1500], 150), 'invalid');
    assert.equal(room.command('a', cmd, 100, [1500, 1500]), null);
    const saved = JSON.parse(room.save());
    delete saved.deal.bigBlind;
    const restored = PokerRoom.restore(JSON.stringify(saved), true);
    assert.deepEqual(restored.view('a'), room.view('a'));
    assert.equal(restored.view('a').hand?.pot, 15);
  });

  it('докупка не подменяет согласие, произвольный уровень и повтор с другим потолком отклоняются', () => {
    const room = pair(30);
    assert.equal(room.command('a', {id:'a',rev:0,action:'join',amount:15_000,maxBigBlind:150}, 100), 'id_conflict');
    assert.equal(room.command('a', {id:'more',rev:2,action:'topup',amount:100,maxBigBlind:150}, 100), 'invalid');
    const cmd = { id:'deal', rev:2, action:'start' as const, maxBigBlind:150 };
    assert.equal(room.command('a', {...cmd, maxBigBlind:31}, 100, [1500, 1500], 30), 'invalid');
    assert.equal(room.command('a', cmd, 100, [1500, 1500], 50), 'invalid');
    assert.equal(room.command('a', cmd, 100, [1500, 1500], 30), null);
    assert.equal(room.command('a', cmd, 100), null);
    assert.equal(room.command('a', {...cmd,maxBigBlind:30}, 100), 'id_conflict');
    assert.equal(room.view('a').hand?.pot, 45);
  });
});
