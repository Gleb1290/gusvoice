import { listeningChoiceText, rememberedGuestDecision, type BotListener } from '../botListeningRules';
import { getGuestBotListeners, GuestApiError, setGuestBotListening } from './guestApi';

type GuestChoices = { get(botId: string): boolean | null; set(botId: string, allowed: boolean): boolean };

export function guestListening({
  view, session, participantSid, choices, signal, onUnconfirmedRevoke,
}: {
  view: HTMLElement;
  session: string;
  participantSid: string;
  choices: GuestChoices;
  signal: AbortSignal;
  onUnconfirmedRevoke: () => void;
}) {
  const status = view.querySelector<HTMLElement>('[role="status"]')!;
  const list = view.querySelector<HTMLUListElement>('ul')!;
  let bots: BotListener[] = [];
  let present = new Set<string>();
  let supported = true;
  let refreshing: Promise<void> | null = null;
  let saving = false;
  let issue = '';
  let storageIssue = '';
  let lastRendered = '';

  function render() {
    if (signal.aborted) return;
    status.textContent = issue || storageIssue;
    view.hidden = bots.length === 0 && !(issue || storageIssue);
    const snapshot = JSON.stringify([bots, [...present], bots.map((bot) => choices.get(bot.id))]);
    if (snapshot === lastRendered) return;
    lastRendered = snapshot;
    const initialFocus = document.activeElement as HTMLElement | null;
    const activeBot = initialFocus?.dataset.bot;
    const activeAction = initialFocus?.dataset.allowed;
    let restoredFocus: HTMLElement | undefined;
    list.replaceChildren(...bots.map((bot) => {
      const local = choices.get(bot.id);
      const row = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = bot.name;
      const state = document.createElement('span');
      state.className = 'guest-bot-choice-state';
      state.textContent = !present.has(bot.id)
        ? 'Бот сейчас не запрашивает доступ'
        : local === false && bot.allowed !== true
        ? 'Вы отказали в этом браузере'
        : local === true && bot.allowed === null
          ? 'Сохранённое разрешение ещё не подтверждено для этого входа'
          : listeningChoiceText(bot.allowed);
      row.append(name, state);

      const actions = document.createElement('div');
      actions.className = 'guest-actions';
      function addButton(label: string, allowed: boolean) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.dataset.bot = bot.id;
        button.dataset.allowed = String(allowed);
        button.setAttribute('aria-label', `${label} для бота «${bot.name}»`);
        button.onclick = () => void save(bot, allowed);
        actions.append(button);
        if (bot.id === activeBot && (activeAction === String(allowed) || !restoredFocus)) restoredFocus = button;
      }
      if (bot.allowed === true || (local === true && bot.allowed === null)) {
        addButton('Отозвать доступ к микрофону', false);
      } else if (present.has(bot.id)) {
        addButton('Да, разрешить доступ к микрофону', true);
        if (bot.allowed === null && local === null) addButton('Не разрешать доступ к микрофону', false);
      }
      row.append(actions);
      return row;
    }));
    restoredFocus?.focus();
  }

  async function load() {
    const current = await getGuestBotListeners(session, signal);
    if (signal.aborted) return;
    const results = await Promise.all(current.map(async (bot) => {
      const remembered = choices.get(bot.id);
      if (bot.allowed === false && remembered === true) choices.set(bot.id, false);
      const desired = rememberedGuestDecision(bot.allowed, remembered);
      if (desired === null || signal.aborted) return { bot, failed: false };
      try {
        await setGuestBotListening(session, bot.id, desired, participantSid, signal);
        return { bot: { ...bot, allowed: desired }, failed: false };
      } catch {
        return { bot, failed: true };
      }
    }));
    if (signal.aborted) return;
    present = new Set(results.map(({ bot }) => bot.id));
    const previousGrants = bots.filter((bot) => !present.has(bot.id) && choices.get(bot.id) === true);
    bots = [...results.map(({ bot }) => bot), ...previousGrants];
    const failed = results.filter((result) => result.failed);
    issue = failed.length ? 'Не удалось применить сохранённый выбор. Попробуем обновить его автоматически.' : '';
    const revokeFailed = failed.some(({ bot }) => bot.allowed === true && choices.get(bot.id) === false);
    if (revokeFailed) onUnconfirmedRevoke();
  }

  function refresh() {
    if (!supported || refreshing || saving || signal.aborted) return;
    refreshing = load().catch((error: unknown) => {
      if (!signal.aborted) {
        if (error instanceof GuestApiError && (error.status === 404 || error.status === 501)) supported = false;
        else issue = 'Не удалось обновить доступ ботов к микрофону.';
      }
    }).finally(() => {
      refreshing = null;
      render();
    });
  }

  async function save(bot: BotListener, allowed: boolean) {
    if (saving || signal.aborted) return;
    saving = true;
    // Убираем сохранённое «да» сразу, чтобы повторный вход его больше не отправил.
    const denyPersisted = allowed || choices.set(bot.id, false);
    await refreshing;
    if (signal.aborted || (allowed && !present.has(bot.id))) {
      saving = false;
      return;
    }
    const previouslyAllowed = bots.some((item) => item.id === bot.id && item.allowed === true);
    try {
      await setGuestBotListening(session, bot.id, allowed, participantSid, signal);
      if (signal.aborted) return;
      const persisted = allowed ? choices.set(bot.id, true) : denyPersisted;
      bots = bots.map((item) => item.id === bot.id ? { ...item, allowed } : item);
      if (!allowed && !present.has(bot.id)) bots = bots.filter((item) => item.id !== bot.id);
      issue = '';
      storageIssue = persisted ? '' : 'Браузер не смог запомнить выбор. Он действует для этого гостевого входа.';
    } catch {
      issue = allowed ? 'Не удалось подтвердить разрешение. Попробуй ещё раз.'
        : 'Не удалось подтвердить отказ. Попробуй ещё раз.';
      if (!allowed && previouslyAllowed && !signal.aborted) onUnconfirmedRevoke();
    } finally {
      saving = false;
      render();
    }
  }

  const storageChanged = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith('gusvoice:guest-bot-choice:')) refresh();
  };
  window.addEventListener('storage', storageChanged, { signal });
  const timer = window.setInterval(refresh, 7500);
  signal.addEventListener('abort', () => window.clearInterval(timer), { once: true });
  refresh();
}
