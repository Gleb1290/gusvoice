import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PREDICTION_MAX_LIVE,
  PREDICTION_MAX_OPTIONS,
  PREDICTION_MAX_QUESTIONS,
  PREDICTION_MIN_OPTIONS,
  PREDICTION_OPTION_MAX,
  PREDICTION_QUESTION_MAX,
  PREDICTION_TITLE_MAX,
  predictionEstimate,
  type PredictionEventDto,
  type PredictionQuestionDto,
} from '@gusvoice/shared';
import { api } from '../api';
import { GameRules } from './GameRules';
import coinDefaultIcon from '../assets/guscoin.svg';
import { isMockEconomy } from '../benchMock';
import { confirmAction } from '../confirm';
import { gamesView } from '../economy';
import { ensurePredictions } from '../economyClient';
import { usePhoneLayout } from '../phoneLayout';
import {
  cancelReasonText,
  draftBody,
  draftFieldText,
  draftProblem,
  emptyDraft,
  emptyQuestion,
  LOCK_CHOICES,
  myBetOf,
  myEventResult,
  optionShare,
  predictionClock,
  predictionErrorText,
  predictionLeftMs,
  predictionLive,
  type PredictionDraftState,
} from '../predictionRules';
import { useStore, voiceIsHere } from '../store';
import { betPresets, clampBet } from '../wheelRules';
import { BottomSheet } from './BottomSheet';
import './gameParrots.css';
import { useDuelPeople, useNowTick } from './Duel';
import { Icon } from './Icon';
import './predictionsDeck.css';

/**
 * «Ставки на события» (ГусКоины 2, этап 5) — лента событий сервера и редактор. Ленивая сцена «Активностей» (`view: 'events'`),
 * как колесо и дуэль: ПК — модалка, телефон — `BottomSheet page`. Ведущий — голубой попугай с подзорной трубой.
 *
 * Лента: живые события (вопросы, варианты с полосами долей и числом поставивших, моя ставка, отсчёт до закрытия по часам
 * сервера, прикидка «поставишь N — получишь ~M» тем же `predictionEstimate`, которым сервер платит), закрытые — «ждём итога»,
 * итог — верные варианты и мой выигрыш, отменённые — причина. Управление: создатель — «Закрыть приём», «Подвести итог»,
 * «Отменить»; управляющий экономикой/событиями — «Отменить» (закрытие приёма и итог — только создатель). Ставить — только сидя
 * в голосе этого сервера (сервер всё равно проверит: `not_in_voice`).
 */

type Reply = { event: PredictionEventDto; serverNow: string };

/** Ответ POST — тем же путём, что событие шлюза; ленты ещё нет — догрузить снимок. */
function applyReply(serverId: string, r: Reply): void {
  const ok = useStore.getState().applyPredictionEvent({ t: 'prediction.state', serverId, eventId: r.event.id, event: r.event, serverNow: r.serverNow });
  if (!ok) ensurePredictions(serverId, true);
}

function failText(e: unknown): string {
  const er = e as Error & { reason?: string };
  return predictionErrorText(er?.reason ?? er?.message);
}

/** Стенд без сервера: ставка ложится в макет ленты локально (пулы и число поставивших пересчитываются). */
function mockBet(ev: PredictionEventDto, meId: string, questionId: string, optionId: string, amount: number): Reply {
  const questions = ev.questions.map((q) =>
    q.id !== questionId
      ? q
      : {
          ...q,
          pool: q.pool + amount,
          options: q.options.map((o) => (o.id === optionId ? { ...o, pool: o.pool + amount, bettors: o.bettors + 1 } : o)),
          bets: [...q.bets, { userId: meId, optionId, amount, payout: null, refunded: false }],
        },
  );
  return { event: { ...ev, questions }, serverNow: new Date().toISOString() };
}

/** Потолок ставки: максимум сервера (`betMax` ленты), баланс и остаток суточного предела проигрыша. */
function useStakeCap(serverId: string, betMax: number): { balance: number; lossLeft: number | null; cap: number; iconUrl: string | null; feePercent: number } {
  const eco = useStore((s) => s.economy[serverId]);
  const games = eco ? gamesView(eco) : null;
  const balance = eco?.wallet.balance ?? 0;
  const lossLeft = games?.games.effectiveLimit != null ? Math.max(0, games.games.effectiveLimit - games.games.lossToday) : null;
  const cap = Math.max(0, Math.min(betMax, balance, lossLeft ?? Number.MAX_SAFE_INTEGER));
  return { balance, lossLeft, cap, iconUrl: eco?.iconUrl ?? null, feePercent: eco?.settings?.gamesFeePercent ?? 10 };
}

function dateLabel(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

function revealEvent(eventId: string): void {
  const card = document.getElementById(`pr-ev-${eventId}`);
  if (!card) return;
  const history = card.closest<HTMLDetailsElement>('.pr-history');
  if (history) history.open = true;
  card.focus({ preventScroll: true });
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'instant' : 'smooth' });
}

export default function PredictionsScene({
  serverId,
  focusEventId,
  onClose,
  onBack,
}: {
  serverId: string;
  focusEventId?: string;
  onClose: () => void;
  onBack: () => void;
}) {
  const phone = usePhoneLayout();
  const view = useStore((s) => s.predictions[serverId]);
  const [mode, setMode] = useState<'feed' | 'new'>('feed');

  useEffect(() => {
    if (isMockEconomy()) return;
    ensurePredictions(serverId, true);
    const onFocus = () => ensurePredictions(serverId, true);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [serverId]);

  useEffect(() => {
    if (phone) return; // у листа свой Esc
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (mode === 'new') setMode('feed');
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phone, onClose, mode]);

  const focusedEvent = view?.enabled && view.events.find((event) => event.id === focusEventId)?.id;
  useEffect(() => {
    if (!focusedEvent || mode !== 'feed') return;
    const id = window.setTimeout(() => revealEvent(focusedEvent), 60);
    return () => window.clearTimeout(id);
  }, [focusedEvent, mode]);

  const title = mode === 'new' ? 'Новое событие' : 'Ставки на события';
  const body =
    mode === 'new' ? (
      <>
        <header className="pr-editor-head">
          {!phone && <h2 id="pr-title" className="ew-title">{title}</h2>}
          <GameRules game="prediction" />
        </header>
        <PredictionEditor serverId={serverId} onDone={() => setMode('feed')} />
      </>
    ) : (
      <PredictionFeed serverId={serverId} onNew={() => setMode('new')} showTitle={!phone} />
    );

  if (phone) {
    return (
      <BottomSheet page title={title} onClose={onClose} onBack={mode === 'new' ? () => setMode('feed') : onBack}>
        <div className="pr-deck pr-body">{body}</div>
      </BottomSheet>
    );
  }
  return (
    <div className="modal-overlay" onClick={onClose}>
      <section className="modal eco-welcome act-card game-frame pr-card pr-deck" role="dialog" aria-modal="true" aria-labelledby="pr-title" onClick={(e) => e.stopPropagation()}>
        <div className="ew-head">
          <button type="button" className="wh-back" onClick={mode === 'new' ? () => setMode('feed') : onBack}>
            <Icon name="chevron-left" size={16} />
            {/* Лента — выбор события (уровень «Активностей»), редактор — уже внутри игры: «Назад» к ленте (владелец 29.10). */}
            {mode === 'new' ? 'Назад' : 'Активности'}
          </button>
          <button type="button" className="icon-close" title="Закрыть" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        {body}
      </section>
    </div>
  );
}

/** The shoulder carries the scope while the outer feathers adjust its angle at the grip. */
function EventHost({ pose }: { pose: 'rest' | 'scan' | 'watch' }) {
  return (
    <svg className="pr-host pr-event-host" viewBox="0 0 342 384" aria-hidden="true" focusable="false"
      data-pose={pose} stroke="#080827" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
      <g className="host-tail">
        <path fill="#213568" d="M253 301c8-23 27-48 38-47 15-1 10 17 2 28 16-14 30-12 31-4 3 8-7 19-17 26 17-2 14 12 1 19-16 12-36 17-57 13z" />
        <path fill="#4caafc" stroke="none" d="M264 320c-1-25 16-63 28-63 12 0 3 25-8 39 15-14 34-23 32-13-1 8-13 22-27 30 17-7 27-7 23-1-5 8-30 20-46 21z" />
        <path fill="#ffce2d" stroke="none" d="M270 305c10-11 38-30 39-23 7 11-27 30-37 34z" />
      </g>
      <g fill="#ff8019">
        <path d="M114 329c-9 5-23 12-24 22-3 9 5 10 10 5 1 9 9 5 15-2 4 2 14 4 19-3 3-6-4-10-10-12l7-12z" />
        <path d="M171 336c-9 4-20 13-19 22-1 6 6 6 11 1-1 9 9 10 17 0 4 6 18 2 24-3 11-15-13-25-33-20z" />
        <path fill="none" stroke="#54232a" strokeWidth="2.5" d="M99 356q5-10 14-13m50 17q5-9 12-13m5 12q5-7 10-10" />
      </g>
      <path fill="#4caafc" d="M108 195c28-12 61-19 88-5 32 12 57 43 67 72 8 25 3 55-17 77-15 17-36 20-47 12-15-8-27-15-46-2-9 5-22 8-29-2l2 7c-14-1-27-15-28-25-21-19-24-54-12-81z" />
      <path fill="#2f91e1" stroke="none" d="M84 288c5 23 22 42 39 47l-6-8c7 12 29 18 47 12-11 5-17 14-34 11l-6-8 2 9c-9-3-23-15-25-24-8-6-17-23-17-39z" />
      <g className="host-head">
        <g className="host-crest">
          <path fill="#ffce2d" d="M171 73c-10-25 14-56 34-55 21 1 8 25-5 41 16-12 45-18 50-7 7 11-15 20-27 22 21-1 41 4 35 17-4 11-34 10-58 1z" />
          <path fill="#4caafc" stroke="none" d="M172 80c-12-17 12-27 20-24 9 1-3 18-1 26 19-8 31-7 25 2l-13 13z" />
        </g>
        <path fill="#4caafc" d="M172 77c-16-16-30-7-12 4-37-4-61 16-76 49-18 14-24 29-19 46l6-8c0 25 21 42 43 43l-9 5c25-3 53 24 93 9 13-3 24-12 29-19l-1 10c17-4 27-20 23-36l5 4c7-8-4-23-5-26 9-27-15-59-42-72l8-3c-14-5-26-3-34 1l14-17c-6-7-16-5-23 10z" />
        <path fill="#4caafc" stroke="none" d="M114 207c22 9 64 18 100 8l17 15c-42 17-90 4-115-10z" />
        <path fill="#fdfaf2" stroke="none" d="M76 145c15-20 29-54 53-54 15 0 17 13 9 33-5 14-9 24-5 36 19-16 27-45 54-48 27-5 38 14 38 37l5 12c12 22-9 45-32 48-23 7-44-4-45-21l-10-21c-6 10-13 30-24 33-14 6-30-12-36-25l1 11c-8-5-12-17-12-24l-5 5c-1-8 1-17 9-22z" />
        <g fill="#ffc5b7" stroke="none">
          <ellipse cx="92" cy="152" rx="11" ry="9" transform="rotate(-14 92 152)" />
          <ellipse cx="202" cy="186" rx="14" ry="10" transform="rotate(10 202 186)" />
        </g>
        <path fill="none" strokeWidth="4.3" d="M115 107q9-9 15-2m64 20q11-10 21 2" />
        <g className="parrot-open-eyes" stroke="none">
          <path fill="#080827" d="M92 137c6-18 21-24 32-11 4 7 3 15 1 21-11-8-23-11-33-10zm76 28c6-15 20-26 36-20 11 4 16 15 9 27-13-6-28-9-45-7z" />
          <path fill="white" d="M98 134c3-8 8-11 14-11-4 3-6 8-6 13zm76 29c4-8 12-14 22-15-6 4-9 9-10 16z" />
          <g className="host-glints" fill="white">
            <circle cx="116" cy="135" r="3.3" /><circle cx="203" cy="157" r="3.8" />
          </g>
        </g>
        <path className="parrot-eyelids" fill="none" strokeWidth="3.7" d="M96 134q12 8 26 7m51 18q19 11 38 7" />
        <path fill="#fa781a" stroke="#4b271c" strokeWidth="3" d="M122 171c6 25 20 24 35 4l-16-13z" />
        <path fill="#ff9d19" stroke="#4b271c" strokeWidth="3" d="M116 185c-12-13-1-37 16-47 15-9 22 0 24 12 1 8 5 11 9 14-4 10-15 11-26 9-11-2-15 4-18 14z" />
        <circle cx="145" cy="151" r="2.3" fill="#4b271c" stroke="none" />
      </g>
      <g className="host-scope-wing">
        <path fill="#4caafc" d="M131 229c-20-10-40-18-56-7-12 9-10 24-4 35l38 16 26-28" />
        <g className="host-scope">
          <path fill="#a2582a" d="M49 195l99 47c15 8 8 35-8 33L37 237z" />
          <path fill="#ffc32b" strokeWidth="4" d="M112 225c15 5 9 34-5 42l13 6c15-7 22-34 8-41zm22 14c13 4 7 28-5 36l10 4c13-1 26-31 13-35z" />
          <path fill="#ad672d" stroke="none" d="M62 210l41 19-4 4-38-16z" />
          <ellipse cx="41" cy="214" rx="22" ry="30" fill="#ffd734" transform="rotate(29 41 214)" />
          <ellipse cx="36" cy="213" rx="14" ry="22" fill="#0b2f6d" stroke="#040827" strokeWidth="3.6" transform="rotate(29 36 213)" />
          <path fill="#4caafc" stroke="none" d="M27 218c-2-10 6-20 13-22 6-1-2 12-6 15z" />
          <path className="host-lens-glint" fill="#dbf2ff" stroke="none" d="M29 211c1-6 6-11 10-12 4 0 0 6-4 9z" />
        </g>
        <path fill="#4caafc" d="M117 231c-9 7-18 10-25 13 11-8 12-19 1-17-12 0-33 10-38 27-7 21 6 44 24 49l-6-11c12 11 26 6 30-4 8-5 10-15 5-21 7 0 16-7 19-14" />
        <path fill="none" strokeWidth="3" d="M103 253q12-2 16-10m-21 45q10-9 7-16" />
      </g>
      <g className="host-near-wing">
        <path fill="#222e60" d="M169 233c15-19 40-20 59-9 18 11 40 33 49 51 3 7 1 12-5 11 13 18 16 32 5 28 10 17 4 27-12 23-28-6-55-23-65-36-2 8-13 2-23-8-17-16-26-39-8-60z" />
        <path fill="#4caafc" stroke="none" d="M170 236c15-17 36-19 56-8 12 7 26 20 28 31 5 14-3 18-11 9 12 13 18 26 10 33-6 4-24-12-29-24 10 22 6 32-7 22-8-6-14-17-19-25 8 17 6 28-2 25-13-6-25-26-29-41-2-8 0-16 3-22z" />
        <path fill="#ffce2d" stroke="none" d="M182 257c10 9 24 12 28-1 9 11 24 3 18-9 12 12 22 7 16-3 17 10 21 23 10 23 4 25-17 19-26 7-6 12-16 9-21 2-10 10-23-1-25-19z" />
      </g>
    </svg>
  );
}

function PredictionFeed({ serverId, onNew, showTitle = false }: { serverId: string; onNew: () => void; showTitle?: boolean }) {
  const view = useStore((s) => s.predictions[serverId]);
  const events = view?.events ?? [];
  const ordered = [...events].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const recent = ordered.slice(0, 3);
  const older = ordered.slice(3);
  const liveCount = events.filter((e) => predictionLive(e)).length;
  const ticking = events.some((e) => e.state === 'open' && !!e.lockAt);
  const now = useNowTick(1000, ticking);
  const accepting = (event: PredictionEventDto) => event.state === 'open' && predictionLeftMs(event, now, view?.skewMs ?? 0) !== 0;
  const openCount = events.filter(accepting).length;
  const awaitingCount = events.filter((event) => event.state === 'locked').length;
  const hiddenLiveCount = older.filter(accepting).length;
  const archivedLive = older.filter(predictionLive);

  return (
    <div className="pr-feed">
      <header className="pr-intro">
        <div className="pr-intro-text">
          {showTitle && <h2 id="pr-title" className="ew-title">Ставки на события</h2>}
          {view?.enabled && events.length > 0 && (
            <p className="pr-overview">
              <span>Приём открыт <strong>{openCount}</strong></span>
              <span>Ждут итога <strong>{awaitingCount}</strong></span>
            </p>
          )}
          <div className="pr-intro-actions">
            {view?.enabled && view.canManage && (
              <button type="button" className="ew-btn ew-btn-main pr-new" disabled={liveCount >= PREDICTION_MAX_LIVE} onClick={onNew}>
                <Icon name="plus" size={16} />
                Новое событие
              </button>
            )}
            <GameRules game="prediction" />
          </div>
          {view?.enabled && view.canManage && liveCount >= PREDICTION_MAX_LIVE && (
            <p className="wh-hint pr-hint-flat">Уже идут {PREDICTION_MAX_LIVE} события — дождись итога одного из них.</p>
          )}
        </div>
        <div className="pr-host-art" aria-hidden="true">
          <EventHost pose={view?.enabled && openCount > 0 ? 'scan' : view?.enabled && awaitingCount > 0 ? 'watch' : 'rest'} />
        </div>
      </header>
      {!view ? <p className="wh-empty pr-empty">Загружаем события…</p> : !view.enabled ? (
        <p className="wh-empty pr-empty">Игры на этом сервере выключены — событий нет.</p>
      ) : events.length === 0 ? (
        <p className="wh-empty pr-empty">
          {view.canManage ? 'Событий пока нет. Заведи первое: вопрос о матче, споре или стриме — и пусть гуси ставят.' : 'Событий пока нет. Когда их заведут, они появятся здесь.'}
        </p>
      ) : (
        <>
          {archivedLive.length > 0 && (
            <div className="pr-archive-links">
              <p>Продолжаются в архиве</p>
              {archivedLive.map((ev) => (
                <button key={ev.id} type="button" className="ew-btn" onClick={() => revealEvent(ev.id)}>
                  <Icon name="chevron-down" size={14} />
                  {ev.title}
                </button>
              ))}
            </div>
          )}
          {recent.map((ev) => <EventCard key={ev.id} serverId={serverId} ev={ev} now={now} />)}
          {older.length > 0 && (
            <details className="pr-history">
              <summary>
                <span>Ещё события ({older.length}) · Приём открыт: {hiddenLiveCount}</span>
                <Icon name="chevron-down" size={16} />
              </summary>
              {older.map((ev) => <EventCard key={ev.id} serverId={serverId} ev={ev} now={now} />)}
            </details>
          )}
        </>
      )}
    </div>
  );
}

function EventCard({ serverId, ev, now }: { serverId: string; ev: PredictionEventDto; now: number }) {
  const view = useStore((s) => s.predictions[serverId]);
  const meId = useStore((s) => s.user?.id ?? null);
  const inVoice = useStore((s) => !!s.voice && voiceIsHere(s.voice) && s.voice.serverId === serverId);
  const people = useDuelPeople(null);
  const [settling, setSettling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isCreator = !!meId && ev.createdBy === meId;
  const canManage = !!view?.canManage;
  const skew = view?.skewMs ?? 0;
  const left = predictionLeftMs(ev, now, skew);

  const status = {
    open: 'Приём ставок',
    locked: 'Ждём итога',
    settled: 'Итог подведён',
    cancelled: 'Отменено',
  }[ev.state];
  const deadline = ev.state === 'open' ? ev.lockAt : ev.state === 'locked' ? ev.autoCancelAt : ev.settledAt;
  const deadlineDate = dateLabel(deadline);

  async function act(action: 'close' | 'cancel') {
    if (action === 'cancel') {
      const ok = await confirmAction({
        title: 'Отменить событие?',
        body: 'Все ставки вернутся поставившим, итога не будет. Вернуть событие нельзя.',
        tone: 'danger',
        confirmLabel: 'Отменить событие',
        cancelLabel: 'Не отменять',
      });
      if (!ok) return;
    }
    setBusy(true);
    setErr(null);
    try {
      applyReply(serverId, await api.predictionAction(serverId, ev.id, action));
    } catch (e) {
      const reason = (e as Error & { reason?: string })?.reason;
      setErr(action === 'close' && reason === 'forbidden' ? 'Закрыть приём может только создатель события' : failText(e));
    } finally {
      setBusy(false);
    }
  }

  const mine = myEventResult(ev, meId);
  const creatorName = ev.createdBy ? people(ev.createdBy).name : null;
  return (
    <article tabIndex={-1} id={`pr-ev-${ev.id}`} className={`pr-event pr-${ev.state}`}>
      <header className="pr-event-head">
        <div className="pr-event-info">
          <span className="pr-event-status">{status}</span>
          <h3 className="pr-event-title">{ev.title}</h3>
          <span className="pr-event-by">{isCreator ? 'Ведёшь ты' : creatorName ? `Ведёт ${creatorName}` : 'Ведущий удалил аккаунт'}</span>
        </div>
        {(ev.state === 'open' || deadlineDate) && (
          <div className="pr-deadline">
            <Icon name="clock" size={17} />
            <div>
              {ev.state === 'open' ? (
                left !== null && deadline ? (
                  <>
                    <span className="pr-deadline-caption">До закрытия</span>
                    <strong className="pr-clock">{predictionClock(left)}</strong>
                    <time dateTime={deadline}>{deadlineDate}</time>
                  </>
                ) : <span>Закроют вручную</span>
              ) : ev.state === 'locked' ? (
                <>
                  <span className="pr-deadline-caption">Возврат без итога</span>
                  <time dateTime={deadline ?? undefined}>{deadlineDate}</time>
                </>
              ) : <time dateTime={deadline ?? undefined}>{deadlineDate}</time>}
            </div>
          </div>
        )}
      </header>

      {ev.state === 'cancelled' && <p className="pr-note">{cancelReasonText(ev.cancelReason)}</p>}
      {ev.state === 'open' && !settling && (isCreator ? (
        <p className="wh-hint pr-hint-flat pr-context">Ты ведёшь это событие — сам не ставишь, итог подводишь ты.</p>
      ) : !inVoice ? (
        <p className="wh-hint pr-hint-flat pr-context">Ставить можно, сидя в голосе этого сервера.</p>
      ) : null)}
      {ev.state === 'locked' && !settling && (
        <p className="wh-hint pr-hint-flat pr-context">
          {isCreator ? 'Выбери верный вариант на каждый вопрос.' : 'Итог подведёт ведущий.'}
        </p>
      )}
      {ev.state === 'settled' && mine.bets > 0 && (
        <p className={`pr-result${mine.won > 0 ? ' win' : ''}`}>
          {mine.won > 0
            ? `Ты угадал ${mine.hits} из ${mine.bets}: +${mine.won}`
            : mine.refunded >= mine.staked
              ? 'Твои ставки вернулись'
              : 'Не угадал — ставки ушли угадавшим'}
        </p>
      )}

      {!settling && (ev.state === 'open' || ev.state === 'locked') && (isCreator || canManage) && (
        <div className="pr-actions">
          {ev.state === 'open' && isCreator && (
            <button type="button" className="ew-btn" disabled={busy} onClick={() => void act('close')}>
              Закрыть приём
            </button>
          )}
          {ev.state === 'locked' && isCreator && (
            <button type="button" className="ew-btn ew-btn-main" disabled={busy} onClick={() => setSettling(true)}>
              Подвести итог
            </button>
          )}
          <button type="button" className="ew-btn pr-cancel" disabled={busy} onClick={() => void act('cancel')}>
            Отменить
          </button>
        </div>
      )}
      {err && (
        <p className="wh-err" role="alert">
          {err}
        </p>
      )}

      {settling ? (
        <SettleForm serverId={serverId} ev={ev} onDone={() => setSettling(false)} />
      ) : (
        ev.questions.map((q) => (
          <QuestionBlock key={q.id} serverId={serverId} ev={ev} q={q} meId={meId} canBet={ev.state === 'open' && inVoice && !isCreator} />
        ))
      )}

    </article>
  );
}

function QuestionBlock({
  serverId,
  ev,
  q,
  meId,
  canBet,
}: {
  serverId: string;
  ev: PredictionEventDto;
  q: PredictionQuestionDto;
  meId: string | null;
  canBet: boolean;
}) {
  const betMax = useStore((s) => s.predictions[serverId]?.betMax ?? 0);
  const { balance, lossLeft, cap, iconUrl } = useStakeCap(serverId, betMax);
  const mine = myBetOf(q, meId);
  const [pick, setPick] = useState<string | null>(null);
  const [amountRaw, setAmountRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const presets = betPresets(cap, cap);
  const amount = clampBet(Number(amountRaw || (presets[0] ?? 0)), betMax, cap);
  const open = canBet && !mine;
  const betting = useRef(false);
  const done = ev.state === 'settled';
  const coin = <img src={iconUrl || coinDefaultIcon} alt="" className="wh-coin" />;

  // Прикидка своей ставки «если сыграет»: пул варианта без неё самой + она (тот же делёж, что у сервера).
  const myEstimate = useMemo(() => {
    if (!mine || mine.refunded || ev.state === 'settled' || ev.state === 'cancelled') return 0;
    const opts = q.options.map((o) => (o.id === mine.optionId ? { ...o, pool: Math.max(0, o.pool - mine.amount) } : o));
    return predictionEstimate(opts, mine.optionId, mine.amount, ev.feePercent);
  }, [mine, q.options, ev.state, ev.feePercent]);
  const estimate = pick && amount > 0 ? predictionEstimate(q.options, pick, amount, ev.feePercent) : 0;

  async function bet() {
    if (betting.current || !open || !pick || amount < 1) return;
    betting.current = true;
    setBusy(true);
    setErr(null);
    try {
      const body = { questionId: q.id, optionId: pick, amount };
      const r = isMockEconomy() && meId ? mockBet(ev, meId, q.id, pick, amount) : await api.betPrediction(serverId, ev.id, body);
      applyReply(serverId, r);
      setPick(null);
      setAmountRaw('');
    } catch (e) {
      setErr(failText(e));
    } finally {
      betting.current = false;
      setBusy(false);
    }
  }

  const pickedLabel = q.options.find((o) => o.id === pick)?.label;
  const mineLabel = mine ? q.options.find((o) => o.id === mine.optionId)?.label : undefined;
  return (
    <section className="pr-q">
      <div className="pr-q-head">
        <h4 className="pr-q-text">{q.question}</h4>
        <span className="pr-q-pool">
          банк {q.pool}
          {coin}
        </span>
      </div>
      {mine && (
        <p className={`pr-mine${done && !q.void ? (mine.payout && mine.payout > 0 ? ' win' : ' lose') : ''}`}>
          <strong>Твоя ставка {mine.amount}{coin}</strong>{' '}
          на «{mineLabel ?? '—'}»
          {mine.refunded
            ? ' · вернулась'
            : done && !q.void
              ? mine.payout && mine.payout > 0
                ? ` · угадал: +${mine.payout}`
                : ' · не угадал'
              : myEstimate > 0
                ? ` · если сыграет — ~${myEstimate}`
                : ''}
        </p>
      )}
      <div className="poll-opts" role={open ? 'radiogroup' : undefined} aria-label={open ? q.question : undefined}>
        {q.options.map((o) => {
          const share = optionShare(o.pool, q.pool);
          const isMine = mine?.optionId === o.id;
          const right = done && q.winnerOptionId === o.id;
          const wrong = done && isMine && !q.void && q.winnerOptionId !== o.id;
          const sel = pick === o.id;
          const cls = ['poll-opt', 'pr-opt', isMine ? 'mine' : '', sel ? 'sel' : '', right ? 'right' : '', wrong ? 'wrong' : '', open ? '' : 'closed']
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={o.id}
              type="button"
              role={open ? 'radio' : undefined}
              aria-checked={open ? sel : undefined}
              className={cls}
              disabled={!open || busy}
              onClick={() => open && !busy && setPick(sel ? null : o.id)}
            >
              <span className="poll-bar" style={{ width: `${share}%` }} aria-hidden />
              <span className="poll-mark">{right || isMine || sel ? <Icon name="check" size={14} /> : null}</span>
              <span className="poll-text pr-opt-text">
                <span className="pr-opt-label">{o.label}</span>
                <span className="pr-opt-meta">
                  {o.bettors > 0 ? `${o.bettors} чел. · ${o.pool}` : 'пока никто'}
                </span>
              </span>
              <span className="poll-pct">{share}%</span>
            </button>
          );
        })}
      </div>

      {q.void && <p className="pr-note">Вопрос не состоялся — ставки по нему вернулись.</p>}

      {open && (
        <div className="pr-stake">
          <div className="wh-amount">
            {presets.map((v) => (
              <button key={v} type="button" className={`wh-chip${amount === v ? ' sel' : ''}`} disabled={busy || !pick} onClick={() => setAmountRaw(String(v))}>
                {v}
              </button>
            ))}
            <input
              className="wh-amount-input"
              type="number"
              inputMode="numeric"
              min={1}
              max={cap || undefined}
              placeholder="Своя"
              aria-label="Сумма ставки"
              value={amountRaw}
              disabled={busy || !pick}
              onChange={(e) => setAmountRaw(e.target.value)}
            />
          </div>
          <p className="wh-hint pr-hint-flat">
            Ставка окончательная, одна на вопрос. Максимум {betMax}
            {lossLeft !== null && ` · сегодня можно проиграть ещё ${lossLeft}`} · в кошельке {balance}
          </p>
          <div className="pr-stake-footer">
            {pick && amount > 0 && (
              <p className="duel-pot pr-est">
                Если сыграет «{pickedLabel}», выплата <b>~{estimate}</b>{coin}
              </p>
            )}
            <button type="button" className="ew-btn ew-btn-main wh-place" disabled={busy || !pick || amount < 1} onClick={() => void bet()}>
              {!pick ? 'Выбери вариант' : amount > 0 ? `Поставить ${amount}` : 'Не хватает монет'}
            </button>
          </div>
        </div>
      )}
      {err && (
        <p className="wh-err" role="alert">
          {err}
        </p>
      )}
    </section>
  );
}

/** Итог: на каждый вопрос — верный вариант или «не состоялся» (возврат по вопросу). Только создатель, после закрытия приёма. */
function SettleForm({ serverId, ev, onDone }: { serverId: string; ev: PredictionEventDto; onDone: () => void }) {
  const [winners, setWinners] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ready = ev.questions.every((q) => Object.prototype.hasOwnProperty.call(winners, q.id));
  const settling = useRef(false);

  async function settle() {
    if (!ready || settling.current) return;
    settling.current = true;
    setBusy(true);
    setErr(null);
    try {
      applyReply(serverId, await api.settlePrediction(serverId, ev.id, winners));
      onDone();
    } catch (e) {
      setErr(failText(e));
    } finally {
      settling.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="pr-settle">
      {ev.questions.map((q) => (
        <section key={q.id} className="pr-q">
          <span className="pr-q-text">{q.question}</span>
          <div className="wh-amount" role="radiogroup" aria-label={q.question}>
            {q.options.map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={winners[q.id] === o.id}
                disabled={busy}
                className={`wh-chip${winners[q.id] === o.id ? ' sel' : ''}`}
                onClick={() => setWinners((w) => ({ ...w, [q.id]: o.id }))}
              >
                {o.label}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={q.id in winners && winners[q.id] === null}
              disabled={busy}
              className={`wh-chip pr-void${q.id in winners && winners[q.id] === null ? ' sel' : ''}`}
              onClick={() => setWinners((w) => ({ ...w, [q.id]: null }))}
            >
              Не состоялся
            </button>
          </div>
        </section>
      ))}
      <p className="wh-hint pr-hint-flat">«Не состоялся» — ставки по вопросу вернутся. Итог окончательный, деньги разойдутся сразу.</p>
      <div className="pr-actions">
        <button type="button" className="ew-btn" disabled={busy} onClick={onDone}>
          Назад
        </button>
        <button type="button" className="ew-btn ew-btn-main" disabled={busy || !ready} onClick={() => void settle()}>
          Подвести итог
        </button>
      </div>
      {err && (
        <p className="wh-err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

/** Редактор события (`canManage`): заголовок, таймер закрытия или вручную, до 10 вопросов × 2..10 вариантов. */
function PredictionEditor({ serverId, onDone }: { serverId: string; onDone: () => void }) {
  const feePercent = useStore((s) => s.economy[serverId]?.settings?.gamesFeePercent ?? 10);
  const [d, setD] = useState<PredictionDraftState>(() => emptyDraft());
  const [field, setField] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const setQ = (n: number, fn: (q: PredictionDraftState['questions'][number]) => PredictionDraftState['questions'][number]) =>
    setD((x) => ({ ...x, questions: x.questions.map((q, i) => (i === n ? fn(q) : q)) }));
  const bad = (f: string) => (field === f ? ' bad' : '');

  /* Клавиатура телефона (этап 7): APK ужимает WebView на её высоту (`MainActivity.fitAboveKeyboard`), браузер — видимую
     область (`visualViewport`); поле в фокусе после этого может остаться под клавишами. Окно сменило высоту, а поле
     редактора в фокусе вне видимой части — возвращаем его в середину. */
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    let raf = 0;
    const keep = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const a = document.activeElement as HTMLElement | null;
        if (!a || !box.current?.contains(a) || (a.tagName !== 'INPUT' && a.tagName !== 'TEXTAREA')) return;
        const top = vv ? vv.offsetTop : 0;
        const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
        const r = a.getBoundingClientRect();
        if (r.bottom > bottom - 8 || r.top < top) a.scrollIntoView({ block: 'center' });
      });
    };
    window.addEventListener('resize', keep);
    vv?.addEventListener('resize', keep);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', keep);
      vv?.removeEventListener('resize', keep);
    };
  }, []);

  async function submit() {
    const problem = draftProblem(d);
    setField(problem);
    setErr(null);
    if (problem) return;
    setBusy(true);
    try {
      const r = await api.createPrediction(serverId, draftBody(d));
      applyReply(serverId, r);
      onDone();
    } catch (e) {
      const er = e as Error & { field?: string };
      if (er?.field) setField(er.field);
      else setErr(failText(e));
    } finally {
      setBusy(false);
    }
  }

  const fieldText = draftFieldText(field, d);
  return (
    <div className="pr-editor" ref={box}>
      <label className="wh-h" htmlFor="pr-ed-title">
        Событие
      </label>
      <input
        id="pr-ed-title"
        className={`wh-amount-input pr-input${bad('title')}`}
        maxLength={PREDICTION_TITLE_MAX}
        placeholder="Финал турнира, вечерний стрим…"
        value={d.title}
        onChange={(e) => setD((x) => ({ ...x, title: e.target.value }))}
      />

      <h3 className="wh-h">Приём ставок закроется</h3>
      <div className="wh-amount" role="radiogroup" aria-label="Приём ставок закроется">
        {LOCK_CHOICES.map((c) => (
          <button
            key={c.label}
            type="button"
            role="radio"
            aria-checked={d.lockInSec === c.sec}
            className={`wh-chip${d.lockInSec === c.sec ? ' sel' : ''}`}
            onClick={() => setD((x) => ({ ...x, lockInSec: c.sec }))}
          >
            {c.label}
          </button>
        ))}
      </div>
      <p className="wh-hint">{d.lockInSec === null ? 'Закроешь сам кнопкой «Закрыть приём».' : 'Таймер идёт с момента создания; закрыть раньше можно кнопкой.'}</p>

      {d.questions.map((q, n) => (
        <section key={n} className="pr-ed-q">
          <div className="pr-ed-q-head">
            <h3 className="wh-h">Вопрос {n + 1}</h3>
            {d.questions.length > 1 && (
              <button type="button" className="icon-close" title="Убрать вопрос" onClick={() => setD((x) => ({ ...x, questions: x.questions.filter((_, i) => i !== n) }))}>
                <Icon name="trash" size={14} />
              </button>
            )}
          </div>
          <input
            className={`wh-amount-input pr-input${bad(`q${n}`)}`}
            maxLength={PREDICTION_QUESTION_MAX}
            placeholder="Кто победит?"
            aria-label={`Вопрос ${n + 1}`}
            value={q.question}
            onChange={(e) => setQ(n, (x) => ({ ...x, question: e.target.value }))}
          />
          {q.options.map((o, m) => (
            <div key={m} className="pc-opt">
              <input
                className={`wh-amount-input pr-input${bad(`q${n}.o${m}`)}${bad(`q${n}.options`)}`}
                maxLength={PREDICTION_OPTION_MAX}
                placeholder={`Вариант ${m + 1}`}
                aria-label={`Вопрос ${n + 1}, вариант ${m + 1}`}
                value={o}
                onChange={(e) => setQ(n, (x) => ({ ...x, options: x.options.map((v, j) => (j === m ? e.target.value : v)) }))}
              />
              {q.options.length > PREDICTION_MIN_OPTIONS && (
                <button type="button" className="icon-close" title="Убрать вариант" onClick={() => setQ(n, (x) => ({ ...x, options: x.options.filter((_, j) => j !== m) }))}>
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>
          ))}
          {q.options.length < PREDICTION_MAX_OPTIONS && (
            <button type="button" className="link pc-add" onClick={() => setQ(n, (x) => ({ ...x, options: [...x.options, ''] }))}>
              + Вариант
            </button>
          )}
        </section>
      ))}
      {d.questions.length < PREDICTION_MAX_QUESTIONS && (
        <button type="button" className="ew-btn pr-add-q" onClick={() => setD((x) => ({ ...x, questions: [...x.questions, emptyQuestion()] }))}>
          <Icon name="plus" size={16} />
          Ещё вопрос
        </button>
      )}

      <p className="wh-hint pr-hint-flat">
        Ты ведёшь событие: сам не ставишь, итог подводишь ты. Комиссия {feePercent} % — только с проигравших ставок. Нет итога неделю после
        закрытия — ставки вернутся.
      </p>
      {fieldText && (
        <p className="wh-err" role="alert">
          {fieldText}
        </p>
      )}
      {err && (
        <p className="wh-err" role="alert">
          {err}
        </p>
      )}
      <button type="button" className="ew-btn ew-btn-main wh-place" disabled={busy} onClick={() => void submit()}>
        Начать приём ставок
      </button>
    </div>
  );
}
