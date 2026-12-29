import { reloadToken } from './api';
import { clearBgUnread, syncBgGateways } from './bgGateways';
import { reloadChannelPrefs } from './channelPrefs';
import { activeInstanceId, instances, setActiveInstance } from './config';
import { routeChange, selectedAccount } from './connectionRules';
import { forgetConnections, unifiedClientEnabled } from './unifiedClient';
import { forgetHostViews, rememberHostView, restoreHostView } from './hostView';
import { flushConvCacheNow } from './convCacheWriter';
import { clearEconomyInFlight } from './economyClient';
import { resetFederationProbe } from './federationClient';
import { stopGameActivity } from './gameActivity';
import { reloadUserAudio } from './localUserAudio';
import { stopPushRegistration } from './nativeUnifiedPush';
import { disconnectSockets } from './sockets';
import { useStore } from './store';
import { clearTyping } from './typing';

/**
 * Мягкий переход в другой инстанс — БЕЗ перезапуска приложения (#139, §5.7).
 *
 * 🔴 Раньше «сделать активным» означало перезапуск: `config` считался один раз на загрузке модуля,
 * `api` держал токен в переменной, сокеты и кеши модулей поднимались под тот инстанс, что был
 * активным в момент старта. Перезапуск честно решал всё это разом — ценой того, что переход между
 * своим сервером и сервером соседа выглядел как падение приложения. После того как серверы всех
 * инстансов встали в рейл (`railRules.ts`), такой переход стал обычным кликом, и перезапускать на
 * каждый клик нельзя.
 *
 * **Порядок шагов важен и другим быть не может:**
 *
 * 1. **Разбираем прежний инстанс, ПОКА он ещё активен.** Счётчик игры и регистрация пушей пишут
 *    в хранилище с ключом активной записи и ходят с её токеном; сделай это после подмены — и
 *    отписка от пушей ушла бы не туда.
 * 2. **Подменяем активную запись** — с этого мгновения `config` отвечает новым адресом.
 * 3. **Перечитываем токен и объявляем новое поколение** (`reloadToken`): ответы запросов, ушедших к
 *    прежнему инстансу, с этого момента выбрасываются, а не пишутся в стор.
 * 4. **Сбрасываем кеши, привязанные к инстансу** — они уже перечитаются под новую запись.
 * 5. **Чистим стор и растим `instanceEpoch`** — на него подписан `App`, он и проходит заново весь
 *    вход: «узнать себя → серверы → сокеты».
 *
 * 🔴 Голос при переходе НЕ обрывается (01.10, решение владельца — как в Discord). Гость сидел у соседа в голосе,
 * кликнул посмотреть сервер своего дома — и вылетал из голоса, а приложение моргало. Теперь голос знает свой
 * инстанс (`voice.instanceId`) и ходит туда своим ключом (`voiceApiOf`), а главный экран при переходе не
 * снимается (`App`: экран загрузки только когда у цели нет входа) — вместе с ним жила бы и комната. Голос
 * по-прежнему строго один: вход в канал на другом инстансе молча заканчивает прежний (`joinVoice`).
 * ⚠️ Регистрацию пушей снимаем: устройство может быть зарегистрировано только у одного инстанса, и
 * оставить её у покинутого значит получать оттуда уведомления, по которым некуда перейти. Обратная
 * сторона честная: вернувшись домой, человек регистрируется заново.
 */
export async function switchInstance(localId: string, intent: 'select' | 'navigate' = 'select'): Promise<void> {
  if (!localId || localId === activeInstanceId()) return;
  const registry = instances();
  const next = registry.find((record) => record.id === localId);
  if (!next) return;
  if (unifiedClientEnabled()) {
    const account = useStore.getState().account ?? selectedAccount(registry, activeInstanceId());
    const action = routeChange(registry, account, next);
    if (action === 'deny') {
      // При явном выборе другого профиля можно вернуться прямо в его последнюю
      // панель. При переходе из списка серверов такое переключение запрещено.
      const owner = selectedAccount(registry, localId);
      if (intent !== 'select' || !owner || !next.token ||
          !registry.some((r) => r.id === owner.localId && !r.guestOf && !!r.token)) return;
    }
    if (intent === 'navigate' && action !== 'navigate') return;
    if (action === 'navigate') {
      // Маршрут панели меняется отдельно от жизненного цикла профиля, голоса и push.
      flushConvCacheNow();
      rememberHostView();
      disconnectSockets(true);
      setActiveInstance(localId);
      adoptActive(true);
      return;
    }
  }
  teardownCurrent();
  setActiveInstance(localId);
  adoptActive();
}

/**
 * Открыть админку СВОЕГО инстанса (`configRules.adminTarget`, 23.09). Стоим гостем у соседа — админка дома
 * открывается ПОВЕРХ текущего экрана, без перехода: её запросы идут в API дома токеном дома (`adminApi.ts`, 01.10).
 * Раньше клик сперва переводил домой — и гостя, сидевшего у соседа в голосе, выкидывало из голоса, а приложение
 * моргало экраном загрузки.
 */
export async function openOwnAdmin(homeId: string | null): Promise<void> {
  useStore.getState().setAdminOpen(true, homeId);
}

/**
 * Активная запись сменилась ПОМИМО нас — принять её тем же порядком.
 *
 * Так бывает в двух местах: добавили инстанс (он сразу активен и без токена — впереди экран входа) и
 * удалили ту запись, в которой стояли (активной становится соседняя). Отдельный вход нужен ровно
 * потому, что подмену там делает не этот модуль, а `switchInstance` в таком случае увидел бы «этот
 * инстанс уже активен» и не сделал бы ничего.
 */
export async function adoptActiveInstance(): Promise<void> {
  teardownCurrent();
  adoptActive();
}

/** Шаг 1: отпустить всё, что держит прежний инстанс. Зовётся, пока он ещё активен. */
function teardownCurrent(): void {
  // Беседы прежнего инстанса сбросит `switchedInstance`: незаписанное последней секунды (черновик, неотправленное) —
  // на диск сейчас, его ключом, иначе при возврате его нет.
  flushConvCacheNow();
  forgetHostViews();
  stopGameActivity();
  stopPushRegistration();
  disconnectSockets();
  if (unifiedClientEnabled()) forgetConnections();
  // Фоновые шлюзы не гасим (01.10): `syncBgGateways` в `adoptActive` сам закроет шлюз записи, ставшей активной, и
  // откроет шлюз покинутой. Раньше их гасили все разом, и значки остальных групп моргали на каждом переходе.
}

/** Шаги 3–5: принять активную запись как свою. */
function adoptActive(withinAccount = false): void {
  // Токен и новое поколение запросов: ответы прежнего инстанса с этого мгновения выбрасываются.
  reloadToken();
  // Кеши, чьи ключи принадлежат инстансу (каналы, люди, серверы).
  reloadChannelPrefs();
  reloadUserAudio();
  clearTyping();
  clearEconomyInFlight();
  resetFederationProbe();
  // 🔴 Гасим счётчики записи, КУДА пришли, до того как поднимется её основной шлюз: иначе значок
  // «5 непрочитанных» висел бы на сервере, который человек уже открыл, до следующего сообщения.
  const active = activeInstanceId();
  const view = withinAccount && active ? restoreHostView(active) : null;
  if (active) clearBgUnread(active);
  syncBgGateways(active, useStore.getState().voice?.instanceId);
  // Стор и новый заход в загрузку — эффект `App` на `instanceEpoch`.
  if (withinAccount) useStore.getState().switchedInstance('navigate');
  else useStore.getState().switchedInstance();
  if (view) useStore.setState(view);
}
