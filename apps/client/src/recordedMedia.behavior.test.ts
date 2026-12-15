import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import type { Attachment } from '@gusvoice/shared';
import { pickSendTarget } from './components/MediaPickViewer';
import type { GalleryItem } from './nativeMedia';
import { convCacheKey } from './convCacheRules';
import { recordedDraft, recordingScope, sendRecordedDraft, type RecordedDraft, type SendRecordedVoice } from './recordedDraft';
import { createVoiceHoldController } from './voiceHoldController';

const file = new File(['recorded'], 'voice.webm', { type: 'audio/webm' });
const take = { file, durationMs: 42_000, waveform: [12, 88] };
const trim = { from: 0.1, to: 0.9, totalMs: take.durationMs };
const draft: RecordedDraft = { take, trim, once: true };
const attachment: Attachment = { id: 'media', url: '', name: file.name, size: file.size, contentType: file.type };
const noop = () => {};
const progress = { start: noop, bytes: noop, end: noop };
const cutTake = { ...take, file: new File(['trimmed'], file.name), durationMs: 33_600 };
const target = (room: string, owner = 'member') => recordingScope(`home|${owner}`, room)!;

it('после обрыва загрузки остаются исходный файл, обрезка и одноразовый режим', async () => {
  const scope = target('cancelled-upload');
  let uploads = 0;
  let posts = 0;
  const send: SendRecordedVoice = async (value, options, _progress, attempt) => {
    assert.ok(attempt);
    assert.equal(value.file, cutTake.file);
    assert.equal(options?.once, true);
    assert.equal(attempt.key, 'original-send');
    uploads++;
    if (uploads === 1) {
      recordedDraft(scope)?.abort?.abort();
      attempt.signal.throwIfAborted();
    }
    await attempt.beforePost(attachment);
    posts++;
  };
  const submit = () => sendRecordedDraft(scope, draft, () => 'original-send', send, () => true, async () => cutTake, progress);
  await assert.rejects(submit, { name: 'AbortError' });
  assert.equal(posts, 0);
  assert.equal(recordedDraft(scope)?.draft.take.file, file);
  assert.deepEqual(recordedDraft(scope)?.draft.trim, trim);
  assert.equal(recordedDraft(scope)?.draft.once, true);
  await submit();
  assert.equal(uploads, 2);
  assert.equal(posts, 1);
  assert.equal(recordedDraft(scope), null);
});

it('потерянный ответ проверяется вручную тем же запросом и без повторной загрузки', async () => {
  const scope = target('lost-reply');
  const stored = new Map<string, Attachment>();
  let uploads = 0;
  let requests = 0;
  let generated = 0;
  let trims = 0;
  const send: SendRecordedVoice = async (_value, options, _progress, attempt) => {
    assert.ok(attempt);
    const uploaded = attempt.attachment ?? { ...attachment, id: 'media-' + ++uploads };
    await attempt.beforePost(uploaded);
    requests++;
    assert.equal(options?.once, true);
    const prior = stored.get(attempt.key);
    if (prior) {
      assert.deepEqual(uploaded, prior);
      return;
    }
    stored.set(attempt.key, uploaded);
    throw new Error('ответ потерян после записи сообщения');
  };
  const submit = (value: RecordedDraft) => sendRecordedDraft(scope, value, () => 'send-' + ++generated, send, () => true,
    async () => { trims++; return cutTake; }, progress);
  await assert.rejects(submit(draft), /ответ потерян/);
  assert.equal(requests, 1);
  assert.equal(recordedDraft(scope)?.phase, 'failed');
  assert.equal(recordedDraft(scope)?.draft.take.file, file);
  assert.equal(recordedDraft(target('other-room')), null);
  assert.equal(recordedDraft(target('lost-reply', 'other-user')), null);
  await submit({ ...draft, trim: null, once: false });
  assert.deepEqual([requests, uploads, generated, trims, stored.size], [2, 1, 1, 1, 1]);
  assert.equal(recordedDraft(scope), null);
});

it('после смены аккаунта завершённая загрузка не переходит к отправке сообщения', async () => {
  const scope = target('change-account');
  let current = true;
  let posts = 0;
  await assert.rejects(sendRecordedDraft(scope, draft, () => 'send', async (_value, _opts, _progress, attempt) => {
    assert.ok(attempt);
    current = false;
    await attempt.beforePost(attachment);
    posts++;
  }, () => current, async () => cutTake, progress), /Аккаунт записи сменился/);
  assert.equal(posts, 0);
  assert.equal(recordedDraft(scope)?.draft.take.file, file);
});

it('предпросмотр остаётся во время отправки и после ошибки, а подтверждение освобождает его', async () => {
  let reject!: (error: Error) => void;
  let calls = 0;
  const released: string[] = [];
  const voice = createVoiceHoldController({
    openMic: async () => { throw new Error('готовая запись не открывает микрофон'); },
    send: () => ++calls === 1 ? new Promise<void>((_, fail) => { reject = fail; }) : Promise.resolve(),
    previewUrl: () => 'blob:recorded',
    releasePreviewUrl: (url) => released.push(url),
    toast: noop, toastError: noop, now: () => 0, wallNow: () => 0, maxMs: 120_000, onChange: noop,
  });
  assert.equal(voice.restorePreview(take), true);
  const first = voice.sendPreview();
  assert.equal(voice.getState().preview?.url, 'blob:recorded');
  await voice.sendPreview();
  assert.equal(calls, 1);
  reject(new Error('сеть недоступна'));
  await first;
  assert.equal(voice.getState().preview?.take, take);
  assert.deepEqual(released, []);
  await voice.sendPreview();
  assert.equal(voice.getState().preview, null);
  assert.deepEqual(released, ['blob:recorded']);
});

function photo(id: string): GalleryItem {
  return { id, kind: 'image', mime: 'image/jpeg', size: 10, width: 10, height: 10, durationMs: 0, added: 0, name: id + '.jpg', rot: 0 };
}

it('без выбора отправляется открытое фото, с выбором — его видимый состав в порядке отметок', () => {
  const first = photo('A'), open = photo('B'), last = photo('C');
  for (const [chosen, ids, label] of [
    [[], ['B'], 'Отправить это фото'],
    [[first], ['A'], 'Отправить выбранные · 1'],
    [[last, first], ['C', 'A'], 'Отправить выбранные · 2'],
  ] as const) {
    const target = pickSendTarget({ kind: 'gallery', item: open }, chosen);
    assert.equal(target.kind, 'gallery');
    assert.deepEqual(target.items.map((item) => item.id), ids);
    assert.equal(target.label, label);
  }
  const captured = pickSendTarget({ kind: 'file', file, url: 'blob:camera', video: true }, [first]);
  assert.equal(captured.kind, 'file');
  assert.equal(captured.entry.file, file);
  assert.equal(captured.label, 'Отправить это видео');
});

type DraftModule = typeof import('./recordedDraft');
type Saved = NonNullable<ReturnType<DraftModule['recordedDraft']>>['draft'];
function indexedDrafts(t: TestContext) {
  type Request<T> = { result?: T; onsuccess?: () => void };
  type Cursor = { key: string; primaryKey: string; continue: () => void };
  type Operation = (snapshot: Map<string, Saved>) => void;
  let rows = new Map<string, Saved>();
  let tail = Promise.resolve();
  let rejectNextDelete = false;
  const db = {
    transaction() {
      const queued: Operation[] = [];
      let aborted = false;
      let deleting = false;
      const cursor = (byTime: boolean) => {
        const request: Request<Cursor | null> = {};
        queued.push((snapshot) => {
          const keys = [...snapshot.keys()];
          const visit = (offset: number) => {
            const primaryKey = keys[offset];
            request.result = primaryKey === undefined ? null : {
              primaryKey,
              key: byTime ? snapshot.get(primaryKey)!.at : primaryKey,
              continue: () => queued.push(() => visit(offset + 1)),
            };
            request.onsuccess?.();
          };
          visit(0);
        });
        return request;
      };
      const store = {
        get(key: string) {
          const request: Request<Saved> = {};
          queued.push((snapshot) => {
            const row = snapshot.get(key);
            // У вкладок свои копии состояния попытки, как при чтении из IndexedDB.
            request.result = row && { ...row, attempt: row.attempt && { ...row.attempt } };
            request.onsuccess?.();
          });
          return request;
        },
        put: (row: Saved, key: string) => queued.push((snapshot) => { snapshot.set(key, row); }),
        delete: (key: string) => queued.push((snapshot) => {
          deleting = true;
          snapshot.delete(key);
        }),
        openKeyCursor: () => cursor(false),
        index: () => ({ openKeyCursor: () => cursor(true) }),
      };
      const tx = {
        objectStore: () => store,
        abort: () => { aborted = true; },
        oncomplete: () => {},
        onabort: () => {},
      };
      tail = tail.then(() => {
        const snapshot = new Map(rows);
        while (!aborted && queued.length) queued.shift()!(snapshot);
        if (deleting && rejectNextDelete) {
          rejectNextDelete = false;
          aborted = true;
        }
        if (aborted) tx.onabort();
        else {
          rows = snapshot;
          tx.oncomplete();
        }
      });
      return tx;
    },
  };
  const old = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {
    open: () => {
      const request: Request<typeof db> = { result: db };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'indexedDB', old);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  });
  return { rejectDelete: () => { rejectNextDelete = true; } };
}
let tabNumber = 0;
async function tab(): Promise<DraftModule> {
  const url = new URL('./recordedDraft.ts', import.meta.url);
  url.searchParams.set('tab', String(++tabNumber));
  return import(url.href);
}
function latch() {
  let open!: () => void;
  const waiting = new Promise<void>((resolve) => { open = resolve; });
  return { waiting, open };
}
async function submit(client: DraftModule, scope: string, send: SendRecordedVoice) {
  return client.sendRecordedDraft(scope, draft, () => 'client-id', send, () => true, async () => cutTake, progress);
}
it('две вкладки закрепляют одну загрузку и повторяют то же сообщение даже после потери подтверждения', async (t) => {
  indexedDrafts(t);
  const a = await tab();
  const b = await tab();
  assert.notStrictEqual(a.recordedDraft, b.recordedDraft);
  const scope = target('same-message');
  const uploading = latch();
  const finishUpload = latch();
  const requests: { key: string; id: string | undefined }[] = [];
  let uploads = 0;
  a.saveRecordedPreview(scope, draft, () => 'id-on-preview');
  assert.equal((await b.loadRecordedDraft(scope))?.draft.key, 'id-on-preview');
  const send: SendRecordedVoice = async (_value, opts, _progress, attempt) => {
    assert.ok(attempt);
    assert.equal(opts?.once, true);
    let uploaded = attempt.attachment;
    if (!uploaded) {
      uploads++;
      uploading.open();
      await finishUpload.waiting;
      uploaded = attachment;
    }
    await attempt.beforePost(uploaded);
    requests.push({ key: attempt.key, id: uploaded.id });
    if (requests.length === 1) throw new Error('ответ потерян после записи сообщения');
  };
  const first = assert.rejects(submit(a, scope, send), /ответ потерян/);
  await uploading.waiting;
  await assert.rejects(submit(b, scope, send), /отправляется в другой вкладке/);
  finishUpload.open();
  await first;
  await submit(b, scope, send);
  assert.equal(uploads, 1);
  assert.deepEqual(requests, [{ key: 'id-on-preview', id: 'media' }, { key: 'id-on-preview', id: 'media' }]);
  await assert.rejects(submit(a, scope, send), /запись уже удалена/i);
  assert.equal(requests.length, 2);
});
for (const separateTab of [false, true]) {
  const title = separateTab
    ? 'удаление из другой вкладки блокирует POST и повторное создание черновика'
    : 'удаление после возврата в беседу отменяет её прежнюю загрузку до POST';
  it(title, async (t) => {
    indexedDrafts(t);
    const sender = await tab();
    const viewer = separateTab ? await tab() : sender;
    const scope = target('discard-during-upload');
    const uploading = latch();
    const finishUpload = latch();
    let posts = 0;
    sender.saveRecordedPreview(scope, draft);
    const saved = await viewer.loadRecordedDraft(scope);
    assert.ok(saved);
    const send: SendRecordedVoice = async (_value, _opts, _progress, attempt) => {
      assert.ok(attempt);
      uploading.open();
      await finishUpload.waiting;
      await attempt.beforePost(attachment);
      posts++;
    };
    const result = assert.rejects(submit(sender, scope, send), separateTab ? /запись уже удалена/i : { name: 'AbortError' });
    await uploading.waiting;
    await viewer.dropRecordedDraft(scope, saved.draft.key);
    finishUpload.open();
    await result;
    if (separateTab) {
      sender.saveRecordedPreview(scope, { ...draft, once: false });
      await assert.rejects(submit(sender, scope, send), /запись уже удалена/i);
      await assert.rejects(submit(sender, scope, send), /запись уже удалена/i);
    }
    assert.equal(posts, 0);
    assert.equal(await (await tab()).loadRecordedDraft(scope), null);
  });
}

it('отказ удаления на коммите оставляет черновик, а подтверждённое удаление не даёт ему вернуться', async (t) => {
  const db = indexedDrafts(t);
  const client = await tab();
  const scope = target('delete-transaction');
  client.saveRecordedPreview(scope, draft);
  const saved = await (await tab()).loadRecordedDraft(scope);
  assert.ok(saved);
  db.rejectDelete();
  await assert.rejects(client.dropRecordedDraft(scope, saved.draft.key), /не удалось изменить/i);
  assert.equal(client.recordedDraft(scope)?.draft.key, saved.draft.key);
  assert.ok(await (await tab()).loadRecordedDraft(scope));
  await client.dropRecordedDraft(scope, saved.draft.key);
  assert.equal(await (await tab()).loadRecordedDraft(scope), null);
});

it('отказ по удалённому вложению разрешает перезагрузить файл с прежним ключом', async (t) => {
  indexedDrafts(t);
  const client = await tab();
  const nextTab = await tab();
  const scope = target('expired-attachment');
  const attached: string[] = [];
  const keys: string[] = [];
  let uploads = 0;
  const send: SendRecordedVoice = async (value, _opts, _progress, attempt) => {
    assert.ok(attempt);
    const uploaded = attempt.attachment ?? { ...attachment, id: String(++uploads) };
    if (!attempt.attachment) assert.equal(value.file, cutTake.file);
    await attempt.beforePost(uploaded);
    keys.push(attempt.key);
    attached.push(uploaded.id!);
    if (attached.length === 1) throw new Error('ответ потерян');
    if (attached.length === 2) throw Object.assign(new Error('вложение уже отправлено или не найдено'), { status: 400 });
  };
  await assert.rejects(submit(client, scope, send), /ответ потерян/);
  await assert.rejects(submit(client, scope, send), /вложение уже отправлено или не найдено/);
  assert.equal((await nextTab.loadRecordedDraft(scope))?.draft.attempt?.attachment, undefined);
  await submit(nextTab, scope, send);
  assert.deepEqual(attached, ['1', '1', '2']);
  assert.deepEqual(keys, ['client-id', 'client-id', 'client-id']);
});

it('одинаковая беседа изолирована по аккаунту и инстансу, очистка владельца отменяет его загрузку', async (t) => {
  indexedDrafts(t);
  const client = await tab();
  const home = convCacheKey({ federationInstanceId: ' HOME ' }, 'https://unused', 'u');
  const neighbor = convCacheKey(null, 'HTTPS://OTHER/', 'u');
  const anotherUser = convCacheKey({ federationInstanceId: 'HOME' }, '', 'v');
  const personal = recordingScope(home, 'shared-group')!;
  const foreign = recordingScope(neighbor, 'shared-group')!;
  const another = recordingScope(anotherUser, 'shared-group')!;
  assert.equal(home, 'home|u');
  assert.equal(neighbor, 'https://other|u');
  for (const scope of [personal, foreign, another]) client.saveRecordedPreview(scope, draft);
  const reloaded = await tab();
  await reloaded.loadRecordedDraftKeys(home);
  assert.deepEqual([...reloaded.recordedDraftKeys(home).keys()], ['shared-group']);
  assert.equal(reloaded.recordedDraftKeys(neighbor).size, 0);
  const uploading = latch();
  const finishUpload = latch();
  let posts = 0;
  const result = assert.rejects(submit(client, personal, async (_value, _opts, _progress, attempt) => {
    assert.ok(attempt);
    uploading.open();
    await finishUpload.waiting;
    assert.equal(attempt.signal.aborted, true);
    await attempt.beforePost(attachment);
    posts++;
  }), { name: 'AbortError' });
  await uploading.waiting;
  assert.equal(await client.wipeRecordedDrafts({ owner: home }), true);
  finishUpload.open();
  await result;
  assert.equal(posts, 0);
  assert.equal(client.recordedDraftKeys(home).size, 0);
  assert.equal(await reloaded.loadRecordedDraft(personal), null);
  assert.ok(await reloaded.loadRecordedDraft(foreign));
  assert.ok(await reloaded.loadRecordedDraft(another));

  assert.equal(await client.wipeRecordedDrafts({ prefix: 'home|' }), true);
  const after = await tab();
  assert.equal(await after.loadRecordedDraft(another), null);
  assert.ok(await after.loadRecordedDraft(foreign));
});
