import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import Fastify from 'fastify';
import Redis from 'ioredis';
import { reviewLibrary } from '../src/yearReviewMedia.js';
import { reviewPeriod } from '../src/yearReviewRules.js';
import { createTestDb, type TestDb } from './harness.js';

let t: TestDb;
let service: typeof import('../src/yearReview.js');
const now = new Date('2026-12-05T20:59Z');
const review = (actor = 'me', server = 'a', time = now) => service.ownYearReview(server, actor, time);

before(async () => {
  process.env.ECONOMY_ENABLED = 'true';
  t = await createTestDb();
  service = await import('../src/yearReview.js');
  await t.raw.exec(`
    INSERT INTO users (id, username, display_name, password_hash)
    SELECT u, u, u, 'fixture' FROM unnest(array['me','owl','fox','silent','bot','guest','gone','closed','virtual','hidden']) u;
    UPDATE users SET bot = true WHERE id = 'bot';
    UPDATE users SET deleted_at = now() WHERE id = 'gone';
    INSERT INTO federation_links (instance_id, domain, api_base, client_origin, root_key, state)
      VALUES ('elsewhere', 'elsewhere.example', 'https://elsewhere.example/api', 'https://elsewhere.example', 'fixture', 'active');
    UPDATE users SET home_instance_id = 'elsewhere', home_user_id = 'other' WHERE id = 'guest';
  `);
});

after(async () => {
  await t?.close();
  await (await import('../src/db/index.js')).pool.end();
});

beforeEach(async () => {
  await t.raw.exec(`
    DELETE FROM servers;
    INSERT INTO servers (id, name, owner_id, created_at) VALUES
      ('a','Гавань','me','2026-11-30'), ('b','Берег','owl','2026-12-02');
    INSERT INTO server_members (server_id, user_id)
      SELECT s.id, u.id FROM servers s CROSS JOIN users u WHERE u.id <> 'virtual';
    UPDATE server_members SET state = 'closed_by_host' WHERE user_id = 'closed';
    INSERT INTO roles (id, server_id, name, is_everyone, permissions) VALUES ('all','a','everyone',true,'9');
    INSERT INTO channels (id, server_id, name, type) VALUES ('pier','a','Причал','voice'),('cabin','a','Каюта','voice');
    INSERT INTO channel_overwrites (channel_id, target_id, target_type, deny) VALUES ('cabin','all','role','1');
    INSERT INTO server_economy(server_id,enabled,games_enabled) VALUES ('a',true,true);
    INSERT INTO coin_balances (server_id,user_id,opted_out) VALUES ('a','hidden',true);
    INSERT INTO voice_activity (id, server_id, user_id, channel_id, seconds, peers, screensharing, created_at)
      SELECT u || d || n, 'a', u, 'pier', 300, 7, u = 'me',
        '2026-11-30 21:00:00+00'::timestamptz + make_interval(days => d, mins => 5*n)
      FROM unnest(array['me','owl','fox','hidden','bot','guest','gone','closed']) u,
        generate_series(0,2) d,generate_series(0,3) n;
  `);
});

test('Московская полночь отделяет готовый год от декабрьского выпуска по вчерашний день', () => {
  const leap = reviewPeriod(new Date('2024-12-31T21:00Z'));
  assert.equal(leap.final, true);
  assert.equal(leap.end - leap.start, 366 * 86400000);
  assert.deepEqual(leap, reviewPeriod(new Date('2025-11-30T20:59:59Z')));
  const next = reviewPeriod(new Date('2025-11-30T21:00Z'));
  assert.equal(next.year, 2025);
  assert.equal(next.through, '2025-11-30');
  assert.equal(next.final, false);
});

test('Личные итоги доступны только действующим местным участникам, без виртуального доступа', async () => {
  assert.equal(await service.canViewYearReview('a','me'), true);
  for (const id of ['virtual','bot','guest','gone','closed','unknown']) {
    assert.equal(await service.canViewYearReview('a',id), false);
    assert.equal(await review(id), null);
  }
  assert.equal(await review('me','absent'), null);
  const a = await review();
  const b = await review('me','b');
  assert.ok(a && b);
  assert.equal(b.me.seconds, 0);
  assert.notEqual(a.scope,b.scope);
  assert.notEqual(a.scope,(await review('silent'))?.scope);
  assert.doesNotMatch(JSON.stringify(a), /owl|fox|guest|pier|cabin|hidden|closed/);
});

test('Дубли дают один вход, минуты из закрытого канала попадают и в личное, и в общее время', async () => {
  await t.raw.exec(`
    INSERT INTO voice_activity (id, server_id, user_id, channel_id, seconds, peers, created_at) VALUES
      ('duplicate','a','me','pier',60,1,'2026-11-30 21:00+00'),
      ('other','a','me','z',300,1,'2026-11-30 21:00+00'),
      ('solo','a','me','cabin',60,0,'2026-12-04 10:00+00'),
      ('today','a','me','pier',60,0,'2026-12-04 21:00+00');
  `);
  const report = await review();
  assert.ok(report);
  const { me, team } = report;
  assert.equal(me.seconds, 3660);
  assert.equal(me.sharing, 3600);
  assert.equal(me.company, 3600);
  assert.equal(me.regular, 2);
  assert.deepEqual(me.first, { date:'2026-12-01', hour:0 });
  assert.equal(me.hours[0], 3600);
  assert.equal(team.users, 3);
  assert.equal(team.regular, 3);
  assert.equal(team.seconds, 10860);
  assert.equal(team.company, 10800);
  assert.deepEqual(team.days['2026-12-04'], { s: 60, c: 0 });
  assert.equal(team.hours[13], 60);
  assert.equal((await review('hidden'))?.me.seconds, 0);
  assert.equal((await review('hidden'))?.team.seconds, 10860);
});

test('Три участника только в приватном голосе дают общую сводку без имён, каналов и чужих личных данных', async () => {
  await t.raw.exec("UPDATE voice_activity SET channel_id = 'cabin'");
  const viewer = await review('silent');
  assert.ok(viewer);
  assert.equal(viewer.me.seconds, 0);
  assert.equal(viewer.team.users, 3);
  assert.equal(viewer.team.seconds, 10800);
  assert.equal(viewer.team.sharing, 3600);
  assert.equal(viewer.team.company, 10800);
  assert.equal(viewer.team.regular, 3);
  assert.equal(viewer.team.first, null);
  assert.equal(viewer.team.hours[0], 10800);
  assert.deepEqual(viewer.team, (await review('fox'))?.team);
  assert.doesNotMatch(JSON.stringify(viewer.team), /"me"|owl|fox|hidden|guest|cabin|Каюта|channel|userId/);
  const saved = await t.raw.query('SELECT team FROM year_reviews');
  assert.deepEqual(saved.rows, [{ team: viewer.team }]);
});

test('Разные комнаты в один момент не делают людей попутчиками, а отказ третьего скрывает общую сводку', async () => {
  await t.raw.exec("UPDATE voice_activity SET channel_id = 'cabin' WHERE user_id = 'fox'");
  const r = await review('fox');
  assert.ok(r);
  assert.equal(r.team.users, 3);
  assert.equal(r.team.seconds, 10800);
  assert.equal(r.team.company, 7200);
  assert.equal(r.team.regular, 2);
  assert.equal(r.me.company, 0);
  assert.equal(r.me.regular, 0);
  await t.raw.exec("INSERT INTO coin_balances (server_id,user_id,opted_out) VALUES ('a','fox',true)");
  const small = await review();
  assert.ok(small);
  assert.equal(small.me.seconds, 3600);
  assert.equal(small.team.users, 0);
  assert.equal(small.team.seconds, 0);
  assert.deepEqual(small.team.days, {});
  assert.deepEqual(small.team.hours, Array(24).fill(0));
});

test('Один час за два дня ещё не делает человека постоянным попутчиком', async () => {
  await t.raw.exec(`UPDATE voice_activity SET created_at = created_at - interval '23 hours' WHERE created_at > '2026-12-02 20:59+00'`);
  const r = await review();
  assert.equal(r?.me.company, 3600);
  assert.equal(r?.me.regular, 0);
  assert.equal(r?.team.regular, 0);
});

test('Гуси без награды, отдельные ставки, общие вращения и личные выплаты считаются независимо', async () => {
  await t.raw.exec(`
    INSERT INTO coin_ledger(id,server_id,user_id,reason,amount,created_at)
      SELECT u,'a',u,'goose',0,'2026-12-01 21:00+00' FROM unnest(array['me','fox','owl','hidden']) u;
    INSERT INTO game_rounds(id,server_id,kind,state,settled_at,data) VALUES
      ('win','a','wheel','settled','2026-12-01 21:00+00','{"jackpotHit":true}'),
      ('void','a','wheel','cancelled','2026-12-02','{}');
    INSERT INTO game_stakes(round_id,user_id,server_id,pick,amount)
      SELECT 'win',u,'a','red',1 FROM unnest(array['me','fox','owl','hidden']) u;
    INSERT INTO game_stakes(round_id,user_id,server_id,pick,amount,refunded_at) VALUES
      ('win','me','a','black',1,null), ('win','me','a','extra',1,now()), ('void','me','a','red',1,null);
    INSERT INTO coin_ledger(id,server_id,user_id,reason,amount,created_at,data)
      VALUES ('prize','a','me','wheel.jackpot',10,'2026-12-01 21:00+00','{"roundId":"win"}');
  `);
  const r = await review();
  assert.ok(r);
  assert.equal(r.me.firstGoose, '2026-12-02');
  assert.equal(r.me.firstWheel, '2026-12-02');
  assert.equal(r.team.goose, 3);
  assert.equal(r.team.rounds, 1);
  assert.equal(r.team.bets, 4);
  assert.equal(r.team.hits, 1);
  assert.equal(r.me.bets, 2);
  assert.equal(r.me.hits, 1);
  assert.equal((await review('owl'))?.me.hits, 0);
  await t.raw.exec("INSERT INTO coin_balances(server_id,user_id,games_opt_out) VALUES ('a','owl',true)");
  assert.equal((await review('owl'))?.me.rounds, 0);
  const hidden = await review();
  assert.equal(hidden?.team.rounds, 0);
  assert.equal(hidden?.team.goose, 3);
  await t.raw.exec("UPDATE server_economy SET enabled = false");
  const noEconomy = await review();
  assert.equal(noEconomy?.me.goose, 0);
  assert.equal(noEconomy?.team.hits, 0);
  assert.equal(noEconomy?.me.seconds, 3600);
});

test('Общий выпуск обновляется в полночь, смена прав канала не меняет итог и не раскрывает его вклад', async () => {
  const [a,b] = await Promise.all([review(),review('owl')]);
  assert.ok(a && b);
  assert.deepEqual(a.team,b.team);
  assert.notEqual(a.me.sharing,b.me.sharing);
  await t.raw.exec(`INSERT INTO voice_activity(id,server_id,user_id,channel_id,seconds,peers,created_at)
    VALUES ('delayed','a','me','pier',60,0,'2026-12-04 11:00+00')`);
  assert.equal((await review())?.me.seconds, 3600);
  const tomorrow = new Date('2026-12-05T21:00Z');
  const next = await review('me','a',tomorrow);
  assert.equal(next?.scope, a.scope);
  assert.equal(next?.through, '2026-12-05');
  assert.equal(next?.me.seconds, 3660);
  await t.raw.exec("INSERT INTO channel_overwrites(channel_id,target_id,target_type,deny) VALUES ('pier','all','role','1')");
  assert.deepEqual((await review('me','a',tomorrow))?.team, next?.team);
});

test('Старый снимок за ту же дату автоматически заменяется при первом открытии участником', async () => {
  await t.raw.exec(`
    UPDATE voice_activity SET channel_id = 'cabin';
    INSERT INTO year_reviews(server_id,year,through,fingerprint,team)
    VALUES ('a',2026,'2026-12-04','previous-edition','{"seconds":0,"users":0}');
  `);
  const [a, b] = await Promise.all([review(), review('silent')]);
  assert.ok(a && b);
  assert.equal(a.through, '2026-12-04');
  assert.equal(a.me.seconds, 3600);
  assert.equal(a.team.users, 3);
  assert.equal(a.team.seconds, 10800);
  assert.deepEqual(a.team, b.team);
  assert.equal(b.me.seconds, 0);
});

test('Выход стирает личную часть и снова скрывает малую группу', async () => {
  assert.equal((await review())?.team.users, 3);
  await t.raw.exec("DELETE FROM server_members WHERE server_id = 'a' AND user_id = 'owl'");
  assert.equal((await t.raw.query("SELECT 1 FROM year_review_members WHERE user_id = 'owl'")).rows.length, 0);
  assert.equal(await review('owl'), null);
  const r = await review();
  assert.equal(r?.team.users, 0);
  assert.equal(r?.team.seconds, 0);
  assert.equal(r?.me.regular, 1);
});

test('Запрос за чужим идентификатором показывает только своё, выключение на инстансе сразу закрывает выдачу', async () => {
  const { yearReviewRoutes } = await import('../src/routes/yearReview.js');
  const { signToken } = await import('../src/auth.js');
  const { setYearReviewEnabled } = await import('../src/instanceSetup.js');
  const app = Fastify();
  await app.register(yearReviewRoutes);
  const url = '/servers/a/year-review?userId=me&year=2035';
  const get = (sub: string) => app.inject({ url, headers: { authorization: 'Bearer ' + signToken({ sub, username:sub, gen:0 }) } });
  try {
    await setYearReviewEnabled(true);
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal((await get('guest')).statusCode, 404);
    const r = await get('silent');
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['cache-control'], 'private, no-store');
    assert.equal(r.json().report.scope, (await review('silent','a',new Date()))?.scope);
    assert.equal(r.json().report.me.seconds, 0);
    await setYearReviewEnabled(false);
    assert.equal((await get('silent')).statusCode, 404);
  } finally { await app.close(); }
});

test('Без полного комплекта оба дополнительных файла недоступны, даже если на диске есть один', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gv-review-'));
  try {
    await mkdir(join(root, 'home'));
    await writeFile(join(root, 'home', 'film.mp4'), 'movie');
    const partial = reviewLibrary(root);
    assert.equal(partial.full, false);
    for (const key of ['film', 'song', 'home', '../home/film.mp4', 'constructor']) assert.equal(await partial.open(key), null);
    await writeFile(join(root, 'home', 'song.mp3'), 'music');
    const full = reviewLibrary(root);
    assert.equal(full.full, true);
    for (const [key, expected] of [['film', 'movie'], ['song', 'music']]) {
      const asset = await full.open(key);
      assert.ok(asset);
      const chunks = [];
      for await (const chunk of asset.stream) chunks.push(chunk);
      assert.equal(Buffer.concat(chunks).toString(), expected);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Участник получает рисунки, фоновую тему и эффекты, при отключении инстанса доступ закрывается', async (ctx) => {
  ctx.mock.method(Redis.prototype, 'connect', async () => {});
  const { redisPub } = await import('../src/realtime.js');
  ctx.mock.method(redisPub, 'incr', async () => 2);
  const { appInfoRoutes } = await import('../src/routes/appinfo.js');
  const { signToken } = await import('../src/auth.js');
  const { setYearReviewEnabled } = await import('../src/instanceSetup.js');
  const app = Fastify();
  await app.register(appInfoRoutes);
  const get = (path: string, sub = 'me') => app.inject({
    url: '/servers/a/year-review/' + path,
    headers: { authorization: 'Bearer ' + signToken({ sub, username: sub, gen: 0 }) },
  });
  try {
    for (const url of ['/app/fdroid', '/servers/a/year-review', '/servers/a/year-review/status', '/servers/a/year-review/assets/score']) {
      assert.equal((await app.inject({ url })).statusCode, 401);
    }
    await setYearReviewEnabled(true);
    assert.deepEqual((await get('status')).json(), { enabled: true, media: false });
    assert.deepEqual((await get('status', 'virtual')).json(), { enabled: false, media: false });
    assert.equal((await get('assets/score', 'guest')).statusCode, 404);
    for (const pack of ['film', 'song', 'home', 'unknown']) assert.equal((await get('assets/' + pack)).statusCode, 404);
    const music = await get('assets/score');
    assert.equal(music.statusCode, 200);
    assert.equal(music.headers['content-type'], 'audio/mpeg');
    assert.equal(music.rawPayload.length, Number(music.headers['content-length']));
    for (const [pack, key, mime] of [['outside', 'outside', 'image/png'], ['effects', 'horn', 'audio/mpeg']]) {
      const res = await get('assets/' + pack);
      assert.equal(res.statusCode, 200);
      const data = await new Response(new Uint8Array(res.rawPayload), { headers: { 'Content-Type': String(res.headers['content-type']) } }).formData();
      const file = data.get(key);
      assert.ok(file && typeof file !== 'string' && file.size > 0);
      assert.equal(file.type, mime);
    }
    await setYearReviewEnabled(false);
    assert.deepEqual((await get('status')).json(), { enabled: false, media: false });
    assert.equal((await get('assets/score')).statusCode, 404);
  } finally { await app.close(); }
});
