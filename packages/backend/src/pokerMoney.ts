import { eq, sql } from 'drizzle-orm';
import { serverEconomy } from './db/schema.js';
import { POKER_BUY_IN_MAX, POKER_BUY_IN_MIN, isPokerBigBlind, pokerBigBlind } from '@gusvoice/shared';
import { dayStart } from './coinRules.js';
import { applyCoins, isBotUser, lockWallet } from './coins.js';
import { lockWallets, stakeCheckFor, type GameTx } from './gameMoney.js';
import { stakeBlock } from './gameMoneyRules.js';

/** Вызывающий блокирует стол, все операции и сохранение состояния выполняет в одной транзакции.
 * При любой ошибке нужен откат. Уведомления о кошельке уходят только после коммита. */
export class PokerMoneyError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'PokerMoneyError';
  }
}

type Fund = { userId: string; balance: number; risk: number };

function requireMoney(ok: unknown, code: string): asserts ok {
  if (!ok) throw new PokerMoneyError(code);
}

function key(id: string) {
  requireMoney(typeof id === 'string' && id.trim() && id.length <= 256, 'invalid');
}

function participants(ids: string[]) {
  requireMoney(ids.length >= 2 && ids.length <= 6 && new Set(ids).size === ids.length, 'invalid');
  ids.forEach(key);
}

export async function pokerFunds(tx: GameTx, serverId: string, channelId: string): Promise<Fund[]> {
  const { rows } = await tx.execute<Fund>(sql`
    SELECT user_id AS "userId", balance, risk FROM poker_funds
    WHERE server_id = ${serverId} AND channel_id = ${channelId}
    ORDER BY user_id`);
  return rows;
}

// Проверка после блокировки кошелька. Второй рубеж при повторах — уникальный индекс журнала.
async function fresh(tx: GameTx, serverId: string, channelId: string, userId: string, opId: string, reason: string) {
  key(opId);
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM coin_ledger
    WHERE server_id = ${serverId} AND user_id = ${userId}
      AND reason IN ('poker.buyin', 'poker.cashout') AND reason = ${reason}
      AND data->>'channelId' = ${channelId} AND data->>'opId' = ${opId} LIMIT 1`);
  requireMoney(!rows.length, 'duplicate');
}

/** Размер входа независим от размера ставки. Проверяем право поставить хотя бы большой блайнд. */
export async function pokerBuyIn(
  tx: GameTx, serverId: string, channelId: string, userId: string, amount: number, opId: string, now: Date,
): Promise<void> {
  requireMoney(Number.isInteger(amount) && amount >= POKER_BUY_IN_MIN && amount <= POKER_BUY_IN_MAX, 'bad-amount');
  // Строка настроек заблокирована до конца покупки. Изменение диапазона не трогает
  // уже внесённые монеты и не влияет на доступность их вывода.
  const [range] = await tx.select({ min: serverEconomy.pokerBuyInMin, max: serverEconomy.pokerBuyInMax })
    .from(serverEconomy).where(eq(serverEconomy.serverId, serverId)).for('share');
  requireMoney(range, 'games-off');
  const wallet = await lockWallet(tx, serverId, userId);
  requireMoney(wallet, 'bot');
  await fresh(tx, serverId, channelId, userId, opId, 'poker.buyin');
  const check = await stakeCheckFor(tx, { serverId, userId, amount: 10, pick: 'poker' }, false, wallet, now);
  const block = stakeBlock(check);
  if (block) throw new PokerMoneyError(block);
  requireMoney(wallet.balance >= amount, 'poor');
  const { rows: [seat] } = await tx.execute<{ channel: string; balance: number; risk: number }>(sql`
    SELECT channel_id AS channel, balance, risk FROM poker_funds
    WHERE server_id = ${serverId} AND user_id = ${userId} FOR UPDATE`);
  if (seat) {
    requireMoney(seat.channel === channelId, 'already-seated');
    requireMoney(!seat.risk, 'in-hand');
    requireMoney(seat.balance + amount <= POKER_BUY_IN_MAX, 'bad-amount');
    requireMoney(seat.balance + amount <= range.max, 'buy-in-changed');
  } else {
    requireMoney(amount >= range.min && amount <= range.max, 'buy-in-changed');
  }
  await tx.execute(sql`
    INSERT INTO poker_funds(server_id, channel_id, user_id, balance)
    VALUES (${serverId}, ${channelId}, ${userId}, ${amount})
    ON CONFLICT (server_id, user_id) DO UPDATE SET balance = poker_funds.balance + EXCLUDED.balance`);
  await applyCoins(tx, { serverId, userId, amount: -amount, reason: 'poker.buyin', data: { channelId, opId } });
}

/** Возврат не зависит от текущего допуска к игре, уровня суточных лимитов и наличия канала. */
export async function pokerCashOut(
  tx: GameTx, serverId: string, channelId: string, userId: string, opId: string,
): Promise<number> {
  requireMoney(await lockWallet(tx, serverId, userId), 'bot');
  await fresh(tx, serverId, channelId, userId, opId, 'poker.cashout');
  const { rows: [seat] } = await tx.execute<{ balance: number }>(sql`
    DELETE FROM poker_funds
    WHERE server_id = ${serverId} AND channel_id = ${channelId} AND user_id = ${userId} AND risk = 0
    RETURNING balance`);
  if (!seat) {
    const active = (await pokerFunds(tx, serverId, channelId)).some(f => f.userId === userId);
    throw new PokerMoneyError(active ? 'in-hand' : 'not-seated');
  }
  await applyCoins(tx, { serverId, userId, amount: seat.balance, reason: 'poker.cashout', data: { channelId, opId } });
  return seat.balance;
}

/** Определяем, сколько из стека входит в раздачу. Журнал других игр уже учитывает
 * незакрытые ставки сегодняшнего дня. Вчерашние незакрытые считаем отдельно. */
async function riskOf(tx: GameTx, serverId: string, seat: Fund, now: Date) {
  const { userId, balance } = seat;
  requireMoney(balance >= 10, 'short-stack');
  const wallet = await lockWallet(tx, serverId, userId);
  requireMoney(wallet, 'bot');
  const check = await stakeCheckFor(tx, { serverId, userId, amount: 10, pick: 'poker' }, false, wallet, now);
  check.balance = balance;
  if (check.effectiveLimit !== null) {
    const { rows: [prior] } = await tx.execute<{ total: string }>(sql`
      SELECT COALESCE(SUM(amount), 0) AS total FROM game_stakes
      WHERE server_id = ${serverId} AND user_id = ${userId}
        AND paid_at IS NULL AND refunded_at IS NULL AND created_at < ${dayStart(now).toISOString()}`);
    check.lossToday += Number(prior.total);
  }
  const block = stakeBlock(check);
  if (block) throw new PokerMoneyError(block);
  const left = check.effectiveLimit === null ? balance : check.effectiveLimit - check.lossToday;
  return Math.min(balance, check.betMax, left);
}

type ReserveArgs = [tx: GameTx, serverId: string, channelId: string, ids: string[], roundId: string, now: Date];
export type PokerReservation = { limits: number[]; bigBlind: number };

// Без подтверждения сохраняем прежний вызов и блайнды 5/10.
export function pokerReserve(...args: ReserveArgs): Promise<number[]>;
export function pokerReserve(...args: [...ReserveArgs, maxBigBlind: number]): Promise<PokerReservation>;
export async function pokerReserve(...args: [...ReserveArgs, maxBigBlind?: number]) {
  const [tx, serverId, channelId, ids, roundId, now, maxBigBlind] = args;
  requireMoney(maxBigBlind === undefined || isPokerBigBlind(maxBigBlind), 'invalid');
  participants(ids);
  key(roundId);
  for (const id of ids) requireMoney(!await isBotUser(tx, id), 'bot');
  await lockWallets(tx, serverId, ids);
  const seats = await pokerFunds(tx, serverId, channelId);
  const limits: number[] = [], stacks: number[] = [];
  for (const id of ids) {
    const seat = seats.find(f => f.userId === id);
    requireMoney(seat, 'not-seated');
    requireMoney(!seat.risk, 'in-hand');
    stacks.push(seat.balance);
    limits.push(await riskOf(tx, serverId, seat, now));
  }
  const bigBlind = Math.min(maxBigBlind ?? 10, pokerBigBlind(stacks, Math.min(...limits)));
  const hand = await tx.execute(sql`
    INSERT INTO poker_hands(server_id, channel_id, round_id, started_at, big_blind)
    VALUES (${serverId}, ${channelId}, ${roundId}, ${now.toISOString()}, ${bigBlind})
    ON CONFLICT DO NOTHING RETURNING round_id`);
  requireMoney(hand.rows.length, 'duplicate');
  for (const [i, id] of ids.entries()) {
    const held = await tx.execute(sql`
      UPDATE poker_funds SET risk = ${limits[i]}, round_id = ${roundId}
      WHERE server_id = ${serverId} AND channel_id = ${channelId} AND user_id = ${id}
        AND risk = 0 AND balance >= ${limits[i]} RETURNING user_id`);
    requireMoney(held.rows.length, 'unbalanced');
  }
  return maxBigBlind === undefined ? limits : { limits, bigBlind };
}

/** final — остатки в раздаче после возврата неуравнённой части и выплаты всех банков. */
export async function pokerSettle(
  tx: GameTx, serverId: string, channelId: string, ids: string[], roundId: string,
  final: number[], fee: number, now: Date, bigBlind = 10,
): Promise<void> {
  participants(ids);
  key(roundId);
  requireMoney(final.length === ids.length && final.every(n => Number.isSafeInteger(n) && n >= 0), 'unbalanced');
  requireMoney(isPokerBigBlind(bigBlind) && Number.isInteger(fee) && fee >= 0 && fee <= 3 * bigBlind, 'unbalanced');
  await lockWallets(tx, serverId, ids);
  const { rows } = await tx.execute<Fund>(sql`
    SELECT user_id AS "userId", balance, risk FROM poker_funds
    WHERE server_id = ${serverId} AND channel_id = ${channelId} AND round_id = ${roundId}
    ORDER BY user_id FOR UPDATE`);
  requireMoney(rows.length === ids.length && rows.every(r => ids.includes(r.userId)), 'unbalanced');
  const total = rows.reduce((sum, r) => sum + r.risk, 0);
  requireMoney(final.reduce((sum, n) => sum + n, fee) === total, 'unbalanced');
  const stamp = now.toISOString();
  const hand = await tx.execute(sql`
    UPDATE poker_hands SET settled_at = ${stamp}, fee = ${fee}
    WHERE server_id = ${serverId} AND channel_id = ${channelId} AND round_id = ${roundId}
      AND settled_at IS NULL AND big_blind = ${bigBlind} RETURNING round_id`);
  requireMoney(hand.rows.length, 'unbalanced');
  for (const { userId, risk } of rows) {
    const net = final[ids.indexOf(userId)] - risk;
    const updated = await tx.execute(sql`
      UPDATE poker_funds SET balance = balance + ${net}, risk = 0, round_id = NULL
      WHERE server_id = ${serverId} AND channel_id = ${channelId} AND user_id = ${userId}
        AND round_id = ${roundId} RETURNING user_id`);
    requireMoney(updated.rows.length, 'unbalanced');
    await tx.execute(sql`
      INSERT INTO poker_results(server_id, channel_id, round_id, user_id, risk, net, settled_at)
      VALUES (${serverId}, ${channelId}, ${roundId}, ${userId}, ${risk}, ${net}, ${stamp})`);
  }
}

/** Техническая отмена. У освобождённого риска нет строки результата или комиссии. */
export async function pokerRelease(tx: GameTx, serverId: string, channelId: string, roundId: string): Promise<void> {
  key(roundId);
  const seats = await pokerFunds(tx, serverId, channelId);
  await lockWallets(tx, serverId, seats.map(s => s.userId));
  const result = await tx.execute(sql`
    UPDATE poker_hands SET settled_at = now(), fee = 0, cancelled = true
    WHERE server_id = ${serverId} AND channel_id = ${channelId} AND round_id = ${roundId}
      AND settled_at IS NULL RETURNING round_id`);
  requireMoney(result.rows.length, 'duplicate');
  const released = await tx.execute(sql`
    UPDATE poker_funds SET risk = 0, round_id = NULL
    WHERE server_id = ${serverId} AND channel_id = ${channelId} AND round_id = ${roundId}
    RETURNING user_id`);
  requireMoney(released.rows.length >= 2 && released.rows.length <= 6, 'unbalanced');
}
