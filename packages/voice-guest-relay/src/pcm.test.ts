import assert from 'node:assert/strict';
import { ReadableStream } from 'node:stream/web';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { pumpPcm } from './pcm.ts';

test('ревок отменяет чтение PCM сразу, даже когда captureFrame завис', async () => {
  const controller = new AbortController();
  const captured: number[] = [];
  let cancelled = 0;
  const stream = new ReadableStream<number>({
    start(input) {
      for (const frame of [1, 2, 3]) input.enqueue(frame);
    },
    cancel() { ++cancelled; },
  });

  const pumping = pumpPcm(stream, (frame) => {
    captured.push(frame);
    return new Promise(() => undefined);
  }, controller.signal, () => assert.fail('захват ещё выполняется'));

  await setImmediate();
  assert.deepEqual(captured, [1]);
  controller.abort();
  await pumping;
  assert.equal(cancelled, 1);
  assert.equal(stream.locked, false);
});

test('PCM поступает в выходной трек, пока сессия действует', async () => {
  const controller = new AbortController();
  const captured: number[] = [];
  const stream = new ReadableStream<number>({
    pull(input) {
      if (captured.length === 3) input.close();
      else input.enqueue(captured.length + 1);
    },
  }, { highWaterMark: 0 });

  await pumpPcm(stream, async (frame) => { captured.push(frame); }, controller.signal,
    () => assert.fail('захват работает'));
  assert.deepEqual(captured, [1, 2, 3]);
  assert.equal(stream.locked, false);
});
