import { createHash } from 'node:crypto';
import { basePermissions, has, Permission, permsFromString, previewAllows } from '@gusvoice/shared';
import { sql } from 'drizzle-orm';
import { resolveLayered, type OverwriteRow } from './audienceRules.js';
import { db } from './db/index.js';
import { env } from './env.js';
import { federation } from './federation/instance.js';
import { MAX_SAMPLE_MS } from './voiceActivityRules.js';
import { emptyReview, reviewPeriod, reviewTotals, type VoiceGroup } from './yearReviewRules.js';

type Query = Pick<typeof db, 'execute'>;
type Period = ReturnType<typeof reviewPeriod>;
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

// A virtual super-admin, remote guest, bot, and inactive membership must never claim a personal report.
const local = sql`m.state = 'active' AND NOT u.bot AND u.deleted_at IS NULL AND u.home_instance_id IS NULL`;
export async function canViewYearReview(serverId: string, userId: string): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT 1 FROM server_members m JOIN users u ON u.id = m.user_id
    WHERE m.server_id = ${serverId} AND m.user_id = ${userId} AND ${local}`);
  return result.rows.length !== 0;
}

/** Only rooms open to everyone contribute to the public figures. A member can still see their own total. */
async function openRooms(query: Query, serverId: string) {
  type Room = { id: string; role: string; permissions: string; category: OverwriteRow[]; channel: OverwriteRow[] };
  const rooms = await query.execute<Room>(sql`
    SELECT c.id, r.id AS role, r.permissions,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('targetType', target_type, 'targetId', target_id,
        'allow', allow, 'deny', deny)) FROM category_overwrites WHERE category_id = c.category_id), '[]') AS category,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('targetType', target_type, 'targetId', target_id,
        'allow', allow, 'deny', deny)) FROM channel_overwrites WHERE channel_id = c.id), '[]') AS channel
    FROM channels c JOIN roles r ON r.server_id = c.server_id AND r.is_everyone
    WHERE c.server_id = ${serverId} AND c.type = 'voice' ORDER BY c.id`);
  const result = new Set<string>();
  for (const room of rooms.rows) {
    const access = Permission.VIEW_CHANNEL | Permission.CONNECT;
    if ([...room.category, ...room.channel].some(row =>
      (row.targetType !== 'role' || row.targetId !== room.role) && (permsFromString(row.deny) & access) !== 0n)) continue;
    const base = basePermissions([{ permissions: permsFromString(room.permissions) }]);
    const permissions = resolveLayered(base, { roleIds: [], everyoneRoleId: room.role, userId: '' }, room.category, room.channel);
    if (has(permissions, Permission.VIEW_CHANNEL) && has(permissions, Permission.CONNECT)) result.add(room.id);
  }
  return result;
}

async function audience(query: Query, serverId: string) {
  type Member = { id: string; joined: string; hidden: boolean; skip: boolean };
  const { rows: [server] } = await query.execute<{ name: string; created: string; coins: boolean; games: boolean }>(sql`
    SELECT s.name, s.created_at AS created, COALESCE(e.enabled,false) AS coins, COALESCE(e.games_enabled,false) AS games
    FROM servers s LEFT JOIN server_economy e ON e.server_id = s.id WHERE s.id = ${serverId}`);
  if (!server) return null;
  server.coins = server.coins && env.economyEnabled;
  const roster = await query.execute<Member>(sql`
    SELECT m.user_id AS id, m.joined_at::text AS joined, COALESCE(b.opted_out,false) AS hidden, COALESCE(b.games_opt_out,false) AS skip
    FROM server_members m JOIN users u ON u.id = m.user_id
    LEFT JOIN coin_balances b ON b.server_id = m.server_id AND b.user_id = m.user_id
    WHERE m.server_id = ${serverId} AND ${local} ORDER BY m.user_id`);
  const members = roster.rows.map(({ id, joined, hidden, skip }) => {
    const coins = !hidden && server.coins && previewAllows(env.economyPreviewUsers, id);
    return { id, joined, hidden, coins, games: coins && server.games && !skip };
  });
  const rooms = await openRooms(query, serverId);
  return { server, members, rooms, fingerprint: digest([1, members, [...rooms]]) };
}

type Audience = NonNullable<Awaited<ReturnType<typeof audience>>>;
async function compileReview(query: Query, serverId: string, a: Audience, period: Period) {
  const totals = reviewTotals(a.members, a.rooms);
  const start = new Date(period.start), end = new Date(period.end);
  // One sample per person and tick. Collapse identical rosters within the hour, retaining exact durations.
  const day = 86_400_000;
  const first = Math.max(period.start, period.start + Math.floor((+new Date(a.server.created) - period.start) / day) * day);
  for (let from = first; from < period.end; from += 7 * day) {
    const groups = await query.execute<VoiceGroup>(sql`
      WITH users_per_tick AS (
        SELECT DISTINCT ON (created_at, user_id) created_at, user_id, channel_id,
          max(seconds) AS seconds, bool_or(screensharing) AS screen
        FROM voice_activity WHERE server_id = ${serverId} AND seconds BETWEEN 1 AND ${MAX_SAMPLE_MS / 1000}
          AND created_at >= ${new Date(from)} AND created_at < ${new Date(Math.min(period.end, from + 7 * day))}
        GROUP BY created_at, user_id, channel_id ORDER BY created_at, user_id, channel_id
      ), ticks AS (
        SELECT created_at AT TIME ZONE 'Europe/Moscow' AS local_time, channel_id AS channel,
          jsonb_agg(jsonb_build_array(user_id, seconds, screen) ORDER BY user_id) AS samples
        FROM users_per_tick GROUP BY created_at, channel_id
      )
      SELECT to_char(local_time,'YYYY-MM-DD') AS day, extract(hour FROM local_time)::int AS hour, channel, samples,
        count(*)::int AS repetitions FROM ticks GROUP BY 1, 2, 3, 4 ORDER BY 1, 2`);
    for (const group of groups.rows) totals.voice(group);
  }

  const allowed = new Map(a.members.map(m => [m.id, m]));
  if (a.server.coins) {
    const catches = await query.execute<{ id: string; goose: number; first: string }>(sql`
      SELECT user_id AS id, count(*)::int AS goose, to_char(min(created_at) AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD') AS first
      FROM coin_ledger WHERE server_id = ${serverId} AND reason = 'goose' AND created_at >= ${start} AND created_at < ${end}
      GROUP BY user_id`);
    for (const row of catches.rows) {
      if (!allowed.get(row.id)?.coins) continue;
      const me = totals.people.get(row.id)!;
      me.goose = row.goose;
      me.firstGoose = row.first;
      totals.team.hunters++;
      totals.team.goose += row.goose;
    }
  }

  if (a.server.coins && a.server.games) {
    const players = a.members.filter(m => m.games).map(m => m.id);
    // Several picks in the same round count as several bets and a single spin.
    type Wheel = { id: string | null; players: number; first: string; rounds: number; hits: number; bets: number };
    const game = await query.execute<Wheel>(sql`
      WITH winners AS (
        SELECT DISTINCT data->>'roundId' AS round_id, user_id FROM coin_ledger
        WHERE server_id = ${serverId} AND reason = 'wheel.jackpot' AND amount > 0
      ), spins AS (
        SELECT r.id AS round_id, s.user_id, r.settled_at, r.data->>'jackpotHit' = 'true' AS hit,
          w.user_id IS NOT NULL AS paid, count(*)::int AS bets
        FROM game_rounds r JOIN game_stakes s ON s.round_id = r.id AND s.server_id = r.server_id
        LEFT JOIN winners w ON w.round_id = r.id AND w.user_id = s.user_id
        WHERE r.server_id = ${serverId} AND r.kind = 'wheel' AND r.state = 'settled'
          AND r.settled_at >= ${start} AND r.settled_at < ${end} AND s.refunded_at IS NULL
          AND s.user_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(players)}::jsonb))
        GROUP BY r.id, s.user_id, w.user_id
      )
      SELECT user_id AS id, count(DISTINCT user_id)::int AS players, count(DISTINCT round_id)::int AS rounds,
        (CASE WHEN GROUPING(user_id) = 1 THEN count(DISTINCT round_id) FILTER (WHERE hit)
          ELSE count(*) FILTER (WHERE paid) END)::int AS hits,
        COALESCE(sum(bets),0)::int AS bets, to_char(min(settled_at) AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD') AS first
      FROM spins GROUP BY GROUPING SETS ((user_id),())`);
    for (const row of game.rows) {
      const stats = row.id === null ? totals.team : totals.people.get(row.id)!;
      stats.rounds = row.rounds;
      stats.bets = row.bets;
      stats.hits = row.hits;
      if (row.id === null) totals.team.players = row.players;
      else stats.firstWheel = row.first;
    }
  }
  return totals.result();
}

type Snapshot = Awaited<ReturnType<typeof compileReview>>;

async function saveReview(query: Query, serverId: string, period: Period, stamp: string, snapshot: Snapshot) {
  await query.execute(sql`DELETE FROM year_reviews WHERE server_id = ${serverId}`);
  await query.execute(sql`
    INSERT INTO year_reviews(server_id, year, through, fingerprint, team)
    VALUES (${serverId}, ${period.year}, ${period.through}, ${stamp}, ${JSON.stringify(snapshot.team)}::jsonb)`);
  const data = [...snapshot.people].filter(([, p]) => p.seconds || p.goose || p.rounds);
  for (let i = 0; i < data.length; i += 100) {
    const batch = data.slice(i, i + 100).map(([user_id, personal]) => ({ user_id, personal }));
    await query.execute(sql`
      INSERT INTO year_review_members(server_id, user_id, personal)
      SELECT ${serverId}, user_id, personal FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb)
        AS batch(user_id text, personal jsonb)`);
  }
}

// The first read of a new edition computes it once. Coalesce requests locally before taking the
// database lock, so that simultaneous viewers don't occupy every pool connection waiting for the same work.
const building = new Map<string, Promise<void>>();
async function refresh(serverId: string, period: Period) {
  const running = building.get(serverId);
  if (running) return running;
  const job = db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('year-review'), hashtext(${serverId}))`);
    const a = await audience(tx, serverId);
    if (!a?.members.length) return;
    const valid = await tx.execute(sql`
      SELECT 1 FROM year_reviews WHERE server_id = ${serverId} AND through = ${period.through} AND fingerprint = ${a.fingerprint}`);
    if (valid.rows.length) return;
    const snapshot = await compileReview(tx, serverId, a, period);
    // Discard the result if membership, visibility or consent changed during the longer read.
    if ((await audience(tx, serverId))?.fingerprint !== a.fingerprint) return;
    await saveReview(tx, serverId, period, a.fingerprint, snapshot);
  }).finally(() => building.delete(serverId));
  building.set(serverId, job);
  return job;
}

export async function ownYearReview(serverId: string, userId: string, now = new Date()) {
  if (!await canViewYearReview(serverId, userId)) return null;
  const period = reviewPeriod(now);
  for (let attempt = 0; attempt < 3; attempt++) {
    const a = await audience(db, serverId);
    const actor = a?.members.find(m => m.id === userId);
    if (!a || !actor) return null;
    type Row = { team: Snapshot['team']; me: ReturnType<typeof emptyReview> | null };
    const { rows: [row] } = await db.execute<Row>(sql`
      SELECT r.team, p.personal AS me FROM year_reviews r
      JOIN server_members m ON m.server_id = r.server_id AND m.user_id = ${userId}
      JOIN users u ON u.id = m.user_id
      LEFT JOIN year_review_members p ON p.server_id = m.server_id AND p.user_id = m.user_id
      WHERE ${local} AND r.server_id = ${serverId} AND r.through = ${period.through} AND r.fingerprint = ${a.fingerprint}`);
    if (row) {
      const me = actor.hidden ? emptyReview() : row.me ?? emptyReview();
      if (!actor.coins) Object.assign(row.team, { goose: 0, hunters: 0 });
      if (!actor.games) Object.assign(row.team, { rounds: 0, hits: 0, players: 0, bets: 0 });
      const instance = federation.identity()?.instanceId ?? (env.publicApiUrl || env.clientOrigin);
      return {
        scope: digest([instance, serverId, userId, period.year, 1]),
        server: a.server.name, year: period.year, through: period.through, final: period.final,
        team: row.team, me: { ...me, optedOut: actor.hidden, coinsHidden: !actor.coins, gamesHidden: !actor.games },
      };
    }
    if (attempt < 2) await refresh(serverId, period);
  }
  return null;
}
