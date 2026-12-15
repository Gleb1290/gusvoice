import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { it } from 'node:test';
import { createDesktopInviteHandoff } from './desktopInviteHandoff.js';

const FIRST = 'gusvoice://join?invite=FIRST';
const SECOND = 'gusvoice://join?invite=SECOND';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function bridge() {
  const listeners: Array<{
    notify: (payload: unknown) => void;
    ready: ReturnType<typeof deferred<() => void>>;
    stopped: boolean;
  }> = [];
  const reads: Array<ReturnType<typeof deferred<unknown>>> = [];

  const subscribe = createDesktopInviteHandoff({
    listen(notify) {
      const ready = deferred<() => void>();
      listeners.push({ notify, ready, stopped: false });
      return ready.promise;
    },
    take() {
      const read = deferred<unknown>();
      reads.push(read);
      return read.promise;
    },
  });

  async function register(index = 0) {
    const listener = listeners[index]!;
    listener.ready.resolve(() => { listener.stopped = true; });
    await setImmediate();
  }

  async function reply(index: number, url: string | null) {
    reads[index]!.resolve(url);
    await setImmediate();
  }

  return { subscribe, listeners, reads, register, reply };
}

it('приглашение с холодного запуска забирается после регистрации слушателя', async () => {
  const { subscribe, listeners, reads, register, reply } = bridge();
  const delivered: string[] = [];
  subscribe((url) => delivered.push(url));

  listeners[0]!.notify(null);
  assert.equal(reads.length, 0);
  await register();
  assert.equal(reads.length, 1);
  await reply(0, FIRST);

  assert.deepEqual(delivered, [FIRST]);
});

it('повторный клик вытесняет ещё не доставленный ответ с холодного запуска', async () => {
  const { subscribe, listeners, reads, register, reply } = bridge();
  const delivered: string[] = [];
  subscribe((url) => delivered.push(url));
  await register();

  listeners[0]!.notify(null);
  listeners[0]!.notify(null);
  assert.equal(reads.length, 1);
  await reply(0, FIRST);
  assert.deepEqual(delivered, []);
  assert.equal(reads.length, 2);
  await reply(1, SECOND);

  assert.deepEqual(delivered, [SECOND]);
});

it('сигнал и чтение одного приглашения дают одну доставку', async () => {
  const { subscribe, listeners, register, reply } = bridge();
  const delivered: string[] = [];
  subscribe((url) => delivered.push(url));
  await register();

  // Ответ на первое чтение уже содержит ссылку, вызвавшую сигнал.
  listeners[0]!.notify(null);
  await reply(0, SECOND);
  await reply(1, null);
  assert.deepEqual(delivered, [SECOND]);

  // Самостоятельный повторный клик по тому же URL должен работать.
  listeners[0]!.notify(null);
  await reply(2, SECOND);
  assert.deepEqual(delivered, [SECOND, SECOND]);
});

it('отложенная регистрация после очистки снимает свой слушатель без чтения', async () => {
  const { subscribe, listeners, reads, register, reply } = bridge();
  const disposed: string[] = [];
  const current: string[] = [];
  subscribe((url) => disposed.push(url))();
  subscribe((url) => current.push(url));

  await register(0);
  assert.equal(listeners[0]!.stopped, true);
  listeners[0]!.notify(null);
  assert.equal(reads.length, 0);
  await register(1);
  await reply(0, FIRST);

  assert.deepEqual(disposed, []);
  assert.deepEqual(current, [FIRST]);
});

it('уже забранное приглашение переживает промежуток между эффектами', async () => {
  const { subscribe, listeners, register, reply } = bridge();
  const disposed: string[] = [];
  const current: string[] = [];
  const cleanup = subscribe((url) => disposed.push(url));
  await register();
  cleanup();
  assert.equal(listeners[0]!.stopped, true);
  await reply(0, FIRST);

  subscribe((url) => current.push(url));
  await register(1);
  await reply(1, null);

  assert.deepEqual(disposed, []);
  assert.deepEqual(current, [FIRST]);
});

it('новый эффект дочитывает приглашение, пришедшее во время очистки', async () => {
  const { subscribe, reads, register, reply } = bridge();
  const disposed: string[] = [];
  const current: string[] = [];
  const cleanup = subscribe((url) => disposed.push(url));
  await register();
  cleanup();

  subscribe((url) => current.push(url));
  await register(1);
  assert.equal(reads.length, 1);
  await reply(0, FIRST);
  assert.deepEqual(current, []);
  await reply(1, SECOND);

  assert.deepEqual(disposed, []);
  assert.deepEqual(current, [SECOND]);
});

it('строковое событие старой оболочки сохраняет приоритет над ответом с запуска', async () => {
  const { subscribe, listeners, register, reply } = bridge();
  const delivered: string[] = [];
  subscribe((url) => delivered.push(url));
  await register();

  listeners[0]!.notify(SECOND);
  await reply(0, FIRST);

  assert.deepEqual(delivered, [SECOND]);
});
