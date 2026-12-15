import { STICKER_MAX_BYTES, STICKER_MIME } from '@gusvoice/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { retryMessage } from '../authRules.js';
import type { downloadSticker, getStickerSet } from '../telegram.js';

const PACKS = {
  slot: { name: 'SlotMachineAnimated', count: 21 },
  basketball: { name: 'DiceBasketball', count: 6 },
};
const ASSET_MAX_AGE_S = 86_400;
const RETRY_AFTER_S = 60;
const UPSTREAM_TIMEOUT_MS = 5_000;
const RATE_TIMEOUT_MS = 2_000;
const RATE_MAX = 120;
const RATE_WINDOW_S = 60;

interface GameEmojiOptions {
  telegramConfigured(): boolean;
  getStickerSet: typeof getStickerSet;
  downloadSticker: typeof downloadSticker;
  clientIp(req: FastifyRequest): string;
  rateHit(key: string, max: number, windowS: number): Promise<number>;
  sharedClips?: {
    read(key: string): Promise<Buffer | null>;
    write(key: string, buffer: Buffer): Promise<unknown>;
  };
  now?: () => number;
  upstreamTimeoutMs?: number;
}

function isTgs(buffer: Buffer | null): buffer is Buffer {
  return !!buffer && buffer.length >= 18 && buffer.length <= STICKER_MAX_BYTES &&
    buffer[0] === 0x1f && buffer[1] === 0x8b && buffer[2] === 8;
}

async function withDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('game emoji deadline')), timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Один запрос на ключ, в том числе при холодном кэше и после истечения срока. */
function cached<K, T>(now: () => number) {
  const entries = new Map<K, { result: Promise<T | null>; expiresAt: number }>();
  return (key: K, load: () => Promise<T | null>): Promise<T | null> => {
    const previous = entries.get(key);
    if (previous && previous.expiresAt > now()) return previous.result;

    const result = Promise.resolve().then(load).catch(() => null);
    const entry = { result, expiresAt: Infinity };
    entries.set(key, entry);
    void result.then((value) => {
      entry.expiresAt = now() + (value === null ? RETRY_AFTER_S : ASSET_MAX_AGE_S) * 1_000;
    });
    return result;
  };
}

export async function gameEmojiRoutes(app: FastifyInstance, options: GameEmojiOptions): Promise<void> {
  const now = options.now ?? Date.now;
  const upstreamTimeoutMs = options.upstreamTimeoutMs ?? UPSTREAM_TIMEOUT_MS;
  // Ключи закрыты списком: максимум два запроса за составом наборов и 27 скачиваний за волну.
  const getPack = cached<string, Awaited<ReturnType<typeof getStickerSet>>>(now);
  const getAsset = cached<string, Buffer>(now);

  app.get<{ Params: { game: string; index: string } }>('/game-emoji/:game/:index', async (req, reply) => {
    const { game, index: rawIndex } = req.params;
    const pack = game === 'slot' || game === 'basketball' ? PACKS[game] : null;
    const index = Number(rawIndex);
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');

    if (!pack || !Number.isInteger(index) || index < 0 || index >= pack.count || String(index) !== rawIndex) {
      return reply.code(404).send({ error: 'Игровая анимация не найдена' });
    }
    if (!options.telegramConfigured()) {
      return reply.code(503).send({
        error: 'Игровые анимации из Telegram не настроены на этом инстансе',
        reason: 'game-emoji.not_configured',
      });
    }

    const unavailable = () => reply.code(503).header('Retry-After', String(RETRY_AFTER_S)).send({
      error: 'Игровая анимация временно недоступна',
      reason: 'game-emoji.unavailable',
    });

    let wait: number;
    try {
      wait = await withDeadline(options.rateHit(`game-emoji:${options.clientIp(req)}`, RATE_MAX, RATE_WINDOW_S), RATE_TIMEOUT_MS);
    } catch {
      return unavailable();
    }
    if (wait) return reply.code(429).header('Retry-After', String(wait)).send({ error: retryMessage(wait) });

    const key = `game-emoji:tgs:v1:${pack.name}:${index}`;
    const asset = await getAsset(key, async () => {
      if (options.sharedClips) {
        const saved = await withDeadline(options.sharedClips.read(key), RATE_TIMEOUT_MS).catch(() => null);
        if (isTgs(saved)) return saved;
      }
      const set = await getPack(pack.name, async () => {
        const found = await withDeadline(options.getStickerSet(pack.name), upstreamTimeoutMs);
        return Array.isArray(found?.stickers) && found.stickers.length === pack.count ? found : null;
      });
      const sticker = set?.stickers[index];
      if (!sticker?.is_animated || sticker.is_video || !sticker.file_id) return null;

      const file = await withDeadline(options.downloadSticker(sticker.file_id), upstreamTimeoutMs);
      if (file?.format !== 'tgs') return null;
      const { buffer } = file;
      if (!isTgs(buffer)) return null;
      if (options.sharedClips) {
        await withDeadline(options.sharedClips.write(key, buffer), RATE_TIMEOUT_MS).catch(() => {});
      }
      return buffer;
    });

    if (!asset) return unavailable();
    // Gzip — формат самого TGS. Content-Encoding не ставим: клиент распаковывает файл сам.
    return reply.type(STICKER_MIME.tgs).header('Cache-Control', `public, max-age=${ASSET_MAX_AGE_S}, no-transform`).send(asset);
  });
}
