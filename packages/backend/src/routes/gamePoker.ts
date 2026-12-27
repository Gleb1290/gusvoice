import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { isPokerBigBlind, POKER_BUY_IN_MAX, POKER_BUY_IN_MIN } from '@gusvoice/shared';
import { requireAuth } from '../auth.js';
import { pokerRequest, pokerTick } from '../gamePoker.js';
import { PokerMoneyError } from '../pokerMoney.js';

const path = '/servers/:id/poker/:channelId';
const params = z.object({ id: z.string().min(1).max(64), channelId: z.string().min(1).max(64) });
const base = z.object({ id: z.string().uuid(), tableId: z.string().uuid(), rev: z.number().int().min(0).safe() });
const amount = z.number().int().min(POKER_BUY_IN_MIN).max(POKER_BUY_IN_MAX);
const maxBigBlind = z.number().refine(isPokerBigBlind).optional();
const command = z.discriminatedUnion('action', [
  base.extend({ action: z.literal('join'), amount, maxBigBlind }).strict(),
  base.extend({ action: z.literal('topup'), amount }).strict(),
  base.extend({ action: z.literal('leave') }).strict(),
  base.extend({ action: z.literal('start'), maxBigBlind }).strict(),
  base.extend({ action: z.literal('move'), move: z.union([z.enum(['call','check','fold']), z.number().int().positive().safe()]) }).strict(),
]);
const messages: Record<string,string> = {
  unavailable: 'Стол недоступен', not_in_voice: 'Войди в этот голосовой канал',
  'games-off': 'Игры выключены', 'opted-out': 'Экономика отключена', 'games-opted-out': 'Участие в играх отключено',
  poor: 'Не хватает монет в кошельке', 'loss-limit': 'Достигнут дневной предел. Ставка не списана.',
  'over-bet-max': 'Лимит сервера меньше большого блайнда', 'bad-amount': `После докупки за столом может быть до ${POKER_BUY_IN_MAX.toLocaleString('ru-RU')} GC.`,
  'buy-in-changed': 'Сумма вне текущих границ стола. Проверьте сумму входа или докупки.',
  'already-seated': 'Сначала встань из-за другого стола', 'short-stack': 'Одному из игроков не хватает на большой блайнд',
  full: 'Все места заняты', 'in-hand': 'Дождись конца раздачи', in_hand: 'Дождись конца раздачи',
  not_ready: 'Нужно хотя бы два игрока. У всех должен быть открыт стол в этом голосовом канале.',
  stale: 'Стол уже изменился. Проверь новый ход.', not_turn: 'Сейчас ход другого игрока',
  invalid_move: 'Эта ставка уже недоступна', duplicate: 'Команда уже учтена',
  id_conflict: 'Эта команда уже использована', unbalanced: 'Расчёт остановлен. Деньги остались в резерве.',
};

export async function gamePokerRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);
  async function handle(req: FastifyRequest, reply: FastifyReply) {
    reply.header('Cache-Control', 'private, no-store');
    const ids = params.safeParse(req.params);
    const parsed = req.method === 'POST' ? command.safeParse(req.body) : undefined;
    if (!ids.success || (parsed && !parsed.success)) return reply.code(400).send({ error: 'invalid', reason: 'invalid', message: 'Проверь сумму и действие.' });
    try {
      return reply.send(await pokerRequest(ids.data.id, ids.data.channelId, req.user!.sub, parsed?.data));
    } catch (e) {
      if (!(e instanceof PokerMoneyError)) {
        // Ошибки драйвера могут содержать привязанные параметры, включая колоду.
        app.log.error({code: (e as {code?:string})?.code?.slice(0,8)}, 'poker transaction failed');
        return reply.code(503).send({ error:'unavailable', reason:'unavailable', message:'Стол временно недоступен' });
      }
      const code = e.code;
      const status = code === 'unavailable' ? 404 : code === 'not_in_voice' ? 403 : 409;
      return reply.code(status).send({ error:code, reason:code, message:messages[code] ?? 'Действие недоступно. Проверь состояние стола.' });
    }
  }
  app.get(path, handle);
  app.post(path, handle);
  let worker: NodeJS.Timeout | undefined;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await pokerTick(); }
    catch { app.log.warn('poker timer unavailable'); }
    finally { busy = false; }
  };
  app.addHook('onListen', async () => {
    await run();
    worker = setInterval(run, 700);
    worker.unref();
  });
  app.addHook('onClose', async () => { if (worker) clearInterval(worker); });
}
