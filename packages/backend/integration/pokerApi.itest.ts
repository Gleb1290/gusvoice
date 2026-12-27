import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, mock, test } from 'node:test';
import { Permission } from '@gusvoice/shared';
import { eq } from 'drizzle-orm';
import Redis from 'ioredis';
import { channels, coinBalances, roles, serverEconomy, serverMembers, servers, users } from '../src/db/schema.js';
import { createTestDb, truncateAll, type TestDb } from './harness.js';
import type { PokerRequest } from '../src/gamePoker.js';

let t: TestDb;
let db: typeof import('../src/db/index.js').db;
let api: typeof import('../src/gamePoker.js');
let voice = new Set<string>();
const current = process.env.POKER_DEV_SERVER_ID;
const s = 'test', c = 'room', all = ['a','b','c','d','e','f','g'];
const rights = String(Permission.VIEW_CHANNEL | Permission.CONNECT);

before(async () => {
  process.env.POKER_DEV_SERVER_ID = s;
  mock.method(Redis.prototype, 'connect', async () => {});
  mock.method(Redis.prototype, 'publish', async () => 0);
  mock.method(Redis.prototype, 'get', async (key: string) => key === 'presence:ch:' + c
    ? JSON.stringify([...voice].map(userId => ({userId}))) : null);
  t = await createTestDb();
  db = (await import('../src/db/index.js')).db;
  api = await import('../src/gamePoker.js');
});
after(async () => {
  if (current === undefined) delete process.env.POKER_DEV_SERVER_ID;
  else process.env.POKER_DEV_SERVER_ID = current;
  await t?.close();
  mock.restoreAll();
});
beforeEach(async () => {
  await truncateAll(t.raw);
  voice = new Set(all);
  await db.insert(users).values(all.map(id => ({id, username:id, displayName:id, passwordHash:'unused', verified:true})));
  await db.insert(servers).values({id:s,name:'Стол',ownerId:'a'});
  await db.insert(serverMembers).values(all.map(userId => ({serverId:s,userId})));
  await db.insert(roles).values({serverId:s,id:'all',name:'Все',isEveryone:true,permissions:rights});
  await db.insert(channels).values({id:c,serverId:s,name:'игра',type:'voice'});
  await db.insert(serverEconomy).values({serverId:s,enabled:true,gamesEnabled:true,gamesBetMax:300,gamesDailyLossMax:500});
  await db.insert(coinBalances).values(all.map(userId => ({serverId:s,userId,balance:800})));
});

const get = (u='a', cmd?:PokerRequest) => api.pokerRequest(s,c,u,cmd);
async function packet(action:PokerRequest['action'],amount?:number):Promise<PokerRequest> {
  const { tableId, rev } = await get();
  return {tableId, rev, id:randomUUID(), action, amount};
}
async function start(n=2) {
  for (const id of all.slice(0,n)) await get(id,await packet('join',500));
  return get('a',await packet('start'));
}
const wallet = async () => (await db.select().from(coinBalances)).map(w => w.balance);
const back = async () => assert.ok((await wallet()).every(n => n===800));

test('Обычный инстанс открывает стол в голосе, а ограничение стенда не пускает с другого сервера', async () => {
  const { env } = await import('../src/env.js');
  const scope = env.pokerDevServerId;
  try {
    env.pokerDevServerId = 'another';
    await assert.rejects(get(), { code: 'unavailable' });
    env.pokerDevServerId = '*';
    const live = await start(6);
    assert.deepEqual(live.risk, [300, 300, 300, 300, 300, 300]);
    voice.delete('a');
    await assert.rejects(get(), { code: 'not_in_voice' });
    await api.pokerCloseServer(s);
    await back();
  } finally {
    env.pokerDevServerId = scope;
  }
});

test('Уход из голоса, снятие видимости и отключение игр закрывают доступ к личной руке', async () => {
  await start();
  assert.equal((await get('b')).hand!.pairs.flat().length,2);
  voice.delete('b');
  await assert.rejects(get('b'),{code:'not_in_voice'});
  voice.add('b');
  await db.update(roles).set({permissions:String(Permission.CONNECT)});
  await assert.rejects(get('b'),{code:'unavailable'});
  await db.update(roles).set({permissions:rights});
  await db.update(coinBalances).set({gamesOptOut:true}).where(eq(coinBalances.userId,'b'));
  await assert.rejects(get('b'),{code:'unavailable'});
  await db.update(serverEconomy).set({gamesEnabled:false});
  await assert.rejects(get(),{code:'unavailable'});
  await api.pokerCloseServer(s);
  await back();
});

test('Шесть личных снимков различаются, зритель не получает колоду и не может поставить', async () => {
  await start(6);
  const own = [];
  for (const id of all) {
    const view = await get(id);
    assert.ok(!('deck' in view.hand!));
    const cards = view.hand!.pairs.flat();
    assert.equal(cards.length, id==='g'?0:2);
    own.push(...cards);
  }
  assert.equal(new Set(own).size,12);
  await assert.rejects(get('g',{...await packet('move'),move:'call'}),{code:'not_seated'});
  await db.transaction(tx=>api.pokerCloseChannel(tx,s,c));
  await back();
});

test('Восстановление на каждом ходе сохраняет банк и однократное списание комиссии', async () => {
  let v=await start();
  for (const move of [30,'call',40,'call',60,'call','check',70,'call'] as const) {
    const id=all[v.hand!.turn!];
    const cmd={...await packet('move'),move};
    v=await get(id,cmd);
    assert.equal((await get(id,cmd)).rev,v.rev);
  }
  assert.equal(v.hand!.result!.fee,28);
  assert.equal(v.funds[0]+v.funds[1],972);
  for(const id of ['a','b']) await get(id,await packet('leave'));
  assert.equal((await wallet()).reduce((a,b)=>a+b),800*7-28);
});

test('Вход на 15 000 и докупка до лимита сохраняют риск в 300 и возвращают свободный остаток', async () => {
  await db.update(coinBalances).set({ balance: 15_000 });
  await assert.rejects(get('a',await packet('join',15_001)),{code:'bad-amount'});
  const first=await get('a',await packet('join',15_000));
  assert.equal(first.wallet,0);
  await get('b',await packet('join',14_900));
  const second=await get('b',await packet('topup',100));
  assert.deepEqual(second.funds,[15_000,15_000]);
  const v=await get('b',await packet('start'));
  assert.deepEqual(v.risk,[300,300]);
  assert.equal(v.hand?.pot,15);
  await get('a',{...await packet('move'),move:'fold'});
  assert.equal((await get('a',await packet('leave'))).wallet,14_995);
  assert.equal((await get('b',await packet('leave'))).wallet,15_005);
});

test('Смена границ обновляет открытый стол, сохраняет старые фишки и ограничивает следующие покупки', async () => {
  const initial=await get('a',await packet('join',600));
  assert.deepEqual(initial.buyIn,{min:100,max:15_000});
  const old=await packet('join',249);
  await db.update(serverEconomy).set({pokerBuyInMin:250,pokerBuyInMax:350});
  const v=await get('b');
  assert.equal(v.rev,initial.rev);
  assert.deepEqual(v.buyIn,{min:250,max:350});
  await assert.rejects(get('b',old),{code:'buy-in-changed'});
  await assert.rejects(get('b',await packet('join',351)),{code:'buy-in-changed'});
  await get('b',await packet('join',250));
  await assert.rejects(get('b',await packet('topup',101)),{code:'buy-in-changed'});
  const more=await get('b',await packet('topup',100));
  assert.deepEqual(more.funds,[600,350]);
  await assert.rejects(get('a',await packet('topup',100)),{code:'buy-in-changed'});
  await get('a',await packet('leave'));
  await get('b',await packet('leave'));
  await back();
});

test('Отказ после блокировки средств не меняет ни баланс, ни ревизию, повтор вывода безвреден', async () => {
  const join=await packet('join',500);
  const v=await get('a',join);
  assert.equal((await get('a',join)).wallet,300);
  await assert.rejects(get('a',await packet('topup',400)),{code:'poor'});
  const topup=await packet('topup',100);
  assert.equal(topup.rev,v.rev);
  assert.equal((await get('a',topup)).wallet,200);
  const leave=await packet('leave');
  await get('a',leave);await get('a',leave);
  await back();
});

test('Отмена при удалении участника возвращает средства соседям, старое действие неприменимо', async () => {
  await start();
  const cmd={...await packet('move'),move:'fold' as const};
  await db.transaction(async tx=>{const release=await api.pokerLockAccount(tx,'b');await release()});
  await assert.rejects(get('a',cmd),{code:'stale'});
  await back();
});

test('До подтверждения всех игроков повторная раздача не берёт блайнды, готовность можно снять', async () => {
  await start();
  await get('a',{...await packet('move'),move:'fold'});
  const cmd=await packet('start');
  const pending=await get('b',cmd);
  assert.deepEqual(pending.ready,[false,true]);
  assert.equal(pending.deadline,null);
  assert.equal(pending.round,1);
  assert.deepEqual(pending.risk,[0,0]);
  assert.deepEqual((await get('b',cmd)).ready,pending.ready);
  assert.deepEqual((await get('b',await packet('start'))).ready,[false,false]);
  await get('b',await packet('start'));
  const next=await get('a',await packet('start'));
  assert.equal(next.round,2);
  assert.equal(next.hand?.button,1);
  assert.deepEqual(next.ready,[false,false]);
  assert.deepEqual(next.risk,[300,300]);
});

test('Закрытый стол блокирует новую ставку, при возвращении до вывода место сохраняется', async () => {
  await get('a',await packet('join',300));
  await get('b',await packet('join',300));
  await t.raw.exec("UPDATE poker_tables SET seen=seen - 'b'");
  const cmd=await packet('start');
  await assert.rejects(get('a',cmd),{code:'not_ready'});
  assert.deepEqual((await get('b')).risk,[0,0]);
  assert.equal((await get('a',cmd)).hand?.pot,15);
});

test('Таймер возвращает оба неактивных стека даже без открытой вкладки', async () => {
  await get('a',await packet('join',300));await get('b',await packet('join',500));
  await t.raw.exec("UPDATE poker_tables SET due_at=now(),seen='{}'::jsonb");
  await api.pokerTick();
  assert.deepEqual((await get()).players,[]);
  await back();
});

async function largeTable(maxRisk = 1500) {
  await db.update(coinBalances).set({balance:15_000});
  await db.update(serverEconomy).set({gamesBetMax:maxRisk, gamesDailyLossMax:0});
}
async function confirmBlind(u: string, maxBigBlind: number, amount?: number) {
  return get(u,{...await packet(amount === undefined ? 'start' : 'join',amount), maxBigBlind});
}

test('Вход по 15 000 с резервом 1500 даёт 75/150, после паса сохраняются уровень и все монеты', async () => {
  await largeTable();
  assert.equal((await get()).nextBigBlind,150);
  for (const id of ['a','b']) await confirmBlind(id,150,15_000);
  const cmd={...await packet('start'),maxBigBlind:150};
  const started=await get('a',cmd);
  assert.deepEqual(started.risk,[1500,1500]);
  assert.deepEqual(started.hand?.bet,[75,150]);
  assert.equal(started.hand?.limits?.min,300);
  assert.equal((await get('a',cmd)).hand?.pot,225);
  await assert.rejects(get('a',{...cmd,maxBigBlind:100}),{code:'id_conflict'});
  const done=await get('a',{...await packet('move'),move:'fold'});
  assert.equal(done.hand?.result?.fee,0);
  assert.deepEqual(done.funds,[14_925,15_075]);
  assert.equal(done.nextBigBlind,150);
  assert.deepEqual((await confirmBlind('b',150)).risk,[0,0]);
  assert.equal((await confirmBlind('a',150)).hand?.pot,225);
});

test('При лимите 300 вход 15 000 даёт 15/30, текущая рука и её комиссия не меняются вместе с настройкой', async () => {
  await largeTable(300);
  assert.equal((await get()).nextBigBlind,30);
  for (const id of ['a','b']) await confirmBlind(id,30,15_000);
  const started=await confirmBlind('a',30);
  assert.deepEqual(started.hand?.bet,[15,30]);
  assert.deepEqual(started.risk,[300,300]);
  await db.update(serverEconomy).set({gamesBetMax:100});
  const restored=await get();
  assert.equal(restored.nextBigBlind,10);
  assert.equal(restored.hand?.bigBlind,30);
  await get('a',{...await packet('move'),move:300});
  const call={...await packet('move'),move:'call' as const};
  const done=await get('b',call);
  assert.equal(done.hand?.result?.fee,42);
  assert.equal(done.funds[0]+done.funds[1],29_958);
  assert.deepEqual((await get('b',call)).funds,done.funds);
  assert.deepEqual((await t.raw.query('SELECT big_blind,fee FROM poker_hands')).rows,[{big_blind:30,fee:42}]);
  for (const id of ['a','b']) await get(id,await packet('leave'));
  assert.equal((await wallet()).reduce((a,b)=>a+b),15_000*7-42);
});

test('Смешанный стол требует согласий заново перед каждой рукой, старый клиент оставляет 5/10', async () => {
  await largeTable();
  await confirmBlind('a',150,15_000);
  assert.equal((await get('b',await packet('join',15_000))).nextBigBlind,10);
  assert.equal((await confirmBlind('a',150)).hand?.pot,15);
  await get('a',{...await packet('move'),move:'fold'});
  assert.equal((await confirmBlind('a',150)).nextBigBlind,150);
  assert.equal((await get('b',await packet('start'))).hand?.pot,15);
  await get('b',{...await packet('move'),move:'fold'});
  assert.deepEqual((await confirmBlind('a',150)).ready,[true,false]);
  assert.equal((await confirmBlind('b',150)).hand?.pot,225);
});

test('Короткий стек снижает потолок до 5/10, докупка и выход не повышают его до повторного согласия', async () => {
  await largeTable();
  await db.update(serverEconomy).set({pokerBuyInMax:4000});
  assert.equal((await get()).nextBigBlind,50);
  await db.update(serverEconomy).set({pokerBuyInMax:15_000});
  for (const id of ['a','b']) await confirmBlind(id,150,15_000);
  assert.equal((await confirmBlind('c',150,100)).nextBigBlind,10);
  const more=await get('c',await packet('topup',14_900));
  assert.deepEqual(more.funds,[15_000,15_000,15_000]);
  assert.equal(more.nextBigBlind,10);
  assert.equal((await get('c',await packet('leave'))).nextBigBlind,10);
  assert.equal((await confirmBlind('a',150)).hand?.pot,15);
});

test('Личный остаток 199 понижает блайнд до 10, хотя серверный предел и согласия допускают 150', async () => {
  await largeTable();
  for (const id of ['a','b']) await confirmBlind(id,150,15_000);
  await db.update(coinBalances).set({gamesLossLimit:199}).where(eq(coinBalances.userId,'b'));
  assert.equal((await get()).nextBigBlind,150);
  const v=await confirmBlind('a',150);
  assert.deepEqual(v.risk,[1500,199]);
  assert.deepEqual(v.hand?.bet,[5,10]);
});
