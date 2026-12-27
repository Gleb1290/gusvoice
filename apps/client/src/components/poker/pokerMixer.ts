import { gameAudioContext, getSoundSettings, watchSoundSettings } from '../../sounds';
import { useStore } from '../../store';
import { tableVolume, type Hit, type Foley } from './soundtrack';

const files = import.meta.glob('../../assets/poker/*.mp3', { query: '?url', import: 'default', eager: true }) as Record<
  string,
  string
>;
const storageKey = 'gv_poker_volume';

export function pokerMixer() {
  let volume = 65;
  try {
    volume = tableVolume(localStorage.getItem(storageKey));
  } catch {
    /* Хранилище закрыто. */
  }
  const sources = new Set<AudioScheduledSourceNode>();
  const buffers = new Map<string, AudioBuffer>();
  const cancel = new AbortController();
  let output: GainNode | undefined;
  let ctx: AudioContext | null = null;
  let hidden = false;
  function stop() {
    for (const node of sources) {
      node.stop();
      node.disconnect();
    }
    sources.clear();
  }
  function refresh() {
    const settings = getSoundSettings();
    const level =
      hidden || useStore.getState().selfDeafened || !settings.enabled ? 0 : (volume * settings.volume) / 100;
    if (!level) stop();
    if (output) output.gain.value = level;
  }
  const unsub = watchSoundSettings(refresh);
  const deaf = useStore.subscribe((next, prev) => {
    if (next.selfDeafened !== prev.selfDeafened) refresh();
  });
  function warm() {
    if (cancel.signal.aborted) return;
    if (ctx) {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      return;
    }
    const ac = gameAudioContext();
    if (!ac) return;
    ctx = ac;
    output = ac.createGain();
    output.connect(ac.destination);
    refresh();
    for (const [file, url] of Object.entries(files)) {
      const key = file.split('/').pop()!.slice(0, -4) as Foley;
      void fetch(url, { signal: cancel.signal })
        .then((res) => res.arrayBuffer())
        .then((raw) => ac.decodeAudioData(raw))
        .then((data) => {
          if (!cancel.signal.aborted) buffers.set(key, data);
        })
        .catch(() => {
          /* Недоступная запись не блокирует игру. */
        });
    }
  }
  function play({ cue, rate, gain }: Hit) {
    const ac = ctx;
    if (!ac || ac.state !== 'running' || !output?.gain.value || hidden) return;
    const amp = ac.createGain();
    const now = ac.currentTime;
    let node: AudioScheduledSourceNode;
    if (cue === 'warning' || cue === 'turn') {
      // Короткое дерево с затухающим тоном. Нет непрерывного тиканья.
      const tone = ac.createOscillator();
      tone.type = 'sine';
      tone.frequency.value = cue === 'turn' ? 493.88 : 698.46;
      amp.gain.setValueAtTime(0, now);
      amp.gain.linearRampToValueAtTime(gain * 0.3, now + 0.007);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.29);
      node = tone;
    } else {
      const buffer = buffers.get(cue);
      if (!buffer) return;
      const sample = ac.createBufferSource();
      sample.buffer = buffer;
      sample.playbackRate.value = rate;
      amp.gain.value = gain;
      node = sample;
    }
    sources.add(node);
    node.onended = () => {
      sources.delete(node);
      node.disconnect();
      amp.disconnect();
    };
    node.connect(amp);
    amp.connect(output);
    node.start();
    if (cue === 'warning' || cue === 'turn') node.stop(now + 0.3);
  }
  return {
    warm,
    stop,
    play,
    get volume() {
      return volume;
    },
    setVolume(value: number) {
      volume = tableVolume(String(value));
      refresh();
      try {
        localStorage.setItem(storageKey, String(volume));
      } catch {
        /* Только на эту сессию. */
      }
    },
    hide(value: boolean) {
      hidden = value;
      refresh();
    },
    close() {
      cancel.abort();
      stop();
      output?.disconnect();
      output = undefined;
      buffers.clear();
      unsub();
      deaf();
    },
  };
}
