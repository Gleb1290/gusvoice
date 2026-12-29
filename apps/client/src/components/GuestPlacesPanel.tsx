import type { GuestPlacesView } from '@gusvoice/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { accountHome, activeInstanceId, instances, onRegistryChange, serverHost } from '../config';
import { belongsToAccount, connectionKey } from '../connectionRules';
import { createPortal } from 'react-dom';
import { dismissGuestGroup, endGuestSession, fetchGuestPlaces, GuestJoinError, hostSilent, leaveAllOn, prepareGuestAccess } from '../guestJoin';
import type { PreparedGuestAccess } from '../guestPreparationRules';
import { WebBackupStatus } from './WebBackupStatus';
import { refusalOrMessage, refusalText } from '../inviteCheckRules';
import { toast, toastError } from '../toast';
import { confirmAction } from '../confirm';
import { Icon } from './Icon';
import { JoinServerModal } from './ServerActionModals';
import { guestEntryFor } from '../guestJoin';
import { useDeviceStatus } from '../guestDevice';
import { unifiedClientEnabled, useConnectionStates } from '../unifiedClient';

type Place = GuestPlacesView['places'][number];

function ownerScope() {
  const owner = accountHome(instances(), activeInstanceId());
  return owner ? connectionKey(owner) : owner;
}

function participating(place: Place) {
  return place.servers.filter((s) => s.state !== 'removed');
}

function DeviceStatus({ place }: { place: Place }) {
  const entry = guestEntryFor(place.instanceId, place.domain);
  const state = useDeviceStatus(entry?.id);
  const connections = useConnectionStates();
  const connection = entry && connections.get(entry.id);
  const reason = !entry ? 'На этом устройстве вход ещё не подтверждён.'
    : !entry.token ? 'Сеанс на этом устройстве завершён.'
    : connection === 'denied' || state === 'denied' ? 'Доступ устройства не подтверждён. Нужен новый вход через домашнюю площадку.'
    : state === 'expired' || connection === 'expired' ? 'Срок входа истёк. Для подтверждения нужна домашняя площадка.'
    : typeof state === 'number' ? 'Вход без связи с домашней площадкой доступен до ' + new Date(state).toLocaleDateString('ru-RU') + '.'
    : state === 'not-remembered' ? 'Чтобы восстановить вход после окончания сеанса, войдите дома с опцией «Запомнить меня».'
    : state === 'legacy' ? 'Без связи с домом вход доступен до конца текущего сеанса.'
    : state === 'unavailable' ? 'Не удалось сохранить вход на устройстве. Текущий сеанс действует.'
    : connection === 'ready' ? 'Устройство подключено.'
    : 'Проверяем вход…';
  return <div className="muted" role="status">{connection === 'offline'
    ? 'Нет связи с площадкой. Повторим подключение автоматически.' : reason}</div>;
}

/**
 * «Где я гость» (#139, F4, план §5.7) — вкладка настроек профиля.
 *
 * 🔴 Список берётся у СВОЕГО инстанса (индекс членств), а не опросом хостов. Поэтому он полон и
 * тогда, когда половина хостов лежит, и на устройстве, которое этот аккаунт видит впервые. Экран
 * отвечает на вопрос «куда я вообще вхож и как оттуда уйти» — а его задают как раз в тот момент,
 * когда что-то пошло не так.
 *
 * 🔴 Две кнопки — РАЗНЫЕ вещи, и подписи это говорят прямо:
 *  - **выйти со всех серверов** — решение про участие: членства снимаются, сообщения остаются;
 *  - **завершить сессию** — решение про безопасность: гасятся токены на всех устройствах, а
 *    членства не трогаются, и по ссылке можно зайти снова.
 * Свести их в одну «выйти» значило бы, что человек, потерявший телефон, заодно теряет и все свои
 * серверы у соседей.
 */
export function GuestPlacesPanel() {
  // Ответ на предыдущую проверку и старое подтверждение никогда не применяем к другой учётке.
  const owner = useSyncExternalStore(onRegistryChange, ownerScope);
  if (owner === null) return <p className="muted">Подтвердите вход в свой аккаунт.</p>;
  return <ServerAccess key={owner} owner={owner} />;
}

function ServerAccess({ owner }: { owner: string | undefined }) {
  const unified = unifiedClientEnabled();
  const connections = useConnectionStates();
  const current = () => ownerScope() === owner;
  const [view, setView] = useState<GuestPlacesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [backupInviteOpen, setBackupInviteOpen] = useState(false);
  const [viewRevision, setViewRevision] = useState(0);
  const [prepared, setPrepared] = useState<PreparedGuestAccess | null>(null);
  const [preparationError, setPreparationError] = useState<{ instanceId: string; message: string } | null>(null);
  // Что мы уже сделали в этом окне. 🔴 Нужно потому, что индекс на доме обновляется СОБЫТИЕМ от
  // хоста, а оно приходит через очередь: перечитай мы список сразу, человек увидел бы те же серверы
  // и решил, что кнопка не сработала.
  const [leftIds, setLeftIds] = useState<string[]>([]);
  const [endedIds, setEndedIds] = useState<string[]>([]);
  /** Убрано с этого устройства без ответа хоста (15.10). */
  const [droppedIds, setDroppedIds] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    // Спрашиваем ДОМ, а не активный инстанс: стоя гостем у соседа, человек иначе читал бы
    // «вы пока нигде не гость» — сосед про его членства не знает (§5.7).
    fetchGuestPlaces()
      .then((v) => {
        if (!alive) return;
        setView(v);
        setError(null);
      })
      .catch(() => alive && setError('Не удалось получить список серверов с домашней площадки.'));
    return () => {
      alive = false;
    };
  }, [viewRevision]);

  /**
   * Хост НЕ ОТВЕТИЛ на «выйти»/«завершить» (15.10): мёртвый сосед держал выход — кнопка падала ошибкой, и всё. Теперь
   * предлагаем убрать его с устройства без хоста — тот же путь, что «Убрать из списка» в рейле (`dismissGuestGroup`).
   * Отказ словами (хост ответил) — обычная ошибка, как раньше.
   */
  async function offerDrop(place: Place, e: unknown): Promise<void> {
    if (!hostSilent(e)) {
      toastError(e);
      return;
    }
    await forgetHere(place, true);
  }

  async function forgetHere(place: Place, silent = false) {
    if (!current()) return;
    const ok = await confirmAction({
      title: `Забыть «${label(place)}» на этом устройстве?`,
      body: (silent ? 'Площадка не ответила. Изменения на ней не подтверждены. ' : '') +
        'Удалим сохранённый вход и скроем серверы этой площадки только здесь. Сеансы на других устройствах и участие в серверах сохранятся.',
      items: participating(place).map((s) => s.name || 'Сервер'),
      tone: 'danger',
      confirmLabel: 'Забыть на этом устройстве',
    });
    if (!ok || !current()) return;
    setBusy(place.instanceId);
    try {
      await dismissGuestGroup({ instanceId: null, place });
      setDroppedIds((l) => [...l, place.instanceId]);
      forgetPreparation(place.instanceId);
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(null);
    }
  }

  async function leaveAll(place: Place) {
    const servers = participating(place);
    if (!servers.length) return;
    const ok = await confirmAction({
      title: `Покинуть все серверы на «${label(place)}»?`,
      body: 'Вы потеряете доступ ко всем каналам этих серверов. Сообщения останутся. Чтобы вернуться, понадобится новое приглашение.',
      // Серверы списком: человек должен видеть, с чего именно уходит, а не считать их в строке.
      items: servers.map((s) => s.name || 'Сервер'),
      tone: 'danger',
      confirmLabel: 'Покинуть все серверы',
    });
    if (!ok || !current()) return;
    setBusy(place.instanceId);
    try {
      await leaveAllOn(place, servers.map((s) => s.serverId));
      setLeftIds((l) => [...l, place.instanceId]);
      forgetPreparation(place.instanceId);
      toast('info', 'Вы вышли со всех серверов этого инстанса');
    } catch (e) {
      await offerDrop(place, e);
    } finally {
      setBusy(null);
    }
  }

  async function endSession(place: Place) {
    const ok = await confirmAction({
      title: `Завершить сеанс на «${label(place)}»?`,
      body: 'Вы выйдете на всех устройствах только с этой площадки. Вы останетесь участником серверов. При следующем входе понадобится подтверждение.',
      items: participating(place).map((s) => s.name || 'Сервер'),
      tone: 'danger',
      confirmLabel: 'Завершить сеанс',
    });
    if (!ok || !current()) return;
    setBusy(place.instanceId);
    try {
      await endGuestSession(place);
      setEndedIds((l) => [...l, place.instanceId]);
      forgetPreparation(place.instanceId);
      toast('info', 'Сеанс завершён на всех устройствах');
    } catch (e) {
      await offerDrop(place, e);
    } finally {
      setBusy(null);
    }
  }

  function forgetPreparation(instanceId: string) {
    setPrepared((last) => last?.instanceId === instanceId ? null : last);
    setPreparationError((last) => last?.instanceId === instanceId ? null : last);
  }

  function recordPreparation(access: PreparedGuestAccess) {
    setEndedIds((ids) => ids.filter((id) => id !== access.instanceId));
    setDroppedIds((ids) => ids.filter((id) => id !== access.instanceId));
    setPreparationError(null);
    setPrepared(access);
  }

  async function prepare(place: Place, server: Place['servers'][number]) {
    const ok = await confirmAction({
      title: `Подтвердить вход на «${server.name || 'Сервер'}»?`,
      body: `Домашняя площадка подтвердит вашу учётную запись для ${place.domain}. Вход сохранится на этом устройстве.`,
      confirmLabel: 'Подтвердить вход',
    });
    if (!ok || !current()) return;
    setBusy(place.instanceId);
    forgetPreparation(place.instanceId);
    try {
      recordPreparation(await prepareGuestAccess(place, server.serverId));
    } catch (e) {
      setPreparationError({
        instanceId: place.instanceId,
        message: hostSilent(e)
          ? 'Не удалось связаться с инстансом. Доступ на этом устройстве пока не подтверждён.'
          : e instanceof GuestJoinError ? refusalText(e.code, label(place)) : refusalOrMessage(e, label(place)),
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="settings-pane">
      {unified ? (
        <div className="muted">
          Чтобы вступить на сервер, нажмите «+» в списке серверов и вставьте приглашение.
          Здесь можно проверить вход на этом устройстве и управлять доступом на других площадках.
        </div>
      ) : (
        <>
          <div className="gp-actions">
            <button type="button" disabled={!!busy} onClick={() => setBackupInviteOpen(true)}>
              Войти по приглашению
            </button>
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            Пока домашняя площадка доступна, можно подтвердить вход на этом устройстве.
          </div>
          {backupInviteOpen && createPortal(
            <JoinServerModal
              onClose={() => {
                setBackupInviteOpen(false);
                // Вступление могло пройти, даже если следующая проверка хоста оборвалась.
                setViewRevision((revision) => revision + 1);
              }}
              onPrepared={recordPreparation}
            />,
            document.body,
          )}
        </>
      )}
      {prepared && <PreparedAccessNotice access={prepared} />}
      {error && <div className="gp-trouble" role="status">{error}{' '}
        <button type="button" className="link" disabled={!!busy}
          onClick={() => { setError(null); setViewRevision((n) => n + 1); }}>Повторить</button>
      </div>}
      {unified && !view && error && <SavedConnections />}
      {!error && !view && <div className="muted">Загружаем…</div>}
      {!prepared && view?.places.length === 0 && <div className="muted">Других площадок пока нет.</div>}
      {view?.places.map((place) => {
        const left = leftIds.includes(place.instanceId);
        const ended = endedIds.includes(place.instanceId);
        const dropped = droppedIds.includes(place.instanceId);
        const trouble = linkTrouble(place.linkState);
        const denied = banned(place);
        const servers = participating(place);
        const entry = guestEntryFor(place.instanceId, place.domain);
        const connection = entry && connections.get(entry.id);
        const canPrepare = !left && !denied && place.linkState === 'active';
        const needsLogin = !entry?.token || ended || dropped || connection === 'denied' || connection === 'expired';
        return (
          <div key={place.instanceId} className="gp-place">
            <div className="gp-head">
              <Icon name="globe" size={16} />
              <span className="gp-name">{label(place)}</span>
              {/* Домен подписью — ТОЛЬКО когда он не повторяет название. Инстанс без имени и так
                  назван доменом, и второй раз тот же адрес рядом читается как две разные штуки. */}
              {place.domain && label(place) !== place.domain && <span className="gp-domain">{place.domain}</span>}
            </div>
            {trouble && <div className="gp-trouble">{trouble}</div>}
            {unified && canPrepare && !ended && !dropped && <DeviceStatus place={place} />}
            {/* 🔴 Запрет на весь инстанс (§5.11) человек иначе не узнаёт НИКАК: окно уходит в шлюз
                хоста, а запретить могут, пока он стоит дома — тогда серверы просто исчезают, и
                объяснения нет нигде. Эта строка и есть то место, где он его прочтёт. */}
            {denied && (
              <div className="gp-trouble">
                Администратор запретил вход на площадку. Если запрет снимут, для вступления понадобятся новые приглашения.
              </div>
            )}
            {left ? (
              <div className="gp-done">Вы вышли со всех серверов этого инстанса.</div>
            ) : (
              <ul className="gp-servers">
                {servers.map((s) => (
                  <li key={s.serverId}>
                    <span className="gp-srv-name">{s.name || 'Сервер'}</span>
                    {s.state === 'closed_by_host' && <span className="gp-srv-closed">закрыт держателем</span>}
                    {canPrepare && (!unified || needsLogin) && s.state === 'active' && (
                      <button
                        type="button"
                        className="link"
                        disabled={!!busy || backupInviteOpen}
                        aria-label={`Подтвердить вход на ${s.name || 'сервер'} на этом устройстве`}
                        onClick={() => void prepare(place, s)}
                      >
                        Подтвердить вход
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {ended && <div className="gp-done">Сеанс завершён. Чтобы вернуться, подтвердите вход.</div>}
            {preparationError?.instanceId === place.instanceId && (
              <div className="gp-trouble" role="alert">{preparationError.message}</div>
            )}
            {dropped && (
              <div className="gp-done">Вход забыт на этом устройстве. Для возвращения подтвердите вход.</div>
            )}
            {/* Обе кнопки — про то, что там ещё есть: выйти с серверов и погасить сессию. После
                запрета нет ни того, ни другого, и кнопка, которая ничего не делает, только сбивает. */}
            <div className="gp-actions">
              {unified && !dropped && (entry || canPrepare) && (
                <button type="button" className="link" disabled={!!busy}
                  onClick={() => void forgetHere(place)}>Забыть на этом устройстве</button>
              )}
              {canPrepare && !ended && (
                <button type="button" className="link" disabled={!!busy || backupInviteOpen}
                  onClick={() => void endSession(place)}>Завершить сеанс</button>
              )}
            </div>
            {canPrepare && servers.length > 0 && (
              <details>
                <summary>Управление участием</summary>
                <p className="muted">Чтобы покинуть один сервер, откройте его меню в списке серверов.</p>
                <button type="button" className="link danger" disabled={!!busy || backupInviteOpen}
                  onClick={() => void leaveAll(place)}>Покинуть все серверы на этой площадке ({servers.length})</button>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}

const accessTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

/** Локальный список для случая, когда домашняя площадка недоступна.
 * Он ничего не разрешает и не раскрывает записи самостоятельных аккаунтов. */
function SavedConnections() {
  const list = instances();
  const home = accountHome(list, activeInstanceId());
  const states = useConnectionStates();
  if (!home) return null;
  return <>
    {list.filter((i) => i.guestOf && belongsToAccount(i, home)).map((entry) => (
      <div className="gp-place" key={entry.id}>
        <bdi dir="ltr">{entry.domain || serverHost(entry.apiUrl)}</bdi>
        <div className="muted">
          {states.get(entry.id) === 'ready' ? 'Доступна на этом устройстве'
            : states.get(entry.id) === 'offline' ? 'Нет связи с площадкой' : 'Вход не подтверждён'}
        </div>
      </div>
    ))}
  </>;
}

function PreparedAccessNotice({ access }: { access: PreparedGuestAccess }) {
  const [now, setNow] = useState(Date.now);
  const { expiresAt } = access;
  useEffect(() => {
    const current = Date.now();
    setNow(current);
    if (expiresAt === null || expiresAt <= current) return;
    const timer = window.setTimeout(() => setNow(Date.now()), expiresAt - current);
    return () => window.clearTimeout(timer);
  }, [access, expiresAt]);

  return (
    <div className="gp-done">
      <span role="status">
        Вход на «{access.serverName}» подтверждён {accessTime.format(access.verifiedAt)}.{' '}
        {expiresAt === null
          ? 'Площадка не сообщила срок сеанса.'
          : expiresAt <= now
            ? `Сеанс истёк ${accessTime.format(expiresAt)}.`
            : `Сеанс действует до ${accessTime.format(expiresAt)}. Площадка может отозвать его раньше.`}
      </span>{' '}
      <WebBackupStatus />
    </div>
  );
}

/**
 * Закрыт ли человеку вход на весь этот инстанс (§5.11).
 *
 * ⚠️ Признак — надгробие в индексе членств: хост, запрещая вход, снимает все членства с причиной
 * `banned_by_instance`, и дом эти строки НЕ удаляет (`guestMembership.ts`). Живых серверов рядом с
 * ними не бывает: запрет снимает все разом.
 */
function banned(p: Place): boolean {
  return p.servers.some((s) => s.state === 'removed' && s.reason === 'banned_by_instance');
}

function label(p: Place): string {
  return p.name?.trim() || p.domain || 'другой инстанс';
}

/**
 * Что сказать, когда связка не работает.
 *
 * ⚠️ Членство переживает разрыв (§5.6.2, заморозка), поэтому сервер остаётся в списке — и без этой
 * строки человек видел бы сервер, в который не пускает, без единого слова почему.
 */
function linkTrouble(state: string): string | null {
  switch (state) {
    case 'active':
      return null;
    case 'paused':
      return 'Федерация с этим инстансом приостановлена — зайти сейчас нельзя.';
    case 'trust-lost':
      return 'Связь с этим инстансом разорвана. Ваши серверы там сохранены, но войти нельзя, пока админы не свяжут инстансы заново.';
    case 'unknown':
      return 'Связки с этим инстансом у вашего больше нет. Записи о серверах остались.';
    default:
      return 'Связка с этим инстансом сейчас не работает — зайти нельзя.';
  }
}
