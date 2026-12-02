import { useEffect, useId, useRef, useState } from 'react';
import { api, type VoiceGuestInvite, type VoiceGuestMode, type VoiceGuestSettings } from '../api';
import { confirmAction } from '../confirm';
import type { ConfirmSpec } from '../confirmRules';
import { toast } from '../toast';
import { Select } from './Select';
import { Toggle } from './Toggle';
import './channelVoiceGuests.css';

const modeLabels: Record<VoiceGuestMode, string> = {
  listen: 'Только слушать',
  speak: 'Слушать и говорить',
};

const modeOptions = (['listen', 'speak'] as const).map((value) => ({ value, label: modeLabels[value] }));
const dateTime = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' });

function errorStatus(error: unknown): number | undefined {
  return (error as { status?: number } | null)?.status;
}

function guestError(error: unknown, fallback: string): string {
  switch (errorStatus(error)) {
    case 401:
      return 'Войдите снова, чтобы управлять гостевым доступом.';
    case 403:
      return 'У вас нет прав на управление гостевым доступом в этом канале.';
    case 404:
      return 'Гостевой доступ или приглашение недоступны. Обновите данные.';
    case 503:
      return 'Гостевой доступ недоступен, пока на инстансе выключено медиа.';
    default:
      return fallback;
  }
}

function expiryLabel(expiresAt: string): string {
  return dateTime.format(new Date(expiresAt));
}

function loadGuestAccess(channelId: string) {
  return Promise.all([api.voiceGuestSettings(channelId), api.listVoiceGuestInvites(channelId)]);
}

export function ChannelVoiceGuestsPanel({ channelId }: { channelId: string }) {
  const toggleId = useId();
  const linkId = useId();
  const [settings, setSettings] = useState<VoiceGuestSettings | null>(null);
  const [draft, setDraft] = useState<VoiceGuestSettings>({ enabled: false, mode: 'listen' });
  const [invites, setInvites] = useState<VoiceGuestInvite[]>([]);
  const [fresh, setFresh] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const mounted = useRef(false);
  const pending = useRef(false);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    loadGuestAccess(channelId).then(
      ([current, list]) => {
        if (!active) return;
        setSettings(current);
        setDraft(current);
        setInvites(list.invites);
        setBusy(false);
      },
      (err: unknown) => {
        if (!active) return;
        setError(guestError(err, 'Не удалось загрузить гостевой доступ.'));
        setBusy(false);
      },
    );
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      active = false;
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [channelId]);

  function reportFailure(err: unknown, fallback: string) {
    const status = errorStatus(err);
    if (status === 401 || status === 403 || status === 503) {
      setSettings(null);
      setInvites([]);
      setFresh(null);
    }
    setError(guestError(err, fallback));
  }

  async function perform(fallback: string, action: () => Promise<void>) {
    if (busy || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      reportFailure(err, fallback);
    } finally {
      pending.current = false;
      setNow(Date.now());
      setBusy(false);
    }
  }

  function refresh() {
    void perform('Не удалось обновить гостевой доступ.', async () => {
      const [current, list] = await loadGuestAccess(channelId);
      setSettings(current);
      setDraft(current);
      setInvites(list.invites);
      if (!current.enabled) setFresh(null);
      setStale(false);
    });
  }

  function save() {
    void perform('Не удалось сохранить настройки гостевого доступа.', async () => {
      const saved = await api.updateVoiceGuestSettings(channelId, draft);
      setSettings(saved);
      setDraft(saved);
      if (!saved.enabled) setFresh(null);
      // Выключение может изменить доступ к уже созданным приглашениям.
      await reloadInvites();
      toast('success', 'Гостевой доступ сохранён');
    });
  }

  async function reloadInvites() {
    try {
      setInvites((await api.listVoiceGuestInvites(channelId)).invites);
      setStale(false);
    } catch (err) {
      setStale(true);
      reportFailure(err, 'Действие выполнено, но не удалось обновить список приглашений.');
    }
  }

  function createInvite(current: VoiceGuestSettings) {
    void perform('Не удалось создать приглашение.', async () => {
      const invite = await api.createVoiceGuestInvite(channelId, current.mode);
      setFresh({ url: invite.url, expiresAt: invite.expiresAt });
      await reloadInvites();
    });
  }

  async function copyInvite(invite: { url: string; expiresAt: string }) {
    if (Date.parse(invite.expiresAt) <= Date.now()) {
      setNow(Date.now());
      return;
    }
    try {
      await navigator.clipboard.writeText(invite.url);
      toast('success', 'Гостевая ссылка скопирована');
    } catch {
      toast('error', 'Не удалось скопировать. Выделите и скопируйте ссылку вручную.');
    }
  }

  function manageInvite(spec: ConfirmSpec, request: () => Promise<void>, success: string) {
    void perform('Не удалось выполнить действие с приглашением. Обновите список и повторите попытку.', async () => {
      if (!(await confirmAction(spec)) || !mounted.current) return;
      await request();
      setFresh(null);
      await reloadInvites();
      toast('success', success);
    });
  }

  const dirty = settings !== null && (draft.enabled !== settings.enabled || draft.mode !== settings.mode);
  const locked = busy || stale;
  const freshIsCurrent = fresh !== null && Date.parse(fresh.expiresAt) > now;

  return (
    <div className="settings-pane voice-guest-panel" aria-busy={busy}>
      {error && <p className="error" role="alert">{error}</p>}
      {settings === null ? (
        busy && <p className="muted" role="status">Загрузка гостевого доступа…</p>
      ) : (
        <>
          <div className="settings-row">
            <span id={toggleId}>Разрешить гостевой вход</span>
            <Toggle
              checked={draft.enabled}
              onChange={(enabled) => setDraft({ ...draft, enabled })}
              disabled={locked}
              labelledBy={toggleId}
            />
          </div>
          <div className="field">
            Режим для новых приглашений
            <Select
              value={draft.mode}
              options={modeOptions}
              onChange={(mode) => setDraft({ ...draft, mode: mode === 'speak' ? 'speak' : 'listen' })}
              ariaLabel="Режим для новых приглашений"
              disabled={locked || !draft.enabled}
            />
          </div>
          <div className="voice-guest-actions">
            <button type="button" onClick={save} disabled={locked || !dirty}>Сохранить настройки</button>
          </div>

          <section className="voice-guest-invites" aria-label="Гостевые приглашения">
            <h3>Приглашения</h3>
            <p className="muted">Ссылка действует 4 часа. Место займёт тот, кто первым войдёт по ней. Отправьте её гостю лично.</p>
            <div className="voice-guest-actions">
              <button
                type="button"
                onClick={() => createInvite(settings)}
                disabled={locked || dirty || !settings.enabled}
              >
                Создать ссылку
              </button>
              <button type="button" className="link" onClick={refresh} disabled={busy}>Обновить</button>
            </div>
            {freshIsCurrent && (
              <div className="voice-guest-copy">
                <label htmlFor={linkId}>Новая ссылка · до {expiryLabel(fresh.expiresAt)}</label>
                <div className="voice-guest-actions">
                  <input id={linkId} type="url" value={fresh.url} readOnly onFocus={(e) => e.target.select()} />
                  <button type="button" onClick={() => void copyInvite(fresh)} disabled={busy}>Копировать</button>
                </div>
                <span className="muted">Скопируйте ссылку сейчас. В списке доступны только её состояние и действия.</span>
              </div>
            )}
            {invites.length === 0 ? (
              <p className="muted">Приглашений пока нет.</p>
            ) : (
              <ul className="voice-guest-list">
                {invites.map((invite) => {
                  const guest = invite.guest;
                  const expired = Date.parse(invite.expiresAt) <= now;
                  const open = !invite.closed && !expired;
                  const canRevoke = guest !== null && !guest.revoked;
                  return (
                    <li key={invite.id}>
                      <div className="voice-guest-summary">
                        <strong>{guest ? guest.nickname : 'Гость пока не вошёл'}</strong>
                        <span className="muted">
                          {modeLabels[invite.mode]} · {invite.closed ? 'Ссылка закрыта' : expired ? 'Срок истёк' : 'Ссылка открыта'}
                          {' · до '}{expiryLabel(invite.expiresAt)}
                          {guest?.revoked && ' · Доступ гостя отозван'}
                        </span>
                      </div>
                      <div className="voice-guest-actions">
                        {open && (
                          <button type="button" className="link" disabled={locked} onClick={() => manageInvite({
                            title: 'Закрыть ссылку?',
                            body: 'Новые входы по ссылке прекратятся. Уже выданная гостевая сессия сохранится.',
                            confirmLabel: 'Закрыть ссылку',
                          }, () => api.closeVoiceGuestInvite(channelId, invite.id), 'Ссылка закрыта')}>
                            Закрыть ссылку
                          </button>
                        )}
                        {canRevoke && (
                          <button type="button" className="danger-text" disabled={locked} onClick={() => manageInvite({
                            title: 'Отозвать доступ гостя?',
                            body: 'Гостевая сессия завершится. Закрыть ссылку можно отдельным действием.',
                            tone: 'danger',
                            confirmLabel: 'Отозвать доступ',
                          }, () => api.revokeVoiceGuestSession(channelId, guest.id), 'Доступ гостя отозван')}>
                            Отозвать доступ
                          </button>
                        )}
                        {(open || canRevoke) && (
                          <button type="button" className="danger-text" disabled={locked} onClick={() => manageInvite({
                            title: 'Завершить приглашение?',
                            body: 'Ссылка закроется, и все выданные по ней гостевые сессии завершатся.',
                            tone: 'danger',
                            confirmLabel: 'Завершить приглашение',
                          }, () => api.terminateVoiceGuestInvite(channelId, invite.id), 'Приглашение завершено')}>
                            Завершить приглашение
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
      {settings === null && !busy && <button type="button" onClick={refresh}>Повторить загрузку</button>}
    </div>
  );
}
