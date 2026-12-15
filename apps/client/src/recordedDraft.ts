import type { Attachment } from '@gusvoice/shared';
import { newClientId } from './clientId';
import type { VoiceTake } from './voiceRecorder';

type Trim = { from: number; to: number; totalMs: number };
export type RecordedDraft = {
  take: VoiceTake;
  trim: Trim | null;
  once: boolean;
};

type Claim = { token: string; until: number; posting?: true };
type SavedDraft = RecordedDraft & {
  key: string;
  at: string;
  attempt?: { key: string; attachment?: Attachment; claim?: Claim };
};

type ReportProgress = (loaded: number, total: number) => void;

export type RecordedAttempt = {
  key: string;
  signal: AbortSignal;
  attachment?: Attachment;
  beforePost: (attachment: Attachment) => Promise<void>;
  currentAccount: () => boolean;
};

export type SendRecordedVoice = (
  take: VoiceTake,
  opts?: { once?: boolean },
  progress?: ReportProgress,
  attempt?: RecordedAttempt,
) => Promise<void>;

type RecordingEntry = {
  draft: SavedDraft;
  phase: 'preparing' | 'uploading' | 'posting' | 'failed' | null;
  abort?: AbortController;
};
const entries = new Map<string, RecordingEntry | null>();
const listeners = new Set<() => void>();
const durableDrafts = new Map<string, SavedDraft>();
const knownOnDisk = new Set<string>();
const volatileDrafts = new Map<string, SavedDraft>();
const deleting = new Set<string>();
const indexes = new Map<string, ReadonlyMap<string, string>>();
const emptyIndex: ReadonlyMap<string, string> = new Map();
const DB_NAME = 'gv-recorded-drafts';
const STORE = 'drafts';
// Разрешаем явный повтор после падения вкладки. Опоздавшая загрузка обязана ещё владеть захватом перед POST.
const CLAIM_MS = 5 * 60_000;
const WIPE_KEY = 'gv_recorded_draft_wipes';
let database: Promise<IDBDatabase> | undefined;

export function recordingScope(owner: string | null, feed: string | undefined): string | null {
  return owner && feed ? JSON.stringify([owner, feed]) : null;
}

/** Встроенная лента без сессии аккаунта может работать только в памяти до размонтирования. */
export function releaseTemporaryRecording(scope: string): void {
  if (!scope.startsWith('temporary:')) return;
  entries.get(scope)?.abort?.abort();
  entries.delete(scope);
  volatileDrafts.delete(scope);
}

function scopeParts(scope: IDBValidKey): [string, string] | null {
  if (typeof scope !== 'string') return null;
  try {
    const parts: unknown = JSON.parse(scope);
    if (Array.isArray(parts) && parts.length === 2 && parts.every((part) => typeof part === 'string')) {
      return [parts[0], parts[1]];
    }
  } catch { /* Сторонний ключ. */ }
  return null;
}

function openDatabase(): Promise<IDBDatabase> {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    let expired = false;
    const fail = (error: Error) => {
      expired = true;
      clearTimeout(timer);
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error('Хранилище записей не отвечает')), 1500);
    request.onupgradeneeded = (event) => {
      const store = event.oldVersion === 0
        ? request.result.createObjectStore(STORE)
        : request.transaction!.objectStore(STORE);
      store.createIndex('at', 'at');
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      if (expired) {
        request.result.close();
        return;
      }
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => fail(request.error ?? new Error('Не удалось открыть хранилище записей'));
    request.onblocked = () => fail(new Error('Хранилище записей занято другой вкладкой'));
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  }));
}

function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Не удалось изменить запись на устройстве'));
  });
}

/** Чтение и условное изменение одной строки сериализуются между вкладками. */
async function editDraft(
  scope: string,
  change: (stored: SavedDraft | null) => SavedDraft | null,
): Promise<SavedDraft | null> {
  if (scope.startsWith('temporary:') || typeof indexedDB === 'undefined') {
    const draft = change(volatileDrafts.get(scope) ?? null);
    if (draft) volatileDrafts.set(scope, draft);
    else volatileDrafts.delete(scope);
    return draft;
  }
  const db = await openDatabase();
  const tx = db.transaction(STORE, 'readwrite');
  const done = complete(tx);
  const store = tx.objectStore(STORE);
  const read = store.get(scope) as IDBRequest<SavedDraft | undefined>;
  let result: SavedDraft | null = null;
  let failure: unknown;
  read.onsuccess = () => {
    try {
      const stored = read.result ?? null;
      result = change(stored);
      if (result === stored) return;
      if (result) store.put(result, scope);
      else store.delete(scope);
    } catch (error) {
      failure = error;
      tx.abort();
    }
  };
  await done.catch((error: unknown) => { throw failure ?? error; });
  if (result) {
    knownOnDisk.add(scope);
    durableDrafts.set(scope, result);
  } else durableDrafts.delete(scope);
  return result;
}

function notify(): void {
  for (const listener of listeners) listener();
}

function indexDraft(scope: string, at: string | undefined): void {
  const parts = scopeParts(scope);
  if (!parts) return;
  const [owner, feed] = parts;
  const previous = recordedDraftKeys(owner);
  if (previous.get(feed) === at) return;
  const next = new Map(previous);
  if (at) next.set(feed, at);
  else next.delete(feed);
  indexes.set(owner, next);
}

function update(scope: string, entry: RecordingEntry | null): void {
  entries.set(scope, entry);
  indexDraft(scope, entry?.draft.at);
  notify();
}

export function subscribeRecordedDraft(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function recordedDraftKeys(owner: string | null): ReadonlyMap<string, string> {
  return (owner && indexes.get(owner)) || emptyIndex;
}

/** Индекс времени читается без загрузки файлов. */
export async function loadRecordedDraftKeys(owner: string | null): Promise<void> {
  initWipeChannel();
  if (!owner || typeof indexedDB === 'undefined') return;
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE, 'readonly');
    const done = complete(tx);
    const cursor = tx.objectStore(STORE).index('at').openKeyCursor();
    const next = new Map<string, string>();
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      const parts = scopeParts(item.primaryKey);
      if (parts?.[0] === owner && typeof item.key === 'string') next.set(parts[1], item.key);
      item.continue();
    };
    await done;
    for (const [scope, entry] of entries) {
      const parts = scopeParts(scope);
      if (parts?.[0] !== owner) continue;
      if (entry && !knownOnDisk.has(scope)) next.set(parts[1], entry.draft.at);
    }
    indexes.set(owner, next);
    notify();
  } catch { /* Оставляем видимые черновики вкладки. */ }
}

export function recordedDraft(scope: string | null): RecordingEntry | null {
  return scope ? entries.get(scope) ?? null : null;
}

export function recordedDraftIsDurable(scope: string): boolean {
  const draft = recordedDraft(scope)?.draft;
  return !!draft && durableDrafts.get(scope) === draft;
}

export async function loadRecordedDraft(scope: string): Promise<RecordingEntry | null> {
  initWipeChannel();
  if (scope.startsWith('temporary:') || entries.has(scope) || typeof indexedDB === 'undefined') return recordedDraft(scope);
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE, 'readonly');
    const done = complete(tx);
    const request = tx.objectStore(STORE).get(scope) as IDBRequest<SavedDraft | undefined>;
    await done;
    const draft = request.result;
    if (entries.has(scope) || !draft) return recordedDraft(scope);
    knownOnDisk.add(scope);
    durableDrafts.set(scope, draft);
    const loaded: RecordingEntry = { draft, phase: draft.attempt ? 'failed' : null };
    update(scope, loaded);
    return loaded;
  } catch {
    return recordedDraft(scope);
  }
}

function changedDraft(): Error {
  return new Error('Запись уже удалена или заменена в другой вкладке');
}

export function saveRecordedPreview(scope: string, draft: RecordedDraft, key = newClientId): void {
  initWipeChannel();
  const entry = recordedDraft(scope);
  const previous = entry?.draft;
  if (deleting.has(scope) || (previous?.attempt && (entry?.phase !== 'failed' || previous.attempt.attachment))) return;
  if (!previous) knownOnDisk.delete(scope);
  const next: SavedDraft = { ...draft, key: previous?.key ?? key(), at: previous?.at ?? new Date().toISOString(), attempt: previous?.attempt };
  update(scope, { draft: next, phase: entry?.phase ?? null });
  void editDraft(scope, (stored) => {
    if (recordedDraft(scope)?.draft.key !== next.key || deleting.has(scope)) return stored;
    if (stored) {
      const attempt = stored.attempt;
      if (stored.key !== next.key || attempt?.attachment || (attempt?.claim && attempt.claim.until > Date.now())) return stored;
      return next.attempt === attempt || !attempt ? next : { ...next, attempt };
    }
    // Если файл этого предпросмотра уже лежал на диске, его отсутствие означает удаление другой вкладкой.
    return knownOnDisk.has(scope) ? stored : next;
  }).catch(() => { /* Черновик остаётся в памяти вкладки. */ });
}

/** Подтверждение удаления означает, что транзакция действительно завершилась. */
export async function dropRecordedDraft(scope: string, key: string): Promise<void> {
  const entry = recordedDraft(scope);
  if (entry?.draft.key !== key || deleting.has(scope)) throw changedDraft();
  if (entry.phase === 'posting') throw new Error('Запись уже отправляется');
  deleting.add(scope);
  entry.abort?.abort();
  try {
    await editDraft(scope, (stored) => {
      if (!stored) return null;
      if (stored.key !== key) throw changedDraft();
      const claim = stored.attempt?.claim;
      if (claim?.posting && claim.until > Date.now() && claim.token !== entry.draft.attempt?.claim?.token) {
        throw new Error('Запись уже отправляется');
      }
      return null;
    });
    if (recordedDraft(scope)?.draft.key === key) update(scope, null);
  } finally {
    deleting.delete(scope);
  }
}

function clearOwnerMemory(ownerMatches: (owner: string) => boolean): void {
  for (const [scope, entry] of entries) {
    const parts = scopeParts(scope);
    if (!parts || !ownerMatches(parts[0])) continue;
    entry?.abort?.abort();
    entries.set(scope, null);
    durableDrafts.delete(scope);
    volatileDrafts.delete(scope);
  }
  for (const owner of indexes.keys()) {
    if (ownerMatches(owner)) indexes.delete(owner);
  }
  notify();
}

type DraftWipe = { owner: string } | { prefix: string };

function validWipe(value: unknown): value is DraftWipe {
  if (!value || typeof value !== 'object') return false;
  if ('owner' in value) return typeof value.owner === 'string' && value.owner.length > 0;
  return 'prefix' in value && typeof value.prefix === 'string' && value.prefix.length > 0;
}

function ownerMatches(wipe: DraftWipe, owner: string): boolean {
  return 'owner' in wipe ? owner === wipe.owner : owner.startsWith(wipe.prefix);
}

let wipeChannel: BroadcastChannel | undefined;
function initWipeChannel(): void {
  if (wipeChannel || typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    wipeChannel = new BroadcastChannel(DB_NAME);
    wipeChannel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (validWipe(data)) clearOwnerMemory((owner) => ownerMatches(data, owner));
    };
  } catch { /* При недоступном канале перед POST всё равно проверяется строка IndexedDB. */ }
}

function pendingWipes(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(WIPE_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function updateWipes(wipe: DraftWipe, pending: boolean): void {
  try {
    const key = JSON.stringify(wipe);
    const list = pendingWipes().filter((item) => item !== key);
    if (pending) list.push(key);
    if (list.length) localStorage.setItem(WIPE_KEY, JSON.stringify(list));
    else localStorage.removeItem(WIPE_KEY);
  } catch { /* Без localStorage остаётся немедленная транзакция. */ }
}

export async function finishRecordedDraftWipes(alreadyRequested: readonly string[]): Promise<void> {
  for (const raw of pendingWipes()) {
    let wipe: DraftWipe;
    try {
      wipe = JSON.parse(raw) as DraftWipe;
    } catch { continue; }
    if (validWipe(wipe) && !alreadyRequested.includes('owner' in wipe ? wipe.owner : wipe.prefix)) {
      await wipeRecordedDrafts(wipe);
    }
  }
}

export async function wipeRecordedDrafts(wipe: DraftWipe): Promise<boolean> {
  updateWipes(wipe, true);
  const success = await deleteRecordedDrafts(wipe);
  if (success) updateWipes(wipe, false);
  return success;
}

async function deleteRecordedDrafts(wipe: DraftWipe): Promise<boolean> {
  initWipeChannel();
  clearOwnerMemory((owner) => ownerMatches(wipe, owner));
  try { wipeChannel?.postMessage(wipe); } catch { /* Стирание продолжается в IndexedDB. */ }
  if (typeof indexedDB === 'undefined') return true;
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE, 'readwrite');
    const done = complete(tx);
    const store = tx.objectStore(STORE);
    const cursor = store.openKeyCursor();
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      const parts = scopeParts(item.primaryKey);
      if (parts && ownerMatches(wipe, parts[0])) store.delete(item.primaryKey);
      item.continue();
    };
    await done;
    return true;
  } catch {
    return false;
  }
}

// Старые серверы ЛС сообщают об этом отказе HTTP 400 с текстом, без машинного кода.
function rejectedAttachment(error: unknown): boolean {
  const response = error as { status?: number; message?: string } | null;
  return response?.status === 400 && response.message === 'вложение уже отправлено или не найдено';
}

/** Только явный повтор. Ключ и подтверждённое вложение сохраняются до первого POST. */
export async function sendRecordedDraft(
  scope: string,
  initial: RecordedDraft,
  key: () => string,
  send: SendRecordedVoice,
  currentAccount: () => boolean,
  trimTake: (take: VoiceTake, trim: Trim) => Promise<VoiceTake | null>,
  progress: { start: (key: string, file: File) => void; bytes: (key: string, loaded: number, total: number) => void; end: (key: string) => void },
): Promise<void> {
  initWipeChannel();
  const existing = recordedDraft(scope);
  if (deleting.has(scope) || (existing?.phase && existing.phase !== 'failed')) throw new Error('Запись уже отправляется');
  if (!existing?.draft.attempt) saveRecordedPreview(scope, initial, key);
  let draft = recordedDraft(scope)!.draft;
  const abort = new AbortController();
  const token = newClientId();
  const isCurrent = () => recordedDraft(scope)?.abort === abort;
  const checkDestination = () => {
    abort.signal.throwIfAborted();
    if (!isCurrent()) throw changedDraft();
    if (!currentAccount()) throw new Error('Аккаунт записи сменился');
  };
  update(scope, { draft, phase: 'preparing', abort });
  let confirmationTimer: ReturnType<typeof setTimeout> | undefined;
  let posting = false;
  let claimed = false;
  try {
    draft = (await editDraft(scope, (stored) => {
      checkDestination();
      if (!stored || stored.key !== draft.key) throw changedDraft();
      const claim = stored.attempt?.claim;
      if (claim && claim.until > Date.now()) throw new Error('Запись уже отправляется в другой вкладке');
      return { ...stored, attempt: { ...stored.attempt, key: stored.key, claim: { token, until: Date.now() + CLAIM_MS } } };
    }))!;
    claimed = true;
    checkDestination();
    const attachment = draft.attempt?.attachment;
    let take = draft.take;
    if (!attachment && draft.trim) {
      const cut = await trimTake(take, draft.trim);
      if (!cut) throw new Error('Не удалось обрезать запись');
      take = cut;
    }
    checkDestination();
    update(scope, { draft, phase: attachment ? 'preparing' : 'uploading', abort });
    if (!attachment) progress.start(draft.key, take.file);
    let confirmationExpired!: (error: Error) => void;
    const confirmation = new Promise<never>((_, reject) => { confirmationExpired = reject; });
    const request = send(
      take,
      draft.once ? { once: true } : undefined,
      (loaded, total) => {
        if (isCurrent() && !abort.signal.aborted && !posting) progress.bytes(draft.key, loaded, total);
      },
      {
        key: draft.key,
        signal: abort.signal,
        attachment,
        currentAccount,
        beforePost: async (uploaded) => {
          checkDestination();
          draft = (await editDraft(scope, (stored) => {
            checkDestination();
            if (stored?.attempt?.claim?.token !== token) throw changedDraft();
            return { ...stored, attempt: {
              key: stored.key,
              attachment: stored.attempt.attachment ?? uploaded,
              claim: { token, until: Date.now() + CLAIM_MS, posting: true },
            } };
          }))!;
          checkDestination();
          posting = true;
          update(scope, { draft, phase: 'posting', abort });
          confirmationTimer = setTimeout(() => confirmationExpired(new Error('Сервер не подтвердил отправку записи')), 30_000);
        },
      },
    );
    await Promise.race([request, confirmation]);
    checkDestination();
    await editDraft(scope, (stored) => stored?.attempt?.claim?.token === token ? null : stored);
    if (isCurrent()) update(scope, null);
  } catch (error) {
    if (claimed) {
      try {
        const released = await editDraft(scope, (stored) => {
          if (stored?.attempt?.claim?.token !== token) return stored;
          return { ...stored, attempt: {
            key: stored.key,
            attachment: posting && rejectedAttachment(error) ? undefined : stored.attempt.attachment,
          } };
        });
        if (released?.key === draft.key) draft = released;
      } catch { /* Точный параметр повтора остаётся на диске вместе с ограниченным по времени захватом. */ }
    }
    if (isCurrent()) update(scope, { draft, phase: 'failed' });
    throw error;
  } finally {
    clearTimeout(confirmationTimer);
    progress.end(draft.key);
  }
}
