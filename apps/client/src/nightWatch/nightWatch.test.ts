import assert from 'node:assert/strict';
import { it } from 'node:test';
import { type WheelRoundDto, WHEEL_SECTORS } from '@gusvoice/shared';
import { type WheelView } from '../wheelRules';
import { spins, pathFor } from './motion';
import { presentation, shotTime } from './presentation';

const iso = (ms: number) => new Date(ms).toISOString();
const locked: WheelRoundDto = { id: 'one', state: 'locked', lockAt: iso(0), settleAt: iso(6000),
  sector: 12, commit: 'a', bets: [{ userId: 'player', pick: 1, amount: 25 }, { userId: 'player', pick: 5, amount: 100 }] };
const view: WheelView = { enabled: true, serverId: 'a', round: null, betMax: 300, jackpot: 4, serverNow: iso(6000),
  cooldownUntil: iso(16000), skewMs: 100, last: { id: 'one', sector: 12, seed: 'b', commit: 'a', settledAt: iso(6000),
    jackpotHit: true, jackpotPaid: 990, winners: [
      { userId: 'player', pick: 5, payout: 575 }, { userId: 'other', pick: 'jackpot', payout: 790 },
      { userId: 'player', pick: 'jackpot', payout: 200 },
    ] } };

it('все пары секторов заканчиваются точно под пером, каждый штырёк проходит один раз', () => {
  const size = WHEEL_SECTORS.length, step = 360 / size;
  for (let from = 0; from < size; from++) for (let to = 0; to < size; to++) {
    const path = spins[pathFor(from, to)];
    assert.equal(path.state(0)[0], 0);
    const [angle, tip, speed] = path.state(6);
    const turns = (angle + (to - from) * step) / 360;
    assert.ok(Math.abs(turns - Math.round(turns)) < 1e-8);
    assert.deepEqual([tip, speed], [0, 0]);
    assert.equal(path.hits.length, Math.round(angle / step));
    path.hits.forEach((time, i) => {
      assert.ok(time > (path.hits[i - 1] ?? 0) && time < 6);
      assert.ok(Math.abs(path.state(time)[0] - ((i + .5) * step + 1.1)) < .001);
    });
  }
});
it('после возврата из фона часы догоняют сектор, но выплата ждёт ответа', () => {
  const f = presentation({ ...view, round: locked, last: null }, null, 'player', 2900);
  assert.equal(shotTime(f, 2900, false), 5.5);
  assert.ok(shotTime(f, 12000, false) < 8.5);
  assert.equal(f.result, null);
  assert.equal(f.pay, 0);
});
it('участник видит отдельно число, долю и чистый результат по всем своим ставкам', () => {
  const f = presentation(view, locked, 'player', 5900);
  assert.deepEqual([f.hit, f.share, f.pay, f.stake, f.net], [575, 200, 775, 125, 650]);
  assert.equal(shotTime(f, 5900, false), 8.5);
  assert.equal(shotTime(f, 5900, true), shotTime(f, 8900, true));
});
it('поздний вход сохраняет выплату, но не выдумывает ставки из другого раунда', () => {
  const f = presentation(view, { ...locked, id: 'two' }, 'player', 6500);
  assert.deepEqual([f.stake, f.net, f.pay], [null, null, 775]);
  const spectator = presentation(view, locked, 'visitor', 6500);
  assert.deepEqual([spectator.stake, spectator.share, spectator.oldPool], [0, 0, 990]);
});
it('окно результата заканчивается по серверным часам без повтора джекпота', () => {
  assert.equal(presentation(view, locked, 'player', 15899).mode, 'jackpot');
  const idle = presentation(view, locked, 'player', 15900);
  assert.equal(idle.result, null);
  assert.equal(idle.from, 12);
  assert.equal(shotTime(idle, 15900, false), .08);
});
