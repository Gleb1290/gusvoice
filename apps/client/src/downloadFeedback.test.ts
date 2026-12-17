import assert from 'node:assert/strict';
import { afterEach, it } from 'node:test';
import { beginDownloadNotice } from './downloadFeedback';
import {
  addDownload, beginNativeSave, downloadsSnapshot, finishNativeSave, nativeSaveAcknowledged,
  nativeSavePending, noteSavedFile, patchDownload, removeDownload, waitForNativeSave,
} from './downloadList';
import { useToasts } from './toast';
import { postcardExporter, type CardFeedback } from './yearReview/postcard';

const notices = () => useToasts.getState().toasts;
afterEach(() => {
  useToasts.setState({ toasts: [] });
  for (const entry of downloadsSnapshot()) removeDownload(entry.id);
});

it('показывает имя ещё до первого байта и не выдумывает проценты без размера', () => {
  const transfer = beginDownloadNotice('Карта.png');
  assert.equal(notices()[0]?.subtitle, 'Карта.png');
  assert.equal(notices()[0]?.sticky, true);
  transfer.progress(1024, 0);
  assert.equal(notices()[0]?.percent, null);
});

it('у одного скачивания одна карточка, полная загрузка ещё не означает запись на диск', () => {
  const transfer = beginDownloadNotice('Архив.zip');
  const id = notices()[0]?.id;
  for (const [loaded, expected] of [[0, 0], [1, 33], [3, 100], [4, 100]]) {
    transfer.progress(loaded, 3);
    assert.equal(notices()[0]?.percent, expected);
    assert.equal(notices()[0]?.type, 'info');
  }
  transfer.stage('Выберите папку');
  assert.equal(notices()[0]?.percent, null);
  assert.equal(notices()[0]?.sticky, true);
  transfer.finish('Файл передан браузеру');
  assert.deepEqual(notices().map((t) => [t.id, t.type, t.title, t.sticky, t.percent]),
    [[id, 'info', 'Файл передан браузеру', false, undefined]]);
});

it('запоздавшие события отменённого запроса не затрагивают повтор с тем же именем', () => {
  const old = beginDownloadNotice('Фото.jpg');
  old.finish('Отменено');
  const next = beginDownloadNotice('Фото.jpg');
  next.progress(1, 2);
  old.progress(2, 2);
  old.finish('Сохранено', 'success');
  old.dismiss();
  assert.equal(notices()[0]?.title, 'Отменено');
  assert.equal(notices()[1]?.percent, 50);
  next.dismiss();
  assert.equal(notices().length, 1);
});

it('скрытое уведомление не возвращается с каждым пакетом данных', () => {
  const transfer = beginDownloadNotice('Фото.jpg');
  useToasts.getState().dismiss(notices()[0]!.id);
  transfer.progress(1, 2);
  transfer.stage('Запись');
  assert.equal(notices().length, 0);
});

it('два одновременных файла ждут каждый своё подтверждение Windows после выбора папки', () => {
  const events: string[] = [];
  for (const key of ['a', 'b']) {
    beginNativeSave(key, 'blob:' + key, (phase, path) => events.push([key, phase, path].filter(Boolean).join(' ')));
    nativeSaveAcknowledged('blob:' + key, 'folder');
    waitForNativeSave('blob:' + key);
    nativeSaveAcknowledged('blob:' + key);
  }
  finishNativeSave('blob:b', 'saved', 'B.png');
  assert.equal(nativeSavePending('a'), true);
  assert.equal(nativeSavePending('b'), false);
  finishNativeSave('blob:a', 'failed');
  finishNativeSave('blob:a', 'saved');
  assert.deepEqual(events, ['a folder', 'a writing', 'b folder', 'b writing', 'b saved B.png', 'a failed']);
});

it('отмена выбора папки позволяет повторить сохранение той же копии', () => {
  const events: string[] = [];
  for (const result of ['cancelled', 'saved'] as const) {
    beginNativeSave('pic', 'blob:pic', (phase) => events.push(phase));
    nativeSaveAcknowledged('blob:pic', 'folder');
    finishNativeSave('blob:pic', result);
    assert.equal(nativeSavePending('pic'), false);
  }
  assert.deepEqual(events, ['folder', 'cancelled', 'folder', 'saved']);
});

it('потерянный ответ не оставляет вечную загрузку, выбор папки можно не торопить', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const phases: string[] = [];
  beginNativeSave('archive', 'blob:archive', (phase) => phases.push(phase));
  t.mock.timers.tick(9_999);
  assert.equal(nativeSavePending('archive'), true);
  t.mock.timers.tick(1);
  assert.equal(nativeSavePending('archive'), false);
  beginNativeSave('archive', 'blob:archive', (phase) => phases.push(phase));
  nativeSaveAcknowledged('blob:archive', 'folder');
  t.mock.timers.tick(180_000);
  assert.equal(nativeSavePending('archive'), true);
  nativeSaveAcknowledged('blob:archive', 'writing');
  t.mock.timers.tick(119_999);
  assert.equal(nativeSavePending('archive'), true);
  t.mock.timers.tick(1);
  assert.equal(nativeSavePending('archive'), false);
  assert.deepEqual(phases, ['timeout', 'folder', 'writing', 'timeout']);
});

it('совпадение имени открытки с файлом чата не подменяет путь вложения', () => {
  const id = addDownload({ key: 'chat', name: 'Итоги.png', total: 1, type: 'image/png', url: '/chat' });
  patchDownload(id, { state: 'done', href: 'blob:chat' });
  beginNativeSave(null, 'blob:card');
  noteSavedFile({ url: 'blob:card', path: 'C:/Saved/Итоги.png' });
  finishNativeSave('blob:card', 'saved');
  assert.equal(downloadsSnapshot()[0]?.path, undefined);
  noteSavedFile({ url: 'blob:chat', path: 'C:/Saved/Итоги (1).png' });
  assert.equal(downloadsSnapshot()[0]?.path, 'C:/Saved/Итоги (1).png');
});

it('отменённая открытка и отсутствие ответа не запускают эффект успеха, повтор работает', async () => {
  const controller = new AbortController();
  let result: CardFeedback = { kind: 'cancelled', text: 'Отменено' };
  const shown: string[] = [];
  const draw = async () => ({ toBlob: (done: BlobCallback) => done(new Blob(['png'])) }) as HTMLCanvasElement;
  const save = postcardExporter(controller.signal, (_, kind) => shown.push(kind), async () => result);
  try {
    assert.equal(await save(draw, 2026), false);
    result = { kind: 'error', text: 'Нет подтверждения' };
    assert.equal(await save(draw, 2026), false);
    result = { kind: 'saved', text: 'Сохранено' };
    assert.equal(await save(draw, 2026), true);
    assert.deepEqual(shown, ['busy', 'cancelled', 'busy', 'error', 'busy', 'saved']);
  } finally { controller.abort(); }
});
