import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Room } from 'livekit-client';
import { load, sourceOf } from './R304.testHarness';

function setup() {
  const calls: string[] = [];
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const published = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
  let active: unknown;
  const room = { localParticipant: {
    async publishTrack(track: unknown) {
      calls.push('publish');
      await published;
      active = track;
    },
    async unpublishTrack(track: unknown) {
      if (active === track) active = undefined;
    },
  } } as unknown as Room;
  const core = {
    Channel: class {},
    async invoke(cmd: string, args?: { sourceId: string | null }) {
      calls.push(cmd === 'gv_stream_audio_start' ? 'start:' + args?.sourceId : cmd);
    },
  };
  class Generator {
    writable = { getWriter: () => ({ close: async () => { calls.push('close'); } }) };
    stop() { calls.push('stop'); }
  }
  const audio = load<typeof import('./nativeStreamAudio')>(sourceOf('nativeStreamAudio'), {
    'livekit-client': { LocalAudioTrack: class {}, Track: { Source: { ScreenShareAudio: 'audio' } } },
  }, { window: { __TAURI__: { core }, MediaStreamTrackGenerator: Generator, AudioData: class {} } });
  const handle = audio.startNativeStreamAudio(room, { sourceId: '7' });
  return { calls, handle, resolve, reject, active: () => active };
}

it('отказ публикации освобождает WASAPI, генератор и запись без ожидания ручного стопа', async () => {
  const f = setup();
  await Promise.resolve();
  f.reject(new Error('publish failed'));
  await assert.rejects(f.handle.ready, /publish failed/);
  await f.handle.stop();
  assert.deepEqual(f.calls, ['start:7', 'publish', 'gv_stream_audio_stop', 'close', 'stop']);
});

it('выход во время публикации снимает запоздалый трек, не останавливая следующий захват', async () => {
  const f = setup();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls, ['start:7', 'publish']);
  await f.handle.stop();
  f.resolve();
  await f.handle.ready;
  assert.equal(f.active(), undefined);
  assert.equal(f.calls.filter(c => c === 'gv_stream_audio_stop').length, 1);
});

it('смена окна сохраняет опубликованный трек, после остановки захват не возобновляется', async () => {
  const f = setup();
  f.resolve();
  await f.handle.ready;
  const track = f.active();
  assert.ok(track);
  await f.handle.retarget({ sourceId: '8' });
  assert.equal(f.active(), track);
  assert.deepEqual(f.calls, ['start:7', 'publish', 'start:8']);
  await f.handle.stop();
  await assert.rejects(f.handle.retarget(), /завершён/);
  assert.equal(f.active(), undefined);
});
