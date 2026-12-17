import assets from './assets.json';
import stage from './stage.html?raw';
import ending from './ending.html?raw';
import finale from './ending.js?raw';
import loader from './loader.js?raw';
import lamp from './lamp.js?raw';
import atlas from './atlas.js?raw';
import pass from './pass.js?raw';
import clock from './clock.js?raw';
import cape from './cape.js?raw';
import capeWorker from './capeWorker.js?raw';
import luck from './luck.js?raw';
import sounds from './sounds.js?raw';
import report from './report.js?raw';
import map from './map.js?raw';
import mixer from './mixer.js?raw';
import navigation from './navigation.js?raw';
import worker from './worker.js?raw';
import { isAndroid } from '../hotkeys';
import { canOpenFileNative, canSaveImageNative, openFileNative, saveImageNative } from '../nativeMedia';
import { sendExport } from '../exportFile';
import { showInFolder } from '../pcDownloads';
import { postcardExporter, type CardStatus } from './postcard';

// Only code compiled into this client runs in the viewer or workers. A selected
// instance supplies JSON, image files and audio/video, never a document or script.
const program = [loader, lamp, atlas, pass, clock, cape, luck, sounds, report, map, mixer, navigation].join('\n;\n');
const engines = { lamp, pass, clock, cape: capeWorker, luck };

function run(frame: HTMLIFrameElement, source: string, inputs: object, failed: () => void) {
  const doc = frame.contentDocument;
  const target = frame.contentWindow;
  if (!doc || !target || !frame.isConnected || doc.URL !== 'about:srcdoc') return;
  Object.assign(target, inputs);
  const el = doc.createElement('script');
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  el.src = url;
  el.onload = () => URL.revokeObjectURL(url);
  el.onerror = () => { URL.revokeObjectURL(url); failed(); };
  doc.body.append(el);
}

export function mountReview(frame: HTMLIFrameElement, options: {
  report: unknown;
  media: boolean;
  webview2: boolean;
  cardStatus: CardStatus;
  signal: AbortSignal;
  load: (pack: string, signal: AbortSignal) => Promise<Response>;
  close: () => void;
  failed: () => void;
}) {
  const { signal, failed } = options;
  async function asset(pack: string, local?: AbortSignal) {
    signal.throwIfAborted();
    const combined = local && AbortSignal.any ? AbortSignal.any([signal, local]) : signal;
    const response = await options.load(pack, combined);
    if (!response.ok) throw new Error('Review asset unavailable');
    return response;
  }
  async function files(pack: string, keys: string[], local?: AbortSignal) {
    const data = await (await asset(pack, local)).formData();
    const result: Record<string, Blob> = Object.create(null);
    for (const key of keys) {
      const file = data.get(key);
      if (!file || typeof file === 'string' || !file.size) throw new Error('Incomplete scene');
      if (pack === 'effects' ? file.type !== 'audio/mpeg' : !['image/png', 'image/webp'].includes(file.type)) {
        throw new Error('Unexpected media type');
      }
      result[key] = file;
    }
    return result;
  }

  const reviewHost = {
    assets, ending, files, asset, media: options.media, webview2: options.webview2, close: options.close,
    // Android accepts binary messages only from the main frame, never from the two scene frames.
    saveCard: postcardExporter(signal, options.cardStatus, async (png, name) => {
      options.cardStatus('Сохраняем открытку…', 'busy');
      if (canSaveImageNative()) {
        await saveImageNative(png, name);
        return 'Открытка сохранена в галерее';
      }
      if (canOpenFileNative()) {
        await openFileNative(png, name, 'image/png');
        return { kind: 'info', text: 'Открытка передана в просмотрщик' };
      }
      if (isAndroid()) throw new Error('Android media bridge unavailable');
      const result = await sendExport(png, name, options.webview2, (label) => {
        if (!signal.aborted) options.cardStatus(label, 'busy');
      });
      switch (result.kind) {
        case 'browser': return { kind: 'info', text: 'Открытка передана браузеру' };
        case 'cancelled': return { kind: 'cancelled', text: 'Сохранение открытки отменено' };
        case 'timeout': return { kind: 'error', text: 'Не удалось подтвердить сохранение. Проверьте папку загрузок' };
        case 'failed': throw new Error('Postcard save failed');
        case 'saved': {
          const path = result.path;
          return { kind: 'saved', text: 'Открытка сохранена', reveal: path ? () => showInFolder(path) : undefined };
        }
      }
    }),
    worker: (tag: keyof typeof engines) => worker.replace('/*ENGINE*/', () => engines[tag]),
    playEnding(box: HTMLIFrameElement, initialStep: number, allowPlay: boolean, backgrounds: string[]) {
      run(box, finale, { initialStep, allowPlay, backgrounds }, failed);
    },
  };
  frame.onload = () => {
    if (!signal.aborted) run(frame, program, { reviewHost, recapInput: options.report }, failed);
  };
  frame.srcdoc = stage;
}
