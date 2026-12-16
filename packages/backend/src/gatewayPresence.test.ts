import { counterfact as gatedCounterfact } from '../../shared/test/counterfacts.js';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as rules from './gatewayRules.js';
import * as session from './sessionVisibility.js';
import * as hub from './userVisibilityHub.js';
import * as push from './pushRules.js';
import * as lastSeenRules from './lastSeenRules.js';

type Change = { file: string; from: string; to: string };
function source(file: string, change?: Change) {
  const original = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  if (!change || change.file !== file) return original;
  assert.equal(original.split(change.from).length, 2, 'точный исходниковый якорь уникален');
  const changed = original.replace(change.from, change.to); assert.notEqual(changed, original); return changed;
}
function execute<T>(code: string, deps: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const module = { exports: {} };
  runInNewContext(ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, ...globals, require: (id: string) => { assert.ok(id in deps, `неожиданный импорт ${id}`); return deps[id]; } });
  return module.exports as T;
}
class Socket {
  messages: Record<string, unknown>[] = [];
  private listeners = new Map<string, (...args: any[]) => unknown>();
  on(event: string, cb: (...args: any[]) => unknown) { this.listeners.set(event, cb); }
  send(data: string) { this.messages.push(JSON.parse(data)); }
  close() { this.listeners.get('close')?.(); }
  async frame(value: unknown) { await this.listeners.get('message')?.(Buffer.from(JSON.stringify(value))); }
}
function setup(change?: Change, subjectStatus?: { s: string; auto: boolean }) {
  let now = 100_000; let next = 0;
  const timers = new Map<object, { at: number; fn: () => void }>();
  class ClockDate extends Date {
    constructor(value?: number) { super(value ?? now); }
    static now() { return now; }
  }
  const tick = async (ms: number) => { now += ms; for (const [id, job] of timers) if (job.at <= now) { timers.delete(id); job.fn(); } await settle(); };
  const lastSeen = new Map<string, Date>();
  const users = { id: 'id', presenceStatus: 'presence', lastSeenAt: 'at', lastSeenPrivacy: 'privacy', hideReadTime: 'hide', deletedAt: 'deleted' };
  const exceptions = {};
  const db = {
    select: () => ({ from: (table: unknown) => ({ where: (condition?: { value?: string }) => {
      const rows = table === users ? ['subject', 'peer'].map(id => ({ id, s: 'online', presence: 'online', privacy: 'everyone', hideReadTime: false, deletedAt: null, lastSeenAt: lastSeen.get(id) ?? new Date(0) })) : [];
      return Object.assign(Promise.resolve(rows), { limit: async () =>
        table === users && condition?.value === 'subject' && subjectStatus ? [subjectStatus] : rows });
    } }) }),
    update: () => ({ set: (fields: { lastSeenAt: Date }) => ({ where: (condition: { value: string }) => { lastSeen.set(condition.value, fields.lastSeenAt); return Promise.resolve(); } }) }),
  };
  const peers = async () => new Set(['subject', 'peer']);
  const drizzle = { eq: (_field: unknown, value: unknown) => ({ value }), and: (...args: unknown[]) => args, or: (...args: unknown[]) => args, inArray: (...args: unknown[]) => args, sql: () => ({}) };
  class Redis { psubscribe() {} on() {} }
  const schema = { users, lastSeenExceptions: exceptions, conversationMembers: {}, conversations: {}, serverMembers: {} };
  const deps: Record<string, unknown> = {
    ioredis: { default: Redis }, './auth.js': { superAdminId: () => null, verifyToken: (token: string) => ({ sub: token, gen: 0 }), tokenGenValid: async () => true },
    './authGuard.js': { clientIp: () => `ip-${++next}`, rateHit: async () => true },
    './blocks.js': { isBlockedBy: async () => false, onBlockChange() {} }, './db/index.js': { db }, './db/peerQueries.js': { loadPeers: peers, arePeers: async () => true },
    './db/schema.js': schema, 'drizzle-orm': drizzle, './env.js': { env: { redisUrl: 'unused-test-transport' } },
    './gatewayRules.js': rules, './gatewayTyping.js': { relayTyping: async () => {} }, './permissions.js': { getChannelAudience: async () => [], getMemberContext: async () => null },
    './pushRules.js': push, './realtime.js': { publishToChannel() {} }, './sessionVisibility.js': session, './userVisibilityHub.js': hub,
  };
  const globals = { Date: ClockDate, Buffer,
    setTimeout: (fn: () => void, ms: number) => { const id = { unref() {} }; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout: (id: object) => { timers.delete(id); },
  };
  const gateway = execute<Pick<typeof import('./gateway.js'), 'isUserOnline' | 'isUserDmPresent' | 'isUserActive' | 'configureGatewayFed' | 'setRemoteDmPresence' | 'hasRecentInput'> & { registerGateway(app: unknown, idle: (id: string) => Promise<void>): void }>(source('gateway.ts', change), deps, globals);
  let connect!: (socket: Socket, request: unknown) => void;
  const fired: string[] = [];
  gateway.registerGateway({ get: (_path: string, _options: unknown, handler: typeof connect) => { connect = handler; } }, async id => { fired.push(id); });
  const open = async (id: string, hidden = false) => { const socket = new Socket(); connect(socket, {}); await socket.frame({ t: 'identify', token: id, caps: ['presence5'], hidden }); await settle(); return socket; };
  const seen = execute<{ lastSeenFor: (viewer: string, subject: string) => Promise<{ online: boolean; at: string }> }>(source('lastSeen.ts', change), {
    ...deps, './gateway.js': gateway, './lastSeenRules.js': lastSeenRules, './conversations.js': { peerReadKeys: async () => [] },
  }, globals);
  return { ...gateway, open, tick, seen, connect, fired, now: () => now };
}
async function settle() { for (let i = 0; i < 8; i++) await Promise.resolve(); }
async function checkHidden(change?: Change) {
  const gate = setup(change); const peer = await gate.open('peer'); const subject = await gate.open('subject'); peer.messages.length = 0;
  await subject.frame({ t: 'active', on: true }); assert.equal(gate.isUserActive('subject'), true);
  await subject.frame({ t: 'visible', on: false }); await gate.tick(1999);
  assert.equal(gate.isUserDmPresent('subject'), true); assert.deepEqual(peer.messages, []);
  await gate.tick(1);
  assert.deepEqual(peer.messages, [{ t: 'online.away', userId: 'subject', away: true }], 'скрытие даёт один away без online.update');
  assert.equal(gate.isUserOnline('subject'), true); assert.equal(gate.isUserDmPresent('subject'), false);
  await subject.frame({ t: 'active', on: true }); assert.equal(gate.isUserActive('subject'), false, 'скрытое соединение не становится активным');
  const seen = await gate.seen.lastSeenFor('peer', 'subject');
  assert.equal(seen.online, false, 'last-seen использует присутствие ЛС, не сокет'); assert.equal(seen.at, new Date(gate.now()).toISOString(), 'last-seen свежий после скрытия');
  peer.messages.length = 0; subject.close(); await settle();
  assert.deepEqual(peer.messages, [{ t: 'online.update', userId: 'subject', online: false }, { t: 'online.away', userId: 'subject', away: false }], 'выход рассылается строго раньше снятия away');
  assert.equal(gate.isUserOnline('subject'), false); peer.close();
}
it('при переподключении свой статус исправляет старый признак автоматики без утечки собеседнику', async () => {
  for (const [s, auto, expected] of [['online', true, false], ['away', true, true], ['away', false, false]] as const) {
    const gate = setup(undefined, { s, auto });
    const peer = await gate.open('peer');
    peer.messages.length = 0;
    const self = await gate.open('subject');
    assert.deepEqual(self.messages.filter(m => m.t === 'self.status'), [{ t: 'self.status', status: s, statusAuto: expected }]);
    assert.equal(peer.messages.some(m => m.t === 'self.status' || 'statusAuto' in m), false);
    self.close();
    peer.close();
  }
});

it('закрытие до завершения входа не оставляет фантом и не отключает второе устройство', async () => {
  for (const beforeLookup of [true, false]) {
    const gate = setup();
    const other = await gate.open('subject');
    const s = new Socket();
    gate.connect(s, {});
    const login = s.frame({ t: 'identify', token: 'subject' });
    const active = s.frame({ t: 'active', on: true });
    if (!beforeLookup) await Promise.resolve();
    s.close();
    await Promise.all([login, active]);
    assert.deepEqual(s.messages, []);
    assert.equal(gate.isUserActive('subject'), false);
    assert.equal(gate.isUserOnline('subject'), true);
    other.close();
    assert.equal(gate.isUserOnline('subject'), false);
    assert.equal(gate.isUserDmPresent('subject'), false);
  }
});

it('активность за компьютером защищает от ухода с телефона, после заморозки обоих работает один таймер', async () => {
  const gate = setup();
  const { fired } = gate;
  const phone = await gate.open('subject', true);
  const pc = await gate.open('subject');
  await phone.frame({ t: 'idle', ms: 600_000 });
  await pc.frame({ t: 'idle', ms: 10_000 });
  await gate.tick(589_999);
  assert.equal(gate.hasRecentInput('subject'), true);
  assert.equal(gate.isUserActive('subject'), false);
  await gate.tick(1);
  assert.equal(gate.hasRecentInput('subject'), false);
  await pc.frame({ t: 'idle', ms: 600_000 });
  await gate.tick(34_999);
  assert.deepEqual(fired, []);
  await gate.tick(1);
  assert.deepEqual(fired, ['subject']);
  pc.close();
  phone.close();
});

it('повторный ввод продлевает отсчёт, последнее закрытие отменяет уход, старый клиент не уводится сервером', async () => {
  const gate = setup();
  const { fired } = gate;
  const a = await gate.open('subject');
  for (const ms of [null, '1', -1, 0.1, 600_001]) await a.frame({ t: 'idle', ms });
  await gate.tick(700_000);
  assert.deepEqual(fired, []);
  await a.frame({ t: 'idle', ms: 600_000 });
  await gate.tick(30_000);
  await a.frame({ t: 'idle', ms: 0 });
  await gate.tick(5_000);
  assert.deepEqual(fired, []);
  const legacy = await gate.open('subject');
  await gate.tick(700_000);
  assert.deepEqual(fired, []);
  a.close();
  legacy.close();
  const last = await gate.open('subject');
  await last.frame({ t: 'idle', ms: 600_000 });
  last.close();
  await gate.tick(700_000);
  assert.deepEqual(fired, []);
});

it('ввод старого клиента остаётся активным десять минут после потери фокуса независимо от пушей', async () => {
  const gate = setup();
  const old = await gate.open('subject');
  await old.frame({ t: 'active', on: true });
  await gate.tick(40_000);
  assert.equal(gate.hasRecentInput('subject'), false);
  await old.frame({ t: 'active', on: true });
  await old.frame({ t: 'active', on: false });
  assert.equal(gate.isUserActive('subject'), false);
  await gate.tick(599_999);
  assert.equal(gate.hasRecentInput('subject'), true);
  await gate.tick(1);
  assert.equal(gate.hasRecentInput('subject'), false);
  old.close();
});

it('при входе виден чужой «отошёл», но скрытый участник и признак автоматики в снимок не попадают', async () => {
  for (const s of ['away', 'invisible']) {
    const gate = setup(undefined, { s, auto: true });
    const subject = await gate.open('subject');
    const peer = await gate.open('peer');
    const snap = peer.messages.find(m => m.t === 'online.snapshot')!;
    assert.deepEqual(snap.statuses, s === 'away' ? [['subject', 'away']] : undefined);
    assert.equal('statusAuto' in snap, false);
    peer.messages.length = 0;
    subject.close();
    const again = await gate.open('subject');
    await settle();
    const announcements = peer.messages.filter(m => m.t === 'online.update' && m.online);
    assert.deepEqual(announcements, s === 'away'
      ? [{ t: 'online.update', userId: 'subject', online: true, status: 'away' }] : []);
    again.close();
    peer.close();
  }
});

it('шлюз: скрытие через 2с, D10, last-seen и порядок offline перед away:false', async () => { await checkHidden(); });
it('шлюз: скрытый identify сообщает away:true раньше online:true, возвращение отменяет уход', async () => {
  const gate = setup(); const peer = await gate.open('peer'); peer.messages.length = 0;
  const subject = await gate.open('subject', true);
  assert.deepEqual(peer.messages, [{ t: 'online.away', userId: 'subject', away: true }, { t: 'online.update', userId: 'subject', online: true }]);
  assert.equal(gate.isUserDmPresent('subject'), false);
  await subject.frame({ t: 'visible', on: true }); await settle(); assert.equal(gate.isUserDmPresent('subject'), true);
  peer.messages.length = 0; await subject.frame({ t: 'visible', on: false }); await gate.tick(1999);
  await subject.frame({ t: 'visible', on: true }); await gate.tick(1); assert.deepEqual(peer.messages, []);
  subject.close(); peer.close();
});
for (const [name, change, failure] of [
  ['away снят до offline', { file: 'gateway.ts', from: "hub.deliverAboutUser(conn.userId, { t: 'online.update', userId: conn.userId, online: false });", to: "syncDmAway(conn.userId); hub.deliverAboutUser(conn.userId, { t: 'online.update', userId: conn.userId, online: false });" }, 'выход рассылается строго'],
  ['active скрытого', { file: 'gateway.ts', from: '!visibility.isHidden(conn) && connActive(at, now)', to: 'connActive(at, now)' }, 'скрытое соединение не становится'],
  ['last-seen считает сокет', { file: 'lastSeen.ts', from: "import { isUserDmPresent } from './gateway.js';", to: "import { isUserOnline as isUserDmPresent } from './gateway.js';" }, 'last-seen использует'],
] as [string, Change, string][]) {
  it(`шлюз: исходниковый мутант «${name}» пойман`, async () => {
    await checkHidden();
await gatedCounterfact(async () => {
    await assert.rejects(() => checkHidden(change), (error: unknown) => error instanceof assert.AssertionError && error.message.includes(failure));
});
  });
}
it('планировщик получает пробу присутствия ЛС, а мутант сокетного онлайна ловится', async () => {
  const gate = setup(); const socket = await gate.open('subject', true);
  const index = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  const anchor = 'startScheduledWorker({ isOnline: isUserDmPresent });'; assert.equal(index.split(anchor).length, 2);
  const call = index.slice(index.indexOf(anchor), index.indexOf(anchor) + anchor.length);
  const check = (code: string) => {
    let probe!: (id: string) => boolean;
    runInNewContext(code, { startScheduledWorker: (deps: { isOnline: typeof probe }) => { probe = deps.isOnline; }, isUserDmPresent: gate.isUserDmPresent, isUserOnline: gate.isUserOnline });
    assert.equal(probe('subject'), false, 'планировщик не считает скрытый сокет присутствием');
  };
  check(call); gatedCounterfact(() => { const mutant = call.replace('isUserDmPresent', 'isUserOnline'); assert.notEqual(mutant, call);
  assert.throws(() => check(mutant), (error: unknown) => error instanceof assert.AssertionError && error.message.includes('планировщик не считает')); }); socket.close();
});

async function remotePresenceScenario(change?: Change) {
  const gate = setup(change); const peer = await gate.open('peer'); peer.messages.length = 0;
  gate.setRemoteDmPresence('subject', true); await settle();
  assert.equal(gate.isUserDmPresent('subject'), true, 'отметка дома даёт присутствие ЛС без сокета');
  assert.equal(gate.isUserOnline('subject'), true);
  assert.deepEqual(peer.messages, [{ t: 'online.update', userId: 'subject', online: true }]);
  gate.setRemoteDmPresence('subject', true); await settle();
  assert.equal(peer.messages.length, 1, 'повтор отметки дома не шлёт второй online.update');
  gate.setRemoteDmPresence('subject', false); await settle();
  assert.equal(gate.isUserDmPresent('subject'), false);
  assert.equal(gate.isUserOnline('subject'), false, 'повтор online не увеличивает счётчик хаба');
  assert.deepEqual(peer.messages, [
    { t: 'online.update', userId: 'subject', online: true }, { t: 'online.update', userId: 'subject', online: false },
  ], 'после одного offline счётчик дома снят');
  gate.setRemoteDmPresence('subject', false); await settle(); assert.equal(peer.messages.length, 2); peer.close();
}

it('R197 дом соседа включает и выключает присутствие, повтор обеих отметок не шумит', async () => {
  await remotePresenceScenario();
});

it('R197 отметка дома и гостевой сокет считаются независимо в обоих порядках выхода', async () => {
  for (const first of ['socket', 'home'] as const) {
    const gate = setup(); const peer = await gate.open('peer'); const socket = await gate.open('subject');
    peer.messages.length = 0; gate.setRemoteDmPresence('subject', true); await settle();
    assert.deepEqual(peer.messages, [], 'дополнительная отметка не дублирует уже объявленный online');
    if (first === 'socket') socket.close(); else gate.setRemoteDmPresence('subject', false);
    await settle();
    assert.equal(gate.isUserOnline('subject'), true, 'первый выход оставляет второго владельца счётчика');
    assert.equal(gate.isUserDmPresent('subject'), true);
    assert.deepEqual(peer.messages, []);
    if (first === 'socket') gate.setRemoteDmPresence('subject', false); else socket.close();
    await settle();
    assert.equal(gate.isUserOnline('subject'), false); assert.equal(gate.isUserDmPresent('subject'), false);
    assert.deepEqual(peer.messages, [{ t: 'online.update', userId: 'subject', online: false }]); peer.close();
  }
});

async function hookPresenceScenario(change?: Change) {
  const gate = setup(change); const calls: unknown[][] = [];
  gate.configureGatewayFed({ typing() {}, presence: (...args) => { calls.push(args); } });
  const one = await gate.open('subject'); const two = await gate.open('subject');
  assert.deepEqual(calls, [['subject', true]], 'крючок не повторяет online при втором устройстве');
  await one.frame({ t: 'visible', on: false }); await gate.tick(2000);
  assert.deepEqual(calls, [['subject', true]], 'скрытие одного устройства не меняет присутствие');
  await two.frame({ t: 'visible', on: false }); await gate.tick(2000);
  assert.deepEqual(calls, [['subject', true], ['subject', false]]);
  await two.frame({ t: 'visible', on: false }); await gate.tick(2000);
  assert.equal(calls.length, 2);
  await one.frame({ t: 'visible', on: true });
  assert.deepEqual(calls, [['subject', true], ['subject', false], ['subject', true]]);
  gate.configureGatewayFed(null); one.close(); two.close(); await settle(); assert.equal(calls.length, 3);
}

it('R197 крючок присутствия получает только переходы, а не каждый сокет и visible кадр', async () => {
  await hookPresenceScenario();
});

for (const [name, change, check, failure] of [
  ['удалённый набор отсутствует в isUserDmPresent', { file: 'gateway.ts', from: 'if (remoteDmPresent.has(userId)) return true;', to: 'if (false) return true;' }, remotePresenceScenario, 'отметка дома даёт присутствие'],
  ['повторная отметка увеличивает счётчик', { file: 'gateway.ts', from: 'if (remoteDmPresent.has(userId) === online) return;', to: 'if (!online && !remoteDmPresent.has(userId)) return;' }, remotePresenceScenario, 'повтор online не увеличивает'],
  ['крючок зовётся без перехода', { file: 'gateway.ts', from: 'if (now !== was) fedHooks?.presence(userId, now);', to: 'fedHooks?.presence(userId, now);' }, hookPresenceScenario, 'крючок не повторяет online'],
] as [string, Change, (change?: Change) => Promise<void>, string][]) {
  it(`R197 мутант «${name}» останавливается адресной проверкой присутствия`, async () => {
    await check();
    await gatedCounterfact(async () => {
    await assert.rejects(check(change), e => e instanceof assert.AssertionError && e.message.includes(failure));
    });
  });
}

async function remoteGuestScenario(change?: Change) {
  const gate = setup(change); const hooks: unknown[][] = [];
  gate.configureGatewayFed({ typing() {}, presence: (...args) => { hooks.push(args); }, isRemote: id => id === 'subject' });
  const socket = await gate.open('subject');
  assert.equal(gate.isUserOnline('subject'), true);
  assert.equal(gate.isUserDmPresent('subject'), false, 'гостевой сокет не объявляет тень присутствующей в ЛС');
  assert.deepEqual(hooks, [], 'гостевой identify не создаёт исходящий presence для тени');
  gate.setRemoteDmPresence('subject', true); await settle();
  assert.equal(gate.isUserDmPresent('subject'), true);
  gate.setRemoteDmPresence('subject', false); await settle();
  assert.equal(gate.isUserDmPresent('subject'), false); assert.equal(gate.isUserOnline('subject'), true);
  socket.close(); await settle(); assert.equal(gate.isUserOnline('subject'), false);
}
it('R201 гостевой сокет сохраняет серверный онлайн, но presence ЛС тени задаётся только домом', async () => { await remoteGuestScenario(); });
it('R201 мутант гостевого присутствия пойман живым identify без отметки дома', async () => {
  await remoteGuestScenario();
  await gatedCounterfact(async () => {
  await assert.rejects(remoteGuestScenario({ file: 'gateway.ts', from: 'if (fedHooks?.isRemote?.(userId)) return false;', to: '// guest socket counted' }),
    e => e instanceof assert.AssertionError && e.message.includes('гостевой сокет не объявляет'));
});
});
