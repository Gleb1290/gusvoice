import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import cors from '@fastify/cors';
import { STICKER_MAX_BYTES } from '@gusvoice/shared';
import Fastify from 'fastify';
import { createCorsOrigins } from '../corsOriginsCore.js';
import { gameEmojiRoutes } from './gameEmoji.js';

const origin = 'https://voice.example.test';
const tgs = gzipSync(JSON.stringify({ layers: [{}] }));
const prefix = '/api/game-emoji';

function fixture(t: TestContext, overrides: Partial<Parameters<typeof gameEmojiRoutes>[1]> = {}) {
  const app = Fastify();
  const packs: string[] = [];
  const files: string[] = [];
  let time = 0;
  const corsOrigins = createCorsOrigins({ staticOrigins: [origin], readOrigins: async () => [], now: () => time });
  void app.register(cors, { origin: corsOrigins.corsOriginCheck, exposedHeaders: ['Retry-After'] });
  void app.register(gameEmojiRoutes, {
    prefix: '/api',
    telegramConfigured: () => true,
    rateHit: async () => 0,
    clientIp: (req) => req.ip,
    now: () => time,
    async getStickerSet(name) {
      packs.push(name);
      return {
        name, title: name,
        stickers: Array.from({ length: name === 'SlotMachineAnimated' ? 21 : 6 }, (_value, index) => ({
          file_id: `${name}:${index}`, is_animated: true,
        })),
      };
    },
    async downloadSticker(id) {
      files.push(id);
      return { buffer: tgs, format: 'tgs' };
    },
    ...overrides,
  });
  t.after(() => app.close());
  return {
    packs, files,
    advance(ms: number) { time += ms; },
    get(path: string, from = origin, remoteAddress = '192.0.2.1') {
      return app.inject({ url: `${prefix}/${path}`, headers: { origin: from }, remoteAddress });
    },
  };
}

it('после перезапуска берёт клип из общего кэша, а отключение импорта закрывает и кэш', async t => {
  const saved = new Map<string, Buffer>();
  const sharedClips = {
    read: async (key: string) => saved.get(key) ?? null,
    write: async (key: string, data: Buffer) => { saved.set(key, data); },
  };
  const first = fixture(t, { sharedClips });
  assert.equal((await first.get('slot/0')).statusCode, 200);
  assert.equal(first.files.length, 1);
  const reopened = fixture(t, { sharedClips, getStickerSet: async () => { throw Error('offline'); } });
  const response = await reopened.get('slot/0');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.rawPayload, tgs);
  assert.equal((await reopened.get('basketball/0')).statusCode, 503);
  const disabled = fixture(t, { sharedClips, telegramConfigured: () => false });
  assert.equal((await disabled.get('slot/0')).statusCode, 503);
});

it('без входа отдаёт крайние кадры обеих игр настоящими байтами TGS', async (t) => {
  const f = fixture(t);
  for (const path of ['slot/0', 'slot/20', 'basketball/0', 'basketball/5']) {
    const response = await f.get(path);
    assert.equal(response.statusCode, 200, path);
    assert.deepEqual(response.rawPayload, tgs);
    assert.equal(response.headers['content-type'], 'application/gzip');
    assert.equal(response.headers['content-length'], String(tgs.length));
    assert.equal(response.headers['content-encoding'], undefined);
    assert.equal(response.headers['cache-control'], 'public, max-age=86400, no-transform');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['access-control-allow-origin'], origin);
  }
  const other = await f.get('slot/0', 'https://other.example.test');
  assert.equal(other.headers['access-control-allow-origin'], undefined);
  assert.deepEqual(f.packs, ['SlotMachineAnimated', 'DiceBasketball']);
  assert.deepEqual(f.files, ['SlotMachineAnimated:0', 'SlotMachineAnimated:20', 'DiceBasketball:0', 'DiceBasketball:5']);
});

it('неизвестные игры и индексы вне закрытого списка не вызывают Telegram', async (t) => {
  const f = fixture(t);
  for (const path of ['SlotMachineAnimated/0', 'constructor/0', 'slot/21', 'basketball/6', 'slot/-1',
    'slot/00', 'slot/-0', 'slot/+1', 'slot/1.0', 'slot/1e0', 'slot/%201', 'slot/Infinity']) {
    const response = await f.get(path);
    assert.equal(response.statusCode, 404, path);
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  assert.deepEqual(f.packs, []);
  assert.deepEqual(f.files, []);
});

it('без Telegram клиент получает код для подстановки обычного эмодзи', async (t) => {
  const f = fixture(t, { telegramConfigured: () => false });
  const response = await f.get('basketball/5');
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().reason, 'game-emoji.not_configured');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['access-control-allow-origin'], origin);
  assert.deepEqual(f.packs, []);
  assert.deepEqual(f.files, []);
});

it('параллельные чтения делят запрос состава набора и скачивание каждого файла', async (t) => {
  const ids: string[] = [];
  const f = fixture(t, {
    async downloadSticker(id) {
      ids.push(id);
      await new Promise<void>((resolve) => setImmediate(resolve));
      return { buffer: tgs, format: 'tgs' };
    },
  });
  const responses = await Promise.all(Array.from({ length: 60 }, (_value, i) => f.get(`slot/${i % 3}`)));
  for (const response of responses) assert.equal(response.statusCode, 200);
  assert.deepEqual(f.packs, ['SlotMachineAnimated']);
  assert.deepEqual(ids.sort(), ['SlotMachineAnimated:0', 'SlotMachineAnimated:1', 'SlotMachineAnimated:2']);
  f.advance(86_399_999);
  assert.equal((await f.get('slot/0')).statusCode, 200);
  assert.equal(ids.length, 3);
  f.advance(1);
  assert.equal((await f.get('slot/0')).statusCode, 200);
  assert.equal(f.packs.length, 2);
  assert.equal(ids.length, 4);
});

it('кэшированные и холодные ассеты делят штатный лимит по IP', async (t) => {
  const hits = new Map<string, number>();
  const f = fixture(t, {
    rateHit: async (key, max, windowS) => {
      assert.equal(max, 120);
      assert.equal(windowS, 60);
      const count = (hits.get(key) ?? 0) + 1;
      hits.set(key, count);
      return count > 1 ? 17 : 0;
    },
  });
  assert.equal((await f.get('slot/0')).statusCode, 200);
  const blocked = await f.get('slot/0');
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers['retry-after'], '17');
  assert.equal(blocked.headers['cache-control'], 'no-store');
  assert.equal((await f.get('basketball/5')).statusCode, 429);
  assert.equal((await f.get('basketball/5', origin, '192.0.2.2')).statusCode, 200);
  assert.deepEqual(f.files, ['SlotMachineAnimated:0', 'DiceBasketball:5']);
});

it('зависшее скачивание отпускает клиентов и повторяется только по окончании паузы', async (t) => {
  let downloads = 0;
  const f = fixture(t, {
    upstreamTimeoutMs: 20,
    async downloadSticker() {
      if (++downloads === 1) return new Promise(() => {});
      return { buffer: tgs, format: 'tgs' };
    },
  });
  const responses = await Promise.all([f.get('slot/1'), f.get('slot/1')]);
  for (const response of responses) {
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().reason, 'game-emoji.unavailable');
    assert.equal(response.headers['retry-after'], '60');
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  f.advance(59_999);
  assert.equal((await f.get('slot/1')).statusCode, 503);
  assert.equal(downloads, 1);
  f.advance(1);
  assert.equal((await f.get('slot/1')).statusCode, 200);
  assert.equal(downloads, 2);
});

it('зависание состава одного набора не блокирует другой набор', async (t) => {
  const names: string[] = [];
  const f = fixture(t, {
    upstreamTimeoutMs: 20,
    async getStickerSet(name) {
      names.push(name);
      if (name === 'SlotMachineAnimated') return new Promise(() => {});
      return { name, title: name, stickers: Array(6).fill({ file_id: 'basketball', is_animated: true }) };
    },
  });
  const responses = await Promise.all([f.get('slot/0'), f.get('slot/1'), f.get('basketball/0')]);
  assert.deepEqual(responses.map((response) => response.statusCode), [503, 503, 200]);
  assert.equal((await f.get('slot/2')).statusCode, 503);
  assert.deepEqual(names.sort(), ['DiceBasketball', 'SlotMachineAnimated']);
  assert.deepEqual(f.files, ['basketball']);
});

it('формат и размер файла проверяются до выдачи TGS', async (t) => {
  const maxed = Buffer.concat([tgs, Buffer.alloc(STICKER_MAX_BYTES - tgs.length)]);
  const f = fixture(t, {
    async downloadSticker(id) {
      if (id.endsWith(':0')) return { format: 'webp', buffer: tgs };
      if (id.endsWith(':1')) return { format: 'tgs', buffer: Buffer.alloc(20) };
      if (id.endsWith(':2')) return { format: 'tgs', buffer: Buffer.concat([maxed, Buffer.alloc(1)]) };
      return { format: 'tgs', buffer: maxed };
    },
  });
  for (const i of [0, 1, 2]) assert.equal((await f.get(`slot/${i}`)).statusCode, 503);
  const response = await f.get('slot/3');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.rawPayload, maxed);
});

it('клиент получает нейтральную ошибку, если Telegram отклоняет запрос', async (t) => {
  const f = fixture(t, { async getStickerSet() { throw new Error('Внутренняя ошибка Telegram'); } });
  const response = await f.get('slot/4');
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { error: 'Игровая анимация временно недоступна', reason: 'game-emoji.unavailable' });
});
