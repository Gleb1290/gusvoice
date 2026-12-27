import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';
import { eq } from 'drizzle-orm';
import Redis from 'ioredis';
import { coinBalances, coinLedger, gameRounds, serverEconomy, servers, users } from '../src/db/schema.js';
import { seasonId } from '../src/coinRules.js';
import type { GameTx } from '../src/gameMoney.js';
import { createTestDb, truncateAll, type TestDb } from './harness.js';

let t: TestDb;
let db: typeof import('../src/db/index.js').db;
let poker: typeof import('../src/pokerMoney.js');
let game: typeof import('../src/gameMoney.js');
const now = new Date('2026-10-28T20:59:59.999Z');
const midnight = new Date('2026-10-28T21:00:00Z');
const players = ['b', 'a'];

before(async () => {
  mock.method(Redis.prototype, 'connect', async () => {});
  mock.method(Redis.prototype, 'publish', async () => 0);
  t = await createTestDb();
  db = (await import('../src/db/index.js')).db;
  poker = await import('../src/pokerMoney.js');
  game = await import('../src/gameMoney.js');
  await t.raw.exec(`
    ALTER TABLE coin_ledger ALTER COLUMN created_at SET DEFAULT '2026-10-28T12:00:00Z'::timestamptz;
    ALTER TABLE game_stakes ALTER COLUMN created_at SET DEFAULT '2026-10-28T12:00:00Z'::timestamptz;
  `);
});
after(async () => {
  await t?.close();
  mock.restoreAll();
});

beforeEach(async () => {
  await truncateAll(t.raw);
  await db.insert(users).values(['a', 'b', 'bot'].map(id => ({
    id, username: id, displayName: id, passwordHash: 'synthetic-unused', bot: id === 'bot', verified: true,
  })));
  await db.insert(servers).values({ id: 's', name: 'Покер', ownerId: 'a' });
  await db.insert(serverEconomy).values({
    serverId: 's', enabled: true, gamesEnabled: true, gamesBetMax: 300, gamesDailyLossMax: 500,
  });
  await db.insert(coinBalances).values(players.map(userId => ({
    serverId: 's', userId, balance: 1500, earnedTotal: 41, seasonEarned: 31, seasonId: seasonId(new Date()),
  })));
  await db.insert(coinLedger).values(players.map(userId => ({
    id: userId, serverId: 's', userId, amount: 1500, reason: 'fixture',
  })));
  await db.insert(gameRounds).values({ serverId: 's', id: 'wheel', kind: 'wheel' });
});

const run = <T>(fn: (tx: GameTx) => Promise<T>) => db.transaction(fn);
const buy = (id: string, n = 500, op = 'sit', channel = 'c') =>
  run(tx => poker.pokerBuyIn(tx, 's', channel, id, n, op, now));
const cash = (id: string, op = 'leave') => run(tx => poker.pokerCashOut(tx, 's', 'c', id, op));
const reserve = (round = 'r', when = now) => run(tx => poker.pokerReserve(tx, 's', 'c', players, round, when));
const settle = (final: number[], fee: number, when = now) =>
  run(tx => poker.pokerSettle(tx, 's', 'c', players, 'r', final, fee, when));
const cancel = () => run(tx => poker.pokerRelease(tx, 's', 'c', 'r'));
const funds = () => poker.pokerFunds(db, 's', 'c');
const loss = (id: string, when = now) => game.lossTodayOf(db, 's', id, when);
const wheel = (amount: number) => run(tx => game.placeStake(tx, {
  serverId: 's', roundId: 'wheel', userId: 'a', amount, pick: 'red', now,
}));
async function sit() {
  for (const id of players) await buy(id);
}
async function balances() {
  const rows = await db.select().from(coinBalances).orderBy(coinBalances.userId);
  for (const wallet of rows) {
    const ledger = await db.select().from(coinLedger).where(eq(coinLedger.userId, wallet.userId));
    assert.equal(wallet.balance, ledger.reduce((sum, e) => sum + e.amount, 0), 'Баланс совпадает с журналом');
    assert.equal(wallet.earnedTotal, 41);
    assert.equal(wallet.seasonEarned, 31);
  }
  return rows.map(w => w.balance);
}

test('Вход и докупка не тратят суточный предел, повтор не двигает деньги', async () => {
  await db.update(coinBalances).set({ balance: 15_500 });
  await db.update(coinLedger).set({ amount: 15_500 });
  await assert.rejects(buy('a', 99), { code: 'bad-amount' });
  await buy('a', 100);
  await assert.rejects(buy('a', 100), { code: 'duplicate' });
  await assert.rejects(buy('a', 14_901, 'over'), { code: 'bad-amount' });
  await buy('a', 14_900, 'more');
  await assert.rejects(buy('a', 100, 'extra'), { code: 'bad-amount' });
  await assert.rejects(buy('b', 15_001), { code: 'bad-amount' });
  await buy('b', 15_000);
  assert.deepEqual(await balances(), [500, 500]);
  assert.equal(await loss('a'), 0);
  assert.equal(await cash('a'), 15_000);
  await assert.rejects(cash('a'), { code: 'duplicate' });
  assert.equal(await loss('a'), 0);
  assert.deepEqual(await balances(), [15_500, 500]);
});

test('Один сервер даёт одно место, боты и отключившие игры не могут внести деньги', async () => {
  await buy('a');
  await assert.rejects(buy('a', 500, 'other', 'other'), { code: 'already-seated' });
  await assert.rejects(buy('bot'), { code: 'bot' });
  await db.update(coinBalances).set({ gamesOptOut: true }).where(eq(coinBalances.userId, 'b'));
  await assert.rejects(buy('b'), { code: 'games-opted-out' });
  assert.deepEqual(await balances(), [1000, 1500]);
});

test('Банк 400 сжигает ровно 28, вне раздачи сохраняется остаток стека', async () => {
  await sit();
  assert.deepEqual(await reserve(), [300, 300]);
  await assert.rejects(cash('a'), { code: 'in-hand' });
  await assert.rejects(buy('a', 100, 'more'), { code: 'in-hand' });
  await assert.rejects(settle([472, 101], 28), { code: 'unbalanced' });
  assert.equal(await loss('a'), 300);
  await settle([472, 100], 28);
  await assert.rejects(settle([472, 100], 28));
  await assert.rejects(cancel());
  assert.equal(await loss('a'), 200);
  assert.equal(await loss('b'), 0);
  assert.equal(await cash('a'), 300);
  assert.equal(await cash('b'), 672);
  assert.deepEqual(await balances(), [1300, 1672]);
  assert.equal(await loss('a'), 200);
});

test('Занятые в покере 300 оставляют колесу ровно 200 дневного предела', async () => {
  await sit();
  await reserve();
  assert.deepEqual(await wheel(201), { ok: false, block: 'loss-limit' });
  assert.equal((await wheel(200)).ok, true);
  assert.equal(await loss('a'), 500);
  await cancel();
  assert.equal(await loss('a'), 200);
});

test('Ставка в колесе и личные ограничения уменьшают риск до раздачи', async () => {
  await sit();
  assert.equal((await wheel(210)).ok, true);
  await db.update(coinBalances).set({ gamesLossLimit: 9 }).where(eq(coinBalances.userId, 'b'));
  await assert.rejects(reserve(), { code: 'loss-limit' });
  assert.deepEqual((await funds()).map(f => f.risk), [0, 0]);
  await db.update(coinBalances).set({ gamesLossLimit: 10 }).where(eq(coinBalances.userId, 'b'));
  assert.deepEqual(await reserve(), [10, 290]);
});

test('Резерв пересекает полночь МСК, результат попадает ровно в сутки расчёта', async () => {
  await sit();
  await reserve();
  assert.equal(await loss('a', midnight), 300);
  await settle([472, 100], 28, midnight);
  assert.equal(await loss('a', now), 0);
  assert.equal(await loss('a', midnight), 200);
  assert.equal(await loss('a', new Date('2026-10-29T21:00:00Z')), 0);
});

test('Вчерашняя незакрытая ставка колеса уменьшает доступный стек один раз', async () => {
  await sit();
  await wheel(250);
  assert.deepEqual(await reserve('r', midnight), [300, 250]);
});

test('Отмена после выключения игр возвращает деньги без комиссии, старый номер руки закрыт', async () => {
  await sit();
  await reserve();
  await db.update(serverEconomy).set({ gamesEnabled: false });
  await cancel();
  await assert.rejects(cancel(), { code: 'duplicate' });
  await assert.rejects(reserve('next'), { code: 'games-off' });
  assert.equal(await loss('a'), 0);
  assert.equal(await cash('a'), 500);
  assert.equal(await cash('b'), 500);
  assert.deepEqual(await balances(), [1500, 1500]);
  await db.update(serverEconomy).set({ gamesEnabled: true });
  await buy('a', 500, 'again');
  await buy('b', 500, 'again');
  await assert.rejects(reserve(), { code: 'duplicate' });
});

test('Откат после списания или расчёта не оставляет частично проведённых операций', async () => {
  await assert.rejects(run(async tx => {
    await poker.pokerBuyIn(tx, 's', 'c', 'a', 500, 'sit', now);
    throw new Error('rollback');
  }), /rollback/);
  assert.deepEqual(await funds(), []);
  assert.deepEqual(await balances(), [1500, 1500]);
  await sit();
  await reserve();
  await assert.rejects(run(async tx => {
    await poker.pokerSettle(tx, 's', 'c', players, 'r', [472, 100], 28, now);
    throw new Error('rollback');
  }), /rollback/);
  assert.deepEqual((await funds()).map(f => f.risk), [300, 300]);
  await settle([472, 100], 28);
  assert.equal(await cash('a'), 300);
  assert.equal(await cash('b'), 672);
  assert.deepEqual(await balances(), [1300, 1672]);
});

test('Расчёт сверяет блайнд руки с резервом, база ограничивает комиссию тремя блайндами', async () => {
  for (const id of players) await buy(id,1500);
  const hand=await run(tx => poker.pokerReserve(tx,'s','c',players,'r',now,20));
  assert.deepEqual(hand,{limits:[300,300],bigBlind:20});
  const pay=(fee:number,bigBlind:number) => run(tx =>
    poker.pokerSettle(tx,'s','c',players,'r',[500,100-fee],fee,now,bigBlind));
  await assert.rejects(pay(60,30),{code:'unbalanced'});
  await assert.rejects(pay(61,20),{code:'unbalanced'});
  await assert.rejects(t.raw.exec('UPDATE poker_hands SET fee=61, settled_at=now()'),{code:'23514'});
  assert.deepEqual((await funds()).map(f=>f.risk),[300,300]);
  await pay(60,20);
  assert.deepEqual((await t.raw.query('SELECT big_blind,fee FROM poker_hands')).rows,[{big_blind:20,fee:60}]);
  assert.equal(await cash('a')+await cash('b'),2940);
  await t.raw.exec("INSERT INTO poker_hands(server_id,channel_id,round_id,started_at) VALUES ('s','c','old',now())");
  assert.deepEqual((await t.raw.query("SELECT big_blind FROM poker_hands WHERE round_id='old'")).rows,[{big_blind:10}]);
  await assert.rejects(t.raw.exec("UPDATE poker_hands SET fee=31,settled_at=now() WHERE round_id='old'"),{code:'23514'});
});
