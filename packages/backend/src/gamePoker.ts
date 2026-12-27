import { randomUUID } from 'node:crypto';
import { Permission, has, pokerBigBlind, previewAllows } from '@gusvoice/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from './db/index.js';
import { channels, coinBalances, serverEconomy, serverMembers, users } from './db/schema.js';
import { env } from './env.js';
import { getChannelPermissions } from './permissions.js';
import { voiceParticipantIds } from './voicePresence.js';
import { pokerAvailable, pushWallet } from './coins.js';
import { lockWallets, type GameTx } from './gameMoney.js';
import {
  pokerBuyIn, pokerCashOut, pokerFunds, pokerRelease, pokerReserve, pokerSettle, PokerMoneyError, type PokerReservation,
} from './pokerMoney.js';
import { PokerRoom, type PokerRoomCommand } from './pokerRoom.js';

type Seat = { serverId: string; userId: string };
type Row = { server_id: string; channel_id: string; table_id: string; private_state: string; seen: Record<string, number> };
type Table = { row: Row; room: PokerRoom; tx: GameTx; now: Date; touched: Seat[] };
export type PokerRequest = PokerRoomCommand & { tableId: string };
const absenceMs = 90_000;
const fail = (code: string): never => { throw new PokerMoneyError(code); };
const roundKey = (row: Row, round: number) => row.table_id + ':' + round;

async function lockTable(tx: GameTx, serverId: string, channelId: string, create: boolean) {
  if (create) await tx.execute(sql`INSERT INTO poker_tables (server_id,channel_id,table_id,private_state)
    VALUES (${serverId},${channelId},${randomUUID()},${new PokerRoom(true).save()}) ON CONFLICT DO NOTHING`);
  const { rows } = await tx.execute<Row>(sql`SELECT * FROM poker_tables
    WHERE server_id=${serverId} AND channel_id=${channelId} FOR UPDATE`);
  return rows[0] as Row | undefined;
}

async function member(tx: GameTx, serverId: string, channelId: string, id: string) {
  if (!previewAllows(env.economyPreviewUsers, id)) return null;
  const [m] = await tx.select({ deleted: users.deletedAt, bot: users.bot, state: serverMembers.state,
    balance: coinBalances.balance, opt: coinBalances.optedOut, games: coinBalances.gamesOptOut })
    .from(users).innerJoin(serverMembers, and(eq(serverMembers.userId, users.id), eq(serverMembers.serverId, serverId)))
    .leftJoin(coinBalances, and(eq(coinBalances.userId, users.id), eq(coinBalances.serverId, serverId)))
    .where(eq(users.id, id)).limit(1);
  if (!m || m.deleted || m.bot || m.state !== 'active' || m.opt || m.games) return null;
  const p = await getChannelPermissions(channelId, id, tx);
  return p?.serverId === serverId && has(p.permissions, Permission.VIEW_CHANNEL | Permission.CONNECT) ? m : null;
}

async function persist(t: Table) {
  const { row, tx, room, now } = t;
  const { players, deadline } = room.view(null);
  // Чужие запросы не переносят возврат пропавшему игроку на неопределённый срок.
  const wake = deadline ?? Math.min(...players.map(p => (row.seen[p] ?? 0) + absenceMs));
  const due = players.length ? new Date(Math.min(now.getTime() + 5000, wake)).toISOString() : null;
  await tx.execute(sql`UPDATE poker_tables SET private_state=${room.save()}, seen=${JSON.stringify(row.seen)}::jsonb,
    due_at=${due} WHERE table_id=${row.table_id}`);
}

async function settle(t: Table) {
  const { row, tx, room, now } = t;
  const v = room.view(null);
  if (v.hand?.result) await pokerSettle(tx, row.server_id, row.channel_id, v.players,
    roundKey(row, v.round), v.hand.stack, v.hand.result.fee, now, v.hand.bigBlind);
}

async function cashOut(t: Table, id: string, op: string) {
  const { tx, row, touched } = t;
  await pokerCashOut(tx, row.server_id, row.channel_id, id, op);
  delete row.seen[id];
  touched.push({ serverId: row.server_id, userId: id });
}

async function act(t: Table, id: string, cmd: PokerRequest, voice: string[]) {
  const { room, tx, row, now } = t;
  const { server_id: s, channel_id: c } = row;
  const v = room.view(id);
  if (cmd.tableId !== row.table_id) fail('stale');
  // Повтор получает актуальную персональную проекцию, без повторного резервирования.
  if (cmd.rev !== v.rev) {
    const error = room.command(id, cmd, now.getTime());
    if (error) fail(error);
    return;
  }
  let reserved: PokerReservation | undefined;
  if (cmd.action === 'start') {
    if (v.me === null || v.players.length < 2 || v.deadline !== null) fail('not_ready');
    if (room.canDeal(id)) {
      for (const p of v.players) {
        if (!voice.includes(p) || !await member(tx, s, c, p)
          || (p !== id && now.getTime() - (row.seen[p] ?? 0) >= 6000)) fail('not_ready');
      }
      reserved = await pokerReserve(tx, s, c, v.players, roundKey(row, v.round + 1), now,
        Math.min(room.blindCeiling(), cmd.maxBigBlind ?? 10));
    }
  }
  const error = room.command(id, cmd, now.getTime(), reserved?.limits, reserved?.bigBlind);
  if (error) fail(error);
  if (room.view(null).rev === v.rev) return;
  if (cmd.action === 'join' || cmd.action === 'topup') {
    await pokerBuyIn(tx, s, c, id, cmd.amount!, cmd.id, now);
    t.touched.push({ serverId: s, userId: id });
  } else if (cmd.action === 'leave') {
    await cashOut(t, id, cmd.id);
  } else if (cmd.action === 'move' || reserved) await settle(t);
}

async function personalView(t: Table, id: string, maxRisk: number, buyIn: { min: number; max: number }) {
  const { tx, row, room } = t;
  const v = room.view(id);
  const funds = await pokerFunds(tx, row.server_id, row.channel_id);
  const byId = new Map(funds.map(f => [f.userId, f]));
  if (v.players.length !== funds.length || v.players.some(p => !byId.has(p))) fail('unbalanced');
  const names = v.players.length ? await tx.select({ id: users.id, name: users.displayName })
    .from(users).where(inArray(users.id, v.players)) : [];
  const [w] = await tx.select({ balance: coinBalances.balance }).from(coinBalances)
    .where(and(eq(coinBalances.serverId, row.server_id), eq(coinBalances.userId, id)));
  const stacks = v.players.map(p => byId.get(p)!.balance);
  // В личном лимите могут остаться меньшие суммы. Их проверяем только под блокировкой кошельков.
  const nextBigBlind = Math.min(room.blindCeiling(), pokerBigBlind(stacks.length ? stacks : [buyIn.max], maxRisk));
  return { ...v, nextBigBlind, players: v.players.map(p => names.find(n => n.id === p)?.name || 'Участник'),
    stacks: v.deadline === null ? stacks : v.stacks,
    funds: stacks, risk: v.players.map(p => byId.get(p)!.risk), maxRisk, buyIn,
    wallet: w?.balance ?? 0, tableId: row.table_id, serverNow: Date.now() };
}

export async function pokerPush(seats: Seat[]) {
  for (const s of seats) await pushWallet(s.serverId, s.userId).catch(() => undefined);
}

export async function pokerRequest(serverId: string, channelId: string, id: string, cmd?: PokerRequest) {
  if (!pokerAvailable(serverId)) fail('unavailable');
  const touched: Seat[] = [];
  const response = await db.transaction(async tx => {
    if (cmd?.action === 'join') {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'duel-user:' + id}))`);
    }
    const [channel] = await tx.select({ type: channels.type }).from(channels)
      .where(and(eq(channels.serverId, serverId), eq(channels.id, channelId))).for('share');
    if (channel?.type !== 'voice') fail('unavailable');
    const [eco] = await tx.select({ enabled: serverEconomy.enabled, games: serverEconomy.gamesEnabled,
      max: serverEconomy.gamesBetMax, buyInMin: serverEconomy.pokerBuyInMin,
      buyInMax: serverEconomy.pokerBuyInMax }).from(serverEconomy)
      .where(eq(serverEconomy.serverId, serverId)).for('share');
    if (!eco?.enabled || !eco.games) fail('unavailable');
    if (!await member(tx, serverId, channelId, id)) fail('unavailable');
    const row = await lockTable(tx, serverId, channelId, true);
    if (!row) throw new PokerMoneyError('unavailable');
    const voice = await voiceParticipantIds(channelId);
    if (!voice.includes(id)) fail('not_in_voice');
    const room = PokerRoom.restore(row.private_state, true);
    const t = { tx, row, room, touched, now: new Date() };
    const ts = t.now.getTime();
    const advanced = room.tick(ts);
    if (advanced) await settle(t);
    // Время хода определяет сервер. Просроченный клик не должен откатывать автоход.
    if (cmd && !advanced) await act(t, id, cmd, voice);
    const seen = room.view(id).me !== null && (!!cmd || ts - (row.seen[id] ?? 0) > 2500);
    if (seen) row.seen[id] = ts;
    if (advanced || seen || cmd) await persist(t);
    return { advanced, data: await personalView(t, id, eco.max, { min: eco.buyInMin, max: eco.buyInMax }) };
  });
  await pokerPush(touched);
  if (cmd && response.advanced) fail('stale');
  return response.data;
}

// Аварийный возврат целого стола. Под замком строки стола риск снимается до
// вывода стеков. Старые запросы после отмены отклонятся по смене tableId.
async function closeLocked(tx: GameTx, row: Row): Promise<Seat[]> {
  const { server_id: s, channel_id: c } = row;
  const funds = await pokerFunds(tx, s, c);
  const ids = funds.map(f => f.userId);
  const { rows } = await tx.execute<{ round_id: string }>(sql`SELECT round_id FROM poker_hands
    WHERE server_id=${s} AND channel_id=${c} AND settled_at IS NULL`);
  if (rows.length) await pokerRelease(tx, s, c, rows[0].round_id);
  await lockWallets(tx, s, ids);
  for (const id of ids) await pokerCashOut(tx, s, c, id, randomUUID());
  await tx.execute(sql`DELETE FROM poker_tables WHERE table_id=${row.table_id}`);
  return ids.map(userId => ({ serverId: s, userId }));
}

export async function pokerCloseChannel(tx: GameTx, s: string, c: string) {
  const row = await lockTable(tx, s, c, false);
  return row ? closeLocked(tx, row) : [];
}

export async function pokerLockAccount(tx: GameTx, userId: string) {
  const { rows } = await tx.execute<Row>(sql`SELECT t.* FROM poker_tables t JOIN poker_funds f
    ON t.server_id=f.server_id AND t.channel_id=f.channel_id WHERE f.user_id=${userId}
    ORDER BY t.server_id,t.channel_id FOR UPDATE OF t`);
  return async () => {
    const out: Seat[] = [];
    for (const row of rows) {
      // Между выборкой и захватом блокировки игрок мог сам встать.
      if ((await pokerFunds(tx, row.server_id, row.channel_id)).some(f => f.userId === userId)) {
        out.push(...await closeLocked(tx, row));
      }
    }
    return out;
  };
}

export async function pokerCloseServer(serverId: string) {
  const seats = await db.transaction(async tx => {
    const { rows } = await tx.execute<Row>(sql`SELECT * FROM poker_tables WHERE server_id=${serverId}
      ORDER BY channel_id FOR UPDATE`);
    const out: Seat[] = [];
    for (const row of rows) out.push(...await closeLocked(tx, row));
    return out;
  });
  await pokerPush(seats);
}

async function maintain(serverId: string, channelId: string) {
  const seats = await db.transaction(async tx => {
    const [channel] = await tx.select({ type: channels.type }).from(channels)
      .where(and(eq(channels.serverId, serverId), eq(channels.id, channelId))).for('share');
    const [e] = await tx.select({ enabled: serverEconomy.enabled, games: serverEconomy.gamesEnabled }).from(serverEconomy)
      .where(eq(serverEconomy.serverId, serverId)).for('share');
    const row = await lockTable(tx, serverId, channelId, false);
    if (!row) return [];
    if (!e?.enabled || !e.games || channel?.type !== 'voice' || !pokerAvailable(serverId))
      return closeLocked(tx, row);
    const room = PokerRoom.restore(row.private_state, true);
    const t: Table = { row, room, tx, now: new Date(), touched: [] };
    const ts = t.now.getTime();
    if (room.tick(ts)) await settle(t);
    const v = room.view(null);
    if (v.deadline === null) {
      // Пропавшему клиенту даём время вернуться. Начатую руку всегда доигрываем
      // по часам, чтобы отключение не отменяло сделанные ставки и олл-ин.
      const expired = v.players.filter(p => ts - (row.seen[p] ?? 0) >= absenceMs).sort();
      if (expired.length) await lockWallets(tx, serverId, expired);
      for (const id of expired) {
        const cmd = { id: randomUUID(), rev: room.view(null).rev, action: 'leave' as const };
        if (room.command(id, cmd, ts)) fail('unbalanced');
        await cashOut(t, id, cmd.id);
      }
    }
    await persist(t);
    return t.touched;
  });
  await pokerPush(seats);
}

export async function pokerTick() {
  const queued = await db.execute<{server_id: string; channel_id: string}>(sql`SELECT server_id,channel_id
    FROM poker_tables WHERE due_at <= now() ORDER BY due_at LIMIT 100`);
  for (const row of queued.rows) {
    try { await maintain(row.server_id, row.channel_id); }
    catch { console.warn('[poker] Не удалось обработать стол, следующая попытка на очередном такте'); }
  }
}
