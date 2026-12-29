import { FED_ERRORS, inviteLinkFor, type Invite, type InvitePreviewView, type InviteScopeView } from '@gusvoice/shared';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, apiFor } from '../api';
import { useFederationEnabled } from '../federationClient';
import { inviteDestination, previewMemberInvite, type MemberInvite } from '../knownInvite';
import { inviteScopeHint } from '../inviteScopeHint';
import { accountHome, activeInstance, activeInstanceId, channelOrigin, instances, onRegistryChange } from '../config';
import { belongsToAccount, connectionKey } from '../connectionRules';
import { hostOf } from '../configRules';
import { unifiedClientEnabled } from '../unifiedClient';
import { beginServerNavigation, useStore } from '../store';
import {
  GuestJoinError,
  ensureGuestSession,
  fetchGuestPlaces,
  guestEntryFor,
  acceptInviteAtHome,
  homeInvitePreview,
  hostSilent,
  joinAsGuest,
  openInstance,
  prepareGuestAccess,
} from '../guestJoin';
import { canPrepareGuestInvite, type PreparedGuestAccess } from '../guestPreparationRules';
import { setPendingOpen } from '../pendingOpen';
import { domainFromInput, instanceLabel, inviteActionLabel, inviteCheck, refusalOrMessage, refusalText, safeInvite, validInviteReply } from '../inviteCheckRules';
import { toast, toastError } from '../toast';
import { Icon } from './Icon';

/** Create a new server (gated to super-admin / can_create_servers). */
export function CreateServerModal({ onClose, onCreated, destination }: {
  onClose: () => void;
  onCreated: (serverId: string) => void;
  destination?: { label?: string; create: (name: string) => Promise<string | null> };
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const id = destination ? await destination.create(name.trim()) : (await api.createServer(name.trim())).server.id;
      if (id) onCreated(id);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={busy ? undefined : onClose}>
      <form className="modal create-channel" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="admin-head">
          <h2>Новый сервер</h2>
          <button type="button" className="icon-close" title="Закрыть" disabled={busy} onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        {destination && <div className="muted">Домашняя площадка{destination.label && ` · ${destination.label}`}</div>}
        <label className="field">
          Название
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Мой сервер" maxLength={80} />
        </label>
        {error && <div className="error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="link" disabled={busy} onClick={onClose}>
            Отмена
          </button>
          <button type="submit" disabled={busy || !name.trim()}>
            {busy ? '…' : 'Создать'}
          </button>
        </div>
      </form>
    </div>
  );
}

const joining = new Set<string>();

async function localInvite(client: typeof api, code: string, current: () => boolean) {
  const invite: { code: string; alreadyMember?: boolean; server: { id: string; name?: string } } =
    await client.lookupInvite(code);
  if (!current()) return null;
  if (invite.code !== code || !invite.server?.id) throw new Error('invalid invite');
  // Старый оператор не возвращает состояние. Проверяем его живой список, не локальный кеш.
  const known = typeof invite.alreadyMember === 'boolean' ? null
    : (await client.listServers()).find((s) => s.id === invite.server.id);
  if (!current()) return null;
  return { id: invite.server.id, name: known?.name || invite.server.name || 'Сервер', joined: invite.alreadyMember ?? !!known };
}

function inviteOwner() {
  const home = accountHome(instances(), activeInstanceId());
  return home ? connectionKey(home) : home;
}

/** До подтверждения запрашиваем только свой дом или уже подключённого оператора.
 * Наличие членства проверяет сама площадка. Имя в карточке не определяет адрес запроса. */
export function JoinServerModal({
  onClose,
  onJoined,
  onPrepared,
  initial,
}: {
  onClose: () => void;
  /** Ссылка, по которой окно и открылось (клик в мессенджере, §4.2.2). Проверка пойдёт сразу. */
  initial?: string;
} & (
  | { onJoined: (serverId: string) => void; onPrepared?: never }
  | { onPrepared: (access: PreparedGuestAccess) => void; onJoined?: never }
)) {
  const [code, setCode] = useState(initial ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<InvitePreviewView | null>(null);
  const [member, setMember] = useState<MemberInvite | null>(null);
  const [local, setLocal] = useState<{ id: string; name: string; joined: boolean } | null>(null);
  const [checkMembership, setCheckMembership] = useState(false);
  const [checking, setChecking] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [previewRetry, setPreviewRetry] = useState(0);
  const preparing = !!onPrepared;
  const fed = useFederationEnabled();
  const unified = unifiedClientEnabled();
  const activeOwner = useSyncExternalStore(onRegistryChange, inviteOwner);
  const [owner] = useState(activeOwner);
  const home = accountHome(instances(), activeInstanceId());
  const actor = useStore((s) => s.user?.displayName);
  const account = home?.displayName || actor;
  const homeOrigin = home ? channelOrigin(home) : channelOrigin();
  const ownHost = hostOf(homeOrigin);
  const changed = owner === null || activeOwner !== owner;
  const parsed = safeInvite(code);
  const external = !preparing && !!inviteDestination(code)?.external;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // Номер проверки: ответ на прошлый ввод, догнавший нас после следующего, иначе показал бы карточку
  // не того сервера — человек в этот момент уже вставил другую ссылку.
  const round = useRef(0);

  useEffect(() => {
    const input = safeInvite(code);
    setMember(null);
    setLocal(null);
    setCheckMembership(false);
    setView(null);
    setPreviewFailed(false);
    if (changed || (!unified && !fed && !external) || !input || (preparing && !input.origin)) {
      round.current += 1;
      setView(null);
      setChecking(false);
      return;
    }
    const mine = ++round.current;
    setChecking(true);
    // Задержка: ссылку вставляют целиком, но код набирают руками, и проверять каждую букву значило
    // бы гонять инстанс запросами ради заведомо неполного кода.
    const t = window.setTimeout(() => {
      // У ДОМА, а не у активной записи: стоя гостем у соседа, `api` спросил бы соседа, а тот гостям
      // проверку не делает (403) — и окно скатывалось в «invalid invite» (#205).
      void (async () => {
          if (external) {
            const existing = await previewMemberInvite(input.value);
            if (round.current !== mine) return;
            if (existing) { setMember(existing); return; }
          }
          if (unified && !preparing && !external) {
            // Локальный код однозначно относится к дому. В другом открытом сервере
            // такой же код может указывать на совсем другое приглашение.
            if (input.origin && input.origin !== homeOrigin) throw new Error('wrong-host');
            const invite = await localInvite(home ? apiFor(home.id) : api, input.code,
              () => round.current === mine && inviteOwner() === owner);
            if (invite && round.current === mine) setLocal(invite);
            return;
          }
          const v = await homeInvitePreview(input.value);
          if (!validInviteReply(v, input.code, external)) throw new Error('wrong-host');
          // На новом устройстве нет сеанса у оператора. Предпросмотр от дома
          // не сообщает ему личность, поэтому для уже использованной ссылки
          // проверяем возможность отдельного, согласованного входа.
          if (external && v.problem === FED_ERRORS.inviteExpired && v.instance?.domain && v.instance.instanceId) {
            if (round.current !== mine || inviteOwner() !== owner) return;
            const directory = await fetchGuestPlaces();
            if (round.current !== mine || inviteOwner() !== owner) return;
            setCheckMembership(directory.places.some((p) => p.instanceId === v.instance?.instanceId &&
              p.domain === v.instance.domain && p.linkState === 'active' && p.servers.some((s) => s.state === 'active')));
          }
          if (round.current === mine) setView(v);
        })()
        .catch((e: unknown) => {
          if (round.current === mine) {
            setView(null);
            if (e instanceof Error && (e.message === 'invalid invite' || e.message === 'invite expired')) {
              setError(refusalOrMessage(e, null));
            }
            setPreviewFailed(true);
          }
        })
        .finally(() => {
          if (round.current === mine) setChecking(false);
        });
    }, input.origin ? 350 : 850);
    return () => {
      round.current += 1;
      window.clearTimeout(t);
    };
  }, [code, fed, external, preparing, previewRetry, changed, owner, homeOrigin, unified]);

  // Домен из вставленной ссылки — запасное имя чужого инстанса: при «нет связки» название взять
  // негде, а домен человек видит своими глазами и его же перескажет своему держателю.
  const pastedDomain = domainFromInput(code);
  const check = view ? inviteCheck(view, pastedDomain) : null;
  const pending = changed || !parsed || ((external || unified) && !member && !view && !local);
  const canPrepare = fed && !checking && canPrepareGuestInvite(code, view, Date.now());

  function retryPreview() {
    setView(null);
    setChecking(true);
    setError(null);
    setPreviewFailed(false);
    setPreviewRetry((n) => n + 1);
  }

  async function submit(verifyMembership = false) {
    if (pending || !parsed || busy || checking || (onPrepared && error) || owner !== inviteOwner()
        || (check?.action === 'ok' && !verifyMembership) || check?.action === 'retry') return;
    if (verifyMembership && !checkMembership) return;
    const c = parsed.code;
    const backupInvite = onPrepared && fed && parsed?.origin && canPrepareGuestInvite(code, view, Date.now())
      ? { view, origin: parsed.origin }
      : null;
    if (onPrepared && !backupInvite) {
      setError('Нужна действующая ссылка-приглашение от другого инстанса.');
      return;
    }
    const lock = owner || 'local';
    if (joining.has(lock)) {
      setError('Уже открываем приглашение. Дождитесь окончания входа.');
      return;
    }
    joining.add(lock);
    const navigating = beginServerNavigation();
    const current = () => mounted.current && navigating() && inviteOwner() === owner;
    setBusy(true);
    setError(null);
    /**
     * Открыть сервер в записи `target`. Намерение «открыть именно этот сервер» записываем ДО перехода,
     * как делает рейл (`RailGroups`): без него переход кончался пустым «Выбери сервер» (пробная сборка
     * 23.09). Запись уже активна — переходить некуда (`switchInstance` ничего не сделает, а намерение
     * повисло бы до следующего запуска): просто открываем сервер здесь.
     */
    async function goTo(target: string, serverId: string | null) {
      if (!current()) return;
      if (unified) {
        const destination = instances().find((i) => i.id === target);
        if (!home || !destination || !belongsToAccount(destination, home) || !serverId) {
          throw new GuestJoinError('guest-access-unverified');
        }
      }
      if (target === activeInstanceId()) {
        onClose();
        if (serverId) onJoined?.(serverId);
        return;
      }
      if (serverId) setPendingOpen({ instanceId: target, serverId });
      onClose();
      await openInstance(target);
    }
    try {
      if (onPrepared && backupInvite) {
        const { view: peerInvite, origin } = backupInvite;
        const res = await prepareGuestAccess({ ...peerInvite.instance, clientOrigin: origin }, peerInvite.server.serverId, peerInvite);
        if (!current()) return;
        onPrepared(res);
        onClose();
        return;
      }
      if (!onJoined) return;
      if (verifyMembership) {
        if (!view?.instance || view.problem !== FED_ERRORS.inviteExpired || !external || !parsed.origin) return;
        const { entry } = await ensureGuestSession({ ...view.instance, clientOrigin: parsed.origin });
        if (!current()) return;
        if (entry.federationInstanceId !== view.instance.instanceId || !home || !belongsToAccount(entry, home))
          throw new GuestJoinError('guest-access-unverified');
        const invite = await localInvite(apiFor(entry.id), c, current);
        if (!invite) return;
        if (!invite.joined) throw new GuestJoinError('guest-access-unverified');
        await goTo(entry.id, invite.id);
        return;
      }
      if (local?.joined) {
        if (home) await goTo(home.id, local.id);
        else { onJoined(local.id); onClose(); }
        return;
      }
      if (member) {
        if (inviteDestination(code)?.host?.scope !== member.scope) {
          setBusy(false);
          retryPreview();
          return;
        }
        await goTo(member.entryId, member.serverId);
        return;
      }
      // Сервер соседа — гостевой путь: дом ручается, хост заводит сессию, дальше обычное вступление.
      if (view?.instance && check?.action === 'join' && view.scope === 'peer') {
        const res = await joinAsGuest(view, parsed.origin ?? '');
        if (res.serverId !== view.server?.serverId) throw new GuestJoinError('guest-access-unverified');
        await goTo(res.instanceId, res.serverId || null);
        return;
      }
      // Дом помнит членство, но эта запись может устареть после выхода.
      // На новом устройстве открытие подтверждаем GET у оператора. POST здесь означал бы новое вступление.
      if (view?.instance && check?.action === 'open' && view.scope === 'peer') {
        if (!parsed.origin || !view.server) throw new GuestJoinError('guest-access-unverified');
        await prepareGuestAccess({ ...view.instance, clientOrigin: parsed.origin }, view.server.serverId, view);
        const entry = guestEntryFor(view.instance.instanceId, view.instance.domain);
        if (!entry || entry.federationInstanceId !== view.instance.instanceId) throw new GuestJoinError('guest-access-unverified');
        await goTo(entry.id, view.server.serverId);
        return;
      }
      // Ссылка на сервер САМОГО дома, а стоим гостем у соседа (#205): вступаем у дома и идём домой.
      // `api.acceptInvite` отправил бы код соседу — «invalid invite» и засчитанный промах.
      if ((local || view?.scope === 'local') && activeInstance()?.guestOf) {
        const res = await acceptInviteAtHome(c);
        if (local && res.serverId !== local.id) throw new GuestJoinError('guest-access-unverified');
        await goTo(res.instanceId, res.serverId || null);
        return;
      }
      const b = await api.acceptInvite(c);
      if (!current()) return;
      if (local && b.server.id !== local.id) throw new GuestJoinError('guest-access-unverified');
      onJoined(b.server.id);
      onClose();
    } catch (err) {
      /**
       * 🔴 Отказ хоста приходит СВОИМ кодом, а не `GuestJoinError`: гость, уже стоящий на чужом
       * инстансе, входит на его сервер обычным путём (`acceptInvite`), и бессрочная ссылка
       * возвращалась ему красным «federation.invite_no_expiry» (приёмка 18.09). Текст для неё был
       * написан с самого начала — не хватало ровно этой строки.
       */
      setError(
        preparing && hostSilent(err)
          ? 'Не удалось связаться с площадкой. Если вы уже вступили, проверьте доступ в настройках.'
          : err instanceof GuestJoinError
            ? refusalText(err.code, instanceLabel(view?.instance ?? null, pastedDomain))
            : refusalOrMessage(err, instanceLabel(view?.instance ?? null, pastedDomain)),
      );
    } finally {
      joining.delete(lock);
      setBusy(false);
    }
  }

  const expiryText = (at: number | null) =>
    at === null
      ? 'ссылка бессрочная'
      : `ссылка до ${new Date(at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;

  const close = () => {
    if (!busy) onClose();
  };

  return (
    <div className="modal-overlay" onClick={close}>
      <form
        className="modal create-channel"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!preparing) void submit();
        }}
      >
        <div className="admin-head">
          <h2>Войти по приглашению</h2>
          <button type="button" className="icon-close" title="Закрыть" disabled={busy} onClick={close}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <label className="field">
          {preparing ? 'Ссылка-приглашение с другого инстанса' : unified || fed ? 'Ссылка или код приглашения' : 'Код приглашения'}
          <input
            value={code}
            disabled={busy || changed}
            // Отказ относится к ТОЙ ссылке: правишь поле — старое объяснение под ним уже врёт.
            onChange={(e) => {
              round.current += 1;
              setView(null);
              setMember(null);
              setLocal(null);
              setCheckMembership(false);
              const input = safeInvite(e.target.value);
              setChecking((unified || fed) && !!input && (!preparing || !!input.origin));
              setPreviewFailed(false);
              setCode(e.target.value);
              setError(null);
            }}
            autoFocus
            placeholder={unified || fed ? 'https://voice.example.org/i/aB3xK9mz' : 'например, aB3xK9mz'}
            spellCheck={false}
          />
        </label>

        {changed && <div className="inv-problem" role="alert">Аккаунт изменился. Откройте приглашение заново.</div>}
        {!changed && !!code.trim() && !parsed && (
          <div className="inv-problem">Проверьте код или вставьте полную ссылку без логина и пароля.</div>
        )}
        {checking && <div className="muted inv-checking" role="status">Проверяем ссылку…</div>}
        {!checking && local && (
          <div className="inv-card">
            <span className="inv-card-icon">{local.name[0]?.toUpperCase()}</span>
            <span className="inv-card-meta">
              <span className="inv-card-name"><bdi>{local.name}</bdi></span>
              {local.joined && <span className="inv-card-sub">Вы уже на этом сервере</span>}
              <span className="inv-card-inst">Площадка <bdi dir="ltr">{ownHost}</bdi></span>
            </span>
          </div>
        )}
        {!checking && member && (
          <div className="inv-card">
            <span className="inv-card-icon">{member.serverName[0]?.toUpperCase()}</span>
            <span className="inv-card-meta">
              <span className="inv-card-name"><bdi>{member.serverName}</bdi></span>
              <span className="inv-card-sub">Вы уже на этом сервере</span>
              <span className="inv-card-inst">Площадка <bdi dir="ltr">{member.hostName}</bdi></span>
            </span>
          </div>
        )}

        {check?.card && view?.server && (
          <div className="inv-card">
            <span className="inv-card-icon">{view.server.name[0]?.toUpperCase()}</span>
            <span className="inv-card-meta">
              <span className="inv-card-name"><bdi>{view.server.name}</bdi></span>
              <span className="inv-card-sub">
                {view.server.members} {plural(view.server.members, 'участник', 'участника', 'участников')} ·{' '}
                {expiryText(view.server.expiresAt)}
              </span>
              {view.instance && (
                <span className="inv-card-inst">
                  Площадка <bdi dir="ltr">{view.instance.domain}</bdi>
                </span>
              )}
            </span>
          </div>
        )}

        {!preparing && (local && !local.joined || check?.informer && view?.instance) && (
          <div className="inv-informer">
            {view?.instance && <>Оператор получит идентификатор аккаунта, ваш логин, имя и аватар. </>}
            Сообщения и вложения будут храниться на <bdi dir="ltr">{view?.instance?.domain || ownHost}</bdi>.
            Голос и показ экрана идут через эту же площадку.
            {view?.instance && <> Прямые уведомления включаются отдельно в настройках.</>}
          </div>
        )}
        {!preparing && view?.alreadyMember && check?.action === 'open' && (
          <div className="muted">Вы уже на этом сервере. Проверим доступ на устройстве.</div>
        )}
        {!preparing && unified && account && !changed && (
          <div className="muted" style={{ overflowWrap: 'anywhere' }}>
            Аккаунт <bdi>{account}</bdi>{ownHost && <> · <bdi dir="ltr">{ownHost}</bdi></>}
          </div>
        )}

        {preparing && canPrepare && !error && (
          <div className="inv-informer">
            {view?.alreadyMember
              ? 'Оператор проверит ваше участие. Вход сохранится на этом устройстве.'
              : 'Оператор получит ваш идентификатор, логин, имя и аватар. Он хранит сообщения и вложения, а также обслуживает голосовые каналы.'}
          </div>
        )}
        {preparing && code.trim() && !parsed?.origin && (
          <div className="inv-problem">Вставьте полную ссылку, которую вам прислали.</div>
        )}
        {preparing && view?.scope === 'local' && (
          <div className="inv-problem">Это приглашение на домашнюю площадку. Здесь нужна ссылка на другую площадку.</div>
        )}
        {preparing && view?.scope === 'peer' && !view.problem && !canPrepare && !checking && (
          <div className="inv-problem">Хост не подтвердил действующую ссылку. Попросите новое приглашение.</div>
        )}
        {preparing && previewFailed && (
          <div className="inv-problem">Не удалось проверить приглашение через ваш домашний инстанс.</div>
        )}
        {!preparing && (unified || external) && previewFailed && !error && (
          <div className="inv-problem" role="alert">Не удалось проверить приглашение. Проверьте ссылку и подключение к серверу.</div>
        )}
        {checkMembership && view?.instance ? (
          <div className="inv-informer">
            Ссылка больше не даёт новых входов. Если вы уже участник, можно проверить доступ.
            Площадка <bdi dir="ltr">{view.instance.domain}</bdi> получит идентификатор аккаунта, ваш логин, имя и аватар.
            Эта проверка не добавит вас на сервер.
          </div>
        ) : check?.problem && <div className="inv-problem">{check.problem}</div>}

        {check?.contacts && view && view.contacts.length > 0 && (
          <div className="inv-contacts">
            <div className="settings-group-label">Связаться</div>
            <ul>
              {view.contacts.map((c) => (
                <li key={`${c.kind}:${c.value}`}>
                  <span className="muted">{c.label}</span> {c.value}
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && <div className="error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="link" disabled={busy} onClick={close}>
            Отмена
          </button>
          {/* «Понятно» закрывает окно, «Повторить» спрашивает дом заново — обе кнопки не отправляют
              форму, потому что отправлять нечего: войти по этой ссылке сейчас нельзя. */}
          {preparing ? (
            error || previewFailed || check?.action === 'retry' ? (
              <button type="button" disabled={checking} onClick={retryPreview}>Повторить проверку</button>
            ) : (
              <button type="button" disabled={busy || !canPrepare} onClick={() => void submit()}>
                {busy ? 'Проверяем доступ…' : view?.alreadyMember ? 'Подготовить доступ' : 'Вступить и подготовить доступ'}
              </button>
            )
          ) : (external || unified) && previewFailed ? (
            <button type="button" disabled={checking} onClick={retryPreview}>Повторить проверку</button>
          ) : checkMembership ? (
            <button type="button" disabled={busy || checking || changed} onClick={() => void submit(true)}>
              {busy ? 'Проверяем…' : 'Проверить участие'}
            </button>
          ) : check && (check.action === 'ok' || check.action === 'retry') ? (
            <button
              type="button"
              onClick={() => {
                if (check.action === 'ok') onClose();
                else retryPreview();
              }}
            >
              {inviteActionLabel(check.action)}
            </button>
          ) : (
            <button type="submit" disabled={busy || checking || pending}
              style={{ overflowWrap: 'anywhere', whiteSpace: 'normal', minWidth: 0 }}>
              {busy ? '…' : member || local?.joined || check?.action === 'open' ? 'Открыть'
                : unified && account && !changed ? <>Вступить как <bdi>{account}</bdi></> : inviteActionLabel('join')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/** Склонение по числу — «1 участник», «2 участника», «5 участников». */
function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const INVITE_EXPIRY: { label: string; value: number | null }[] = [
  { label: '30 мин', value: 30 },
  { label: '1 час', value: 60 },
  { label: '1 день', value: 1440 },
  { label: '7 дней', value: 10080 },
  { label: 'Никогда', value: null },
];
const INVITE_USES: { label: string; value: number | null }[] = [
  { label: '1', value: 1 },
  { label: '5', value: 5 },
  { label: '10', value: 10 },
  { label: '25', value: 25 },
  { label: '∞', value: null },
];

/** Create + manage invites: pick expiry/max-uses, generate a code, and list/revoke active invites. */
export function InviteCodeModal({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const [list, setList] = useState<Invite[]>([]);
  const [expiry, setExpiry] = useState<number | null>(1440);
  const [maxUses, setMaxUses] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [scope, setScope] = useState<InviteScopeView | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listInvites(serverId)
      .then((r) => !cancelled && setList(r))
      .catch(() => {});
    // Где сработает ссылка — спрашиваем ОДИН раз при открытии: ни срок, ни число использований на
    // это не влияют, влияет только сам сервер и связки инстанса.
    api
      .inviteScope(serverId)
      .then((r) => !cancelled && setScope(r))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [serverId]);

  async function create() {
    setBusy(true);
    try {
      const inv = await api.createInvite(serverId, { expiresInMinutes: expiry, maxUses });
      setList((l) => [inv, ...l.filter((i) => i.code !== inv.code)]);
      await copy(inv.code);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(code: string) {
    try {
      await api.deleteInvite(code);
      setList((l) => l.filter((i) => i.code !== code));
    } catch (e) {
      toastError(e);
    }
  }

  /** Полная ссылка `/i/<код>`: адрес в ней говорит клиенту друга, чей это инстанс (§4.2). */
  const linkFor = (code: string) => (scope?.clientOrigin ? inviteLinkFor(scope.clientOrigin, code) : code);

  async function copy(code: string) {
    try {
      // 🔴 Копируем ССЫЛКУ, а не голый код: код без адреса означает «свой инстанс», и человек с
      // другого инстанса по нему просто не найдёт, куда идти.
      await navigator.clipboard.writeText(linkFor(code));
      setCopied(code);
      toast('info', 'Ссылка-приглашение скопирована');
      setTimeout(() => setCopied((c) => (c === code ? null : c)), 1600);
    } catch {
      /* clipboard blocked — user can select manually */
    }
  }

  const fmtExpiry = (iso: string | null) =>
    iso ? `до ${new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'бессрочно';

  const Seg = ({ value, onChange, opts }: { value: number | null; onChange: (v: number | null) => void; opts: { label: string; value: number | null }[] }) => (
    <div className="seg">
      {opts.map((o) => (
        <button key={o.label} type="button" className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal create-channel" onClick={(e) => e.stopPropagation()}>
        <div className="admin-head">
          <h2>Пригласить на сервер</h2>
          <button type="button" className="icon-close" title="Закрыть" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <label className="settings-row col">
          <span>Срок действия</span>
          <Seg value={expiry} onChange={setExpiry} opts={INVITE_EXPIRY} />
        </label>
        <label className="settings-row col">
          <span>Макс. использований</span>
          <Seg value={maxUses} onChange={setMaxUses} opts={INVITE_USES} />
        </label>
        {/* 🔴 Подсказка меняется вместе со сроком (требование 13): бессрочная ссылка не работает для
            чужих, и узнать об этом надо ДО отправки другу, а не от друга. */}
        {inviteScopeHint(scope, expiry) && <div className="inv-scope">{inviteScopeHint(scope, expiry)}</div>}
        <button type="button" onClick={() => void create()} disabled={busy} style={{ alignSelf: 'flex-start' }}>
          {busy ? '…' : 'Создать приглашение'}
        </button>

        {list.length > 0 && (
          <>
            <div className="settings-group-label">Активные приглашения</div>
            <ul className="invite-list">
              {list.map((i) => (
                <li key={i.code} className="invite-row">
                  <div className="invite-row-meta">
                    <span className="invite-row-code">{linkFor(i.code)}</span>
                    <span className="invite-row-sub">
                      {fmtExpiry(i.expiresAt)} · {i.uses}/{i.maxUses ?? '∞'}
                    </span>
                  </div>
                  <button type="button" className="invite-copy" title="Скопировать" onClick={() => void copy(i.code)}>
                    <Icon name={copied === i.code ? 'check' : 'copy'} size={16} />
                  </button>
                  <button type="button" className="invite-revoke" onClick={() => void revoke(i.code)}>
                    Отозвать
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Готово
          </button>
        </div>
      </div>
    </div>
  );
}
