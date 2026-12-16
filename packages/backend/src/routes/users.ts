import { FED_ERRORS, NOTIFY_REPEAT_MINUTES, checkAnimatedAvatar, isAnimatedImage } from '@gusvoice/shared';
import { parseRemoteHandle, type UserSearchResponse } from '@gusvoice/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allActivities, clearActivity, setActivity } from '../activity.js';
import { requireAuth } from '../auth.js';
import { rateHit, retryMessage } from '../authGuard.js';
import { isLocalUser, requireLocalUser } from '../guestGuard.js';
import { db } from '../db/index.js';
import { env } from '../env.js';
import { users } from '../db/schema.js';
import { searchLocalUsers } from '../db/userSearch.js';
import { normalizeUserQuery, USER_SEARCH_RATE } from '../userSearchRules.js';
import { announceUserStatus, broadcastUserProfile, hasRecentInput } from '../gateway.js';
import { announceUser } from '../federation/directoryEvents.js';
import { searchRemoteUsers } from '../federation/remoteUserSearch.js';
import { getVisibleVoiceChannelIds } from '../permissions.js';
import { serializeUser } from '../serialize.js';
import { LAST_SEEN_BATCH_MAX, lastSeenFor, lastSeenForMany, myLastSeenExceptions, setLastSeenExceptions } from '../lastSeen.js';
import { LAST_SEEN_EXCEPTIONS_MAX } from '../lastSeenRules.js';
import { callAllowedFor, myCallExceptions, setCallExceptions } from '../callPrivacy.js';
import { messageAllowedFor, myMessageExceptions, setMessageExceptions } from '../contacts.js';
import { isSupportedImage, uploadAvatar } from '../storage.js';
import { avatarRentalActive } from '../shopRules.js';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

/**
 * «Кто может мне писать» (`msgpriv1`) сменилось (правило или «Всегда разрешать») — сказать домам собеседников с других инстансов
 * (`federation/dmEphemeral.announceMessagePrivacy`). Задаёт `index.ts` при включённых ЛС между инстансами; нет — молчим.
 */
let messagePrivacyChanged: ((userId: string) => void) | null = null;
export function configureMessagePrivacyChanged(fn: ((userId: string) => void) | null): void {
  messagePrivacyChanged = fn;
}

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  // Voice channels the caller may VIEW — the presence service calls this (with the user's
  // own token) to filter who-is-where so private channels don't leak.
  app.get('/me/voice-visibility', async (req) => {
    return { channelIds: await getVisibleVoiceChannelIds(req.user!.sub) };
  });

  // Update own profile: display name and/or the "show my game activity" master switch (#40).
  // Имя гостя — из токена его дома (§5.8; F-17): менять его на хосте нельзя, иначе имя расходится с
  // тем, за что поручился дом. ⚠️ Но только ИМЯ (ревью #195 п. 4): «показывать игру» и отметка окна
  // экономики — его собственные, и закрывать весь маршрут значило бы отнять у гостя приватность.
  app.patch('/users/me', async (req, reply) => {
    const body = z
      .object({
        displayName: z.string().min(1).max(64).optional(),
        showGameActivity: z.boolean().optional(),
        // Только `true`: «развидеть» приветствие экономики нельзя, оно и так открывается из кошелька.
        economyWelcomeSeen: z.literal(true).optional(),
        // «Время захода» и «Скрывать время прочтения» (С1, `lastseen1`): кто видит точное «был(а) в сети».
        lastSeenPrivacy: z.enum(['everyone', 'peers', 'nobody']).optional(),
        hideReadTime: z.boolean().optional(),
        // «Кто может звонить» (`presence4`): та же тройка, что у «Времени захода».
        callPrivacy: z.enum(['everyone', 'peers', 'nobody']).optional(),
        // «Кто может мне писать» (`msgpriv1`): все или мои контакты (Telegram «Мои контакты и Premium»).
        messagePrivacy: z.enum(['everyone', 'contacts']).optional(),
        // Настройки уведомлений (G38, `push2`): «Показывать имя / текст» и «Уведомления из групп».
        notifyView: z.enum(['all', 'name', 'nothing']).optional(),
        notifyGroups: z.boolean().optional(),
        // «Личные сообщения»; notifyRepeat — игнорируемое legacy-поле (валидация старых клиентов сохранена).
        notifyDm: z.boolean().optional(),
        notifyRepeat: z
          .number()
          .int()
          .refine((v) => NOTIFY_REPEAT_MINUTES.includes(v))
          .optional(),
      })
      .parse(req.body);
    if (body.displayName !== undefined && !(await isLocalUser(req.user!.sub))) {
      return reply.code(403).send({ error: FED_ERRORS.guestForbidden });
    }
    const patch: Partial<{
      displayName: string;
      showGameActivity: boolean;
      economyWelcomeSeenAt: Date;
      lastSeenPrivacy: string;
      hideReadTime: boolean;
      callPrivacy: string;
      messagePrivacy: string;
      notifyView: string;
      notifyGroups: boolean;
      notifyDm: boolean;
      notifyRepeat: number;
    }> = {};
    if (body.displayName !== undefined) patch.displayName = body.displayName;
    if (body.showGameActivity !== undefined) patch.showGameActivity = body.showGameActivity;
    if (body.economyWelcomeSeen) patch.economyWelcomeSeenAt = new Date();
    if (body.lastSeenPrivacy !== undefined) patch.lastSeenPrivacy = body.lastSeenPrivacy;
    if (body.hideReadTime !== undefined) patch.hideReadTime = body.hideReadTime;
    if (body.callPrivacy !== undefined) patch.callPrivacy = body.callPrivacy;
    if (body.messagePrivacy !== undefined) patch.messagePrivacy = body.messagePrivacy;
    if (body.notifyView !== undefined) patch.notifyView = body.notifyView;
    if (body.notifyGroups !== undefined) patch.notifyGroups = body.notifyGroups;
    if (body.notifyDm !== undefined) patch.notifyDm = body.notifyDm;
    // notifyRepeat is accepted for old clients but cannot re-enable the retired reminder feature.
    const [row] = Object.keys(patch).length
      ? await db.update(users).set(patch).where(eq(users.id, req.user!.sub)).returning()
      : await db.select().from(users).where(eq(users.id, req.user!.sub));
    const serialized = serializeUser(row);
    // Turning game activity OFF clears any game we're currently showing (both sources) for everyone.
    if (body.showGameActivity === false) clearActivity(req.user!.sub);
    // Tell every client about the new name so member lists / chat authors update live (no re-login).
    broadcastUserProfile(serialized.id, serialized.displayName, serialized.avatarUrl, serialized.animatedAvatarUrl);
    // Тем же ходом — соседям по федерации: имя и аватар человека видны и у них (F2, §5.2).
    await announceUser(serialized.id);
    if (body.messagePrivacy !== undefined) messagePrivacyChanged?.(serialized.id);
    return serialized;
  });

  // Set presence state and/or custom status (P2). `customStatus: null` clears it; an object sets
  // emoji/text with an optional auto-clear (clearAfterMinutes). Broadcasts so every client updates
  // the colored dot + custom-status line.
  app.patch('/users/me/status', async (req) => {
    const body = z
      .object({
        status: z.enum(['online', 'dnd', 'away', 'invisible']).optional(),
        /**
         * Смену делает автоматика (авто-«отошёл»), а не человек. Умолчание `false` — то есть любой
         * запрос БЕЗ этого поля считается ручным и снимает признак.
         *
         * 🔴 Так и задумано: ручной статус — это заявление, и после него автоматика теряет право
         * его перетирать. Признак хранится здесь, а не у клиента, потому что статус общий для всех
         * его клиентов: иначе снять авто-«отошёл» может только тот клиент, который его поставил
         * (#118).
         */
        auto: z.boolean().optional(),
        customStatus: z
          .object({
            emoji: z.string().max(16).nullable().optional(),
            text: z.string().max(128).nullable().optional(),
            clearAfterMinutes: z.number().int().positive().max(7 * 24 * 60).nullable().optional(),
          })
          .nullable()
          .optional(),
      })
      .parse(req.body);

    const patch: Partial<{
      presenceStatus: string;
      presenceAuto: boolean;
      customStatusEmoji: string | null;
      customStatusText: string | null;
      customStatusExpiresAt: Date | null;
    }> = {};
    if (body.status !== undefined) {
      patch.presenceStatus = body.status;
      // Одним UPDATE со статусом: разъехаться им негде. Прежняя схема ставила клиентский признак ДО
      // сетевого вызова и глотала его ошибку — упавший запрос оставлял «мы увели» при статусе
      // `online`, и авто-«отошёл» в том клиенте умирал насовсем (#118).
      patch.presenceAuto = body.status === 'away' && body.auto === true;
    }
    if (body.customStatus !== undefined) {
      if (body.customStatus === null) {
        patch.customStatusEmoji = null;
        patch.customStatusText = null;
        patch.customStatusExpiresAt = null;
      } else {
        const emoji = body.customStatus.emoji?.trim() || null;
        const text = body.customStatus.text?.trim() || null;
        patch.customStatusEmoji = emoji;
        patch.customStatusText = text;
        patch.customStatusExpiresAt =
          body.customStatus.clearAfterMinutes != null && (emoji || text)
            ? new Date(Date.now() + body.customStatus.clearAfterMinutes * 60_000)
            : null;
      }
    }

    const self = eq(users.id, req.user!.sub);
    // Таймер одного устройства может запоздать относительно ручного выбора на другом.
    // Проверяем исходное состояние в самом UPDATE, чтобы не перетереть новый статус.
    let previous;
    if (body.auto && body.status === 'away') previous = eq(users.presenceStatus, 'online');
    if (body.auto && body.status === 'online') {
      previous = and(eq(users.presenceStatus, 'away'), eq(users.presenceAuto, true));
    }
    const activeElsewhere = body.auto && body.status === 'away' && hasRecentInput(req.user!.sub);
    const [row] = !activeElsewhere && Object.keys(patch).length > 0
      ? await db.update(users).set(patch).where(and(self, previous)).returning()
      : [];
    if (!row) {
      // Отставшему клиенту достаточно вернуть текущий профиль. Соседям изменений нет.
      const [current] = await db.select().from(users).where(self).limit(1);
      return serializeUser(current);
    }
    const serialized = serializeUser(row);
    announceUserStatus(serialized);
    return serialized;
  });

  // Report what game the caller is currently playing (issue #40, Phase 1A — desktop local process
  // detection; also the sink for Steam later). `game: null` clears it. Ephemeral + broadcast; the
  // in-memory store TTLs it so a crashed/closed client's activity self-clears. Clients re-send
  // periodically (heartbeat) which just refreshes the TTL (no re-broadcast unless the game changed).
  app.patch('/users/me/activity', async (req) => {
    const body = z
      .object({
        game: z
          .object({
            name: z.string().min(1).max(64),
            appId: z.number().int().positive().optional(),
          })
          .nullable(),
      })
      .parse(req.body);
    setActivity(req.user!.sub, body.game);
    return { ok: true };
  });

  // Snapshot of everyone's current game activity (userId -> game), so a freshly-loaded client can
  // seed its presence without waiting for each player's next report.
  /**
   * «В сети» / «был(а) …» человека глазами спрашивающего (С1, #211, `lastseen1`): точное время — только если оба показывают
   * его друг другу (`lastSeenRules.lastSeenView`), иначе примерное. Нет такого или удалён — 404.
   */
  app.get('/users/:id/last-seen', async (req, reply) => {
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(req.params);
    if (await limitedLastSeen(req.user!.sub)) return reply.code(429).send({ error: 'too many requests' });
    const view = await lastSeenFor(req.user!.sub, id);
    if (!view) return reply.code(404).send({ error: 'not found' });
    // «Кто может звонить» (`presence4`): трубку в шапке ЛС и «Позвонить» в профиле клиент прячет по этому полю. Себе — без поля.
    if (id === req.user!.sub) return view;
    // «Кто может мне писать» (`msgpriv1`): `false` — клиент вместо поля ввода показывает плашку отказа.
    return { ...view, canCall: await callAllowedFor(req.user!.sub, id), canMessage: await messageAllowedFor(req.user!.sub, id) };
  });

  /**
   * Пачка для списка бесед (`lastseen2`): точка «в сети» у строки показывается, только если время захода человека мне видно
   * (`exact`). Тело `{ ids }` до 200; те же глаза спрашивающего, что у `GET /users/:id/last-seen`.
   */
  app.post('/users/last-seen', async (req, reply) => {
    const { ids } = z.object({ ids: z.array(z.string().min(1).max(64)).max(LAST_SEEN_BATCH_MAX) }).parse(req.body);
    if (await limitedLastSeen(req.user!.sub)) return reply.code(429).send({ error: 'too many requests' });
    return { items: await lastSeenForMany(req.user!.sub, ids) };
  });

  /**
   * Исключения «Времени захода» (G07, `lastseen3`): «Всегда показывать» / «Никогда не показывать». `GET` — мои два списка с
   * именами; `PUT` — записать оба целиком (Telegram сохраняет их одним действием), ответ — итог после чистки (повторы, себя,
   * удалённых нет; в обоих списках сразу — остаётся «Никогда»). Гостю — 403: у него здесь нет «Времени захода».
   */
  app.get('/users/me/last-seen-exceptions', { preHandler: requireLocalUser }, async (req, reply) => {
    if (await limitedLastSeenExceptions(req.user!.sub)) return reply.code(429).send({ error: 'too many requests' });
    return myLastSeenExceptions(req.user!.sub);
  });
  app.put('/users/me/last-seen-exceptions', { preHandler: requireLocalUser }, async (req, reply) => {
    const ids = z.array(z.string().min(1).max(64)).max(LAST_SEEN_EXCEPTIONS_MAX);
    const body = z.object({ always: ids, never: ids }).parse(req.body);
    if (await limitedLastSeenExceptions(req.user!.sub)) return reply.code(429).send({ error: 'too many requests' });
    return setLastSeenExceptions(req.user!.sub, body.always, body.never);
  });

  /**
   * Исключения «Кто может звонить» (`presence4`): «Всегда разрешать» / «Никогда не разрешать» — те же форма, предел и чистка,
   * что у исключений «Времени захода»; общий с ними лимит частоты.
   */
  app.get('/users/me/call-exceptions', { preHandler: requireLocalUser }, async (req, reply) => {
    if (await limitedLastSeenExceptions(req.user!.sub)) return reply.code(429).send({ error: 'too many requests' });
    return myCallExceptions(req.user!.sub);
  });
  app.put('/users/me/call-exceptions', { preHandler: requireLocalUser }, async (req, reply) => {
    const ids = z.array(z.string().min(1).max(64)).max(LAST_SEEN_EXCEPTIONS_MAX);
    const body = z.object({ always: ids, never: ids }).parse(req.body);
    if (await limitedLastSeenExceptions(req.user!.sub)) return reply.code(429).send({ error: 'too many requests' });
    return setCallExceptions(req.user!.sub, body.always, body.never);
  });
  // «Кто может мне писать» (`msgpriv1`): только «Всегда разрешать» (`never` принимается и игнорируется — форма как у звонков).
  app.get('/users/me/message-exceptions', { preHandler: requireLocalUser }, async (req, reply) => {
    if (await limitedLastSeenExceptions(req.user!.sub)) return reply.code(429).send({ error: 'too many requests' });
    return myMessageExceptions(req.user!.sub);
  });
  app.put('/users/me/message-exceptions', { preHandler: requireLocalUser }, async (req, reply) => {
    const ids = z.array(z.string().min(1).max(64)).max(LAST_SEEN_EXCEPTIONS_MAX);
    const body = z.object({ always: ids, never: ids.optional() }).parse(req.body);
    if (await limitedLastSeenExceptions(req.user!.sub)) return reply.code(429).send({ error: 'too many requests' });
    const saved = await setMessageExceptions(req.user!.sub, body.always);
    messagePrivacyChanged?.(req.user!.sub);
    return saved;
  });

  app.get('/users/activities', async () => {
    return { activities: allActivities() };
  });

  /**
   * Найти человека своего инстанса по @имени, чтобы написать ему (05.10, признак `users1`): только по логину — точное
   * совпадение первым, затем по началу; от 3 знаков; до 8 строк, без почты и онлайна. Удалённых, гостей, неподтверждённых,
   * неодобренных и себя нет. Правила — `userSearchRules.ts`, запрос — `db/userSearch.ts`. Гостю — 403: искать людей
   * чужого инстанса ему незачем, личка с гостями закрыта (§5.8). Мусор вместо логина — 400 без похода в базу; предел —
   * 30 поисков в минуту (429, как у остальных пределов).
   */
  app.get('/users/search', { preHandler: requireLocalUser }, async (req, reply) => {
    const me = req.user!.sub;
    const { q: raw } = z.object({ q: z.string().max(100).optional() }).parse(req.query);
    // Э1 ЛС между инстансами (`fedm1`): `@имя@домен` — человек связанного инстанса из кеша каталога, свои не ищутся.
    // 🔴 25.10: по ТЕКУЩЕМУ флагу (`.env` или тумблер в админке, #224), а не по `.env` при старте — иначе на инстансе, где ЛС
    // включены тумблером, людей соседей не находил поиск «Новое сообщение».
    const fedDm = env.federation.dmEnabled;
    const handle = fedDm ? parseRemoteHandle(raw ?? '') : null;
    if (handle) {
      const wait = await rateHit(`usearch:${me}`, USER_SEARCH_RATE.max, USER_SEARCH_RATE.windowS);
      if (wait) return reply.code(429).header('Retry-After', String(wait)).send({ error: retryMessage(wait) });
      const res: UserSearchResponse = { users: [], remote: await searchRemoteUsers(handle) };
      return res;
    }
    const q = normalizeUserQuery(raw);
    if (!q) return reply.code(400).send({ error: 'Введите логин: от 3 до 32 знаков, латиница, цифры и . _ -' });
    const wait = await rateHit(`usearch:${me}`, USER_SEARCH_RATE.max, USER_SEARCH_RATE.windowS);
    if (wait) return reply.code(429).header('Retry-After', String(wait)).send({ error: retryMessage(wait) });
    const res: UserSearchResponse = {
      users: await searchLocalUsers(me, q),
      ...(fedDm ? { remote: await searchRemoteUsers({ prefix: q }) } : {}),
    };
    return res;
  });

  // Upload an avatar image (multipart) -> MinIO -> set avatarUrl.
  app.post('/users/me/avatar', { preHandler: requireLocalUser }, async (req, reply) => {
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'no file' });
    if (!isSupportedImage(file.mimetype)) return reply.code(400).send({ error: 'unsupported image type (png/jpeg/webp/gif)' });

    const buffer = await file.toBuffer();
    if (file.file.truncated) return reply.code(413).send({ error: 'request file too large' }); // обрезан по пределу multipart — см. att.ts
    if (buffer.length > MAX_AVATAR_BYTES) return reply.code(413).send({ error: 'image too large (max 5 MB)' });
    /**
     * 🔴 Анимация здесь НЕ принимается — и это закрытая дыра, а не новое ограничение ради покупки.
     *
     * До сих пор маршрут брал анимированные GIF как есть, без единой проверки: ни числа кадров
     * (бомба распаковки — тысячи кадров в сотне килобайт, и каждый зритель раскрывает их у себя в
     * памяти), ни того, что такой аватар крутится во ВСЕХ списках у всех участников постоянно.
     * Проверять по содержимому обязательно: тип файла про анимацию не говорит ничего.
     *
     * ⚠️ Уже загруженные раньше аватары остаются как есть. Переписывать людям аватарки задним
     * числом мы не будем — это их вещи, а не наши.
     */
    if (isAnimatedImage(new Uint8Array(buffer), file.mimetype)) {
      return reply.code(400).send({
        error: 'анимированный аватар — отдельная награда за монеты; обычным можно поставить статичную картинку',
      });
    }

    let url: string;
    try {
      url = await uploadAvatar(req.user!.sub, buffer, file.mimetype, Date.now());
    } catch (err) {
      const e = err as { statusCode?: number; message?: string };
      return reply.code(e.statusCode ?? 500).send({ error: e.message ?? 'upload failed' });
    }

    const [row] = await db.update(users).set({ avatarUrl: url }).where(eq(users.id, req.user!.sub)).returning();
    const serialized = serializeUser(row);
    // Same live broadcast as the name change — everyone's avatar of this user refreshes at once.
    broadcastUserProfile(serialized.id, serialized.displayName, serialized.avatarUrl, serialized.animatedAvatarUrl);
    // Тем же ходом — соседям по федерации: имя и аватар человека видны и у них (F2, §5.2).
    await announceUser(serialized.id);
    return serialized;
  });

  /**
   * Анимированный аватар (#117, этап 4) — ОТДЕЛЬНЫМ маршрутом, а не флагом у обычного.
   *
   * 🔴 Отдельный маршрут потому, что и правила приёма другие, и результат другой: обычный аватар
   * проверяется на тип и размер, анимированный — ещё и на «а анимирован ли», на пропорции и на
   * ЧИСЛО КАДРОВ (бомба распаковки: тысячи кадров в сотне килобайт, и каждый зритель раскрывает их
   * у себя в памяти). Смешай мы их в одном маршруте, часть проверок пришлось бы включать условно —
   * а условно включаемая защита рано или поздно оказывается выключенной.
   *
   * ⚠️ Статичный `avatarUrl` НЕ трогается: он остаётся кадром для списков и оверлея. Человек без
   * обычного аватара, поставивший анимацию, увидит её только там, где она показывается, — и это
   * правильнее, чем молча вырезать ему кадр из гифки.
   */
  app.post('/users/me/avatar/animated', { preHandler: requireLocalUser }, async (req, reply) => {
    const [me] = await db
      .select({ until: users.animatedAvatarUntil })
      .from(users)
      .where(eq(users.id, req.user!.sub))
      .limit(1);
    // ⚠️ Проверяем СРОК, а не факт покупки: аренда истекла — заливать новую анимацию нельзя, но
    // ранее залитый файл мы не трогаем (см. сериализатор), и продление вернёт его без перезаливки.
    if (!avatarRentalActive(me?.until ?? null, new Date())) {
      return reply.code(403).send({ error: 'аренда анимированного аватара не действует' });
    }

    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'no file' });
    const buffer = await file.toBuffer();
    if (file.file.truncated) return reply.code(413).send({ error: 'request file too large' }); // обрезан по пределу multipart — см. att.ts
    const check = checkAnimatedAvatar(file.mimetype, new Uint8Array(buffer));
    if (!check.ok) return reply.code(400).send({ error: check.error });

    let url: string;
    try {
      url = await uploadAvatar(`${req.user!.sub}-anim`, buffer, file.mimetype, Date.now());
    } catch (err) {
      const e = err as { statusCode?: number; message?: string };
      return reply.code(e.statusCode ?? 500).send({ error: e.message ?? 'upload failed' });
    }

    const [row] = await db
      .update(users)
      .set({ animatedAvatarUrl: url })
      .where(eq(users.id, req.user!.sub))
      .returning();
    const serialized = serializeUser(row);
    // 🔴 Рассылка тут ОБЯЗАТЕЛЬНА, и её не было (#129): человек покупал анимацию, видел её у себя в
    // профиле, а остальные — прежнюю картинку до полного перезахода на сервер. Обычный аватар
    // рассылался с самого начала; про этот маршрут забыли, когда заводили аренду.
    broadcastUserProfile(serialized.id, serialized.displayName, serialized.avatarUrl, serialized.animatedAvatarUrl);
    // Тем же ходом — соседям по федерации: имя и аватар человека видны и у них (F2, §5.2).
    await announceUser(serialized.id);
    return serialized;
  });

  /**
   * Снять анимацию, оставив обычный аватар. Право покупки при этом НЕ отбирается.
   * 🔴 Гостю — нельзя, как и ставить (нашёл Codex 22.09): это правка своего аккаунта, она делается дома.
   */
  app.delete('/users/me/avatar/animated', { preHandler: requireLocalUser }, async (req, reply) => {
    const [row] = await db
      .update(users)
      .set({ animatedAvatarUrl: null })
      .where(eq(users.id, req.user!.sub))
      .returning();
    const serialized = serializeUser(row);
    // Снятие — такое же изменение профиля, как и установка: без рассылки у остальных крутилась бы
    // анимация, которой у человека уже нет.
    broadcastUserProfile(serialized.id, serialized.displayName, serialized.avatarUrl, serialized.animatedAvatarUrl);
    // Тем же ходом — соседям по федерации: имя и аватар человека видны и у них (F2, §5.2).
    await announceUser(serialized.id);
    return reply.send(serialized);
  });
}

/** Опрос «был(а) в сети»: шапка и профиль спрашивают по таймеру и на `online.update` — 120 запросов в минуту с запасом. */
async function limitedLastSeen(userId: string): Promise<boolean> {
  return (await rateHit(`last-seen:${userId}`, 120, 60)) > 0;
}

/** Исключения «Времени захода» меняют редко: 30 запросов в минуту с запасом. */
async function limitedLastSeenExceptions(userId: string): Promise<boolean> {
  return (await rateHit(`last-seen-exc:${userId}`, 30, 60)) > 0;
}
