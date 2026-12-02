import { AudioSource, AudioStream, LocalAudioTrack, TrackPublishOptions, TrackSource } from '@livekit/rtc-node';
import type { LocalParticipant, RemoteAudioTrack } from '@livekit/rtc-node';
import { pumpPcm } from './pcm.ts';

const SAMPLE_RATE = 48_000;
const CHANNELS = 1;
const AUDIO_QUEUE_MS = 40;
const TRACK_IO_MS = 2500;
const mic = TrackSource.SOURCE_MICROPHONE;

export class PcmTrack {
  private readonly abort = new AbortController();
  private closeSource?: Promise<void>;
  private captureInFlight?: Promise<void>;
  private readonly source = new AudioSource(SAMPLE_RATE, CHANNELS, AUDIO_QUEUE_MS);
  readonly done: Promise<void>;

  constructor(
    remote: RemoteAudioTrack, name: string, target: LocalParticipant,
    shouldCapture: () => boolean, roomClosing: () => boolean, fail: () => void,
  ) {
    this.done = this.forward(remote, name, target, shouldCapture, roomClosing, fail);
  }

  stop(): void {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    try {
      this.source.clearQueue();
    } finally {
      this.closeSource = this.source.close();
    }
  }

  clearQueue(): void {
    if (!this.abort.signal.aborted) this.source.clearQueue();
  }

  private async forward(
    remote: RemoteAudioTrack, name: string, target: LocalParticipant,
    shouldCapture: () => boolean, roomClosing: () => boolean, fail: () => void,
  ): Promise<void> {
    let local: LocalAudioTrack | undefined;
    let sid: string | undefined;
    const publishWatchdog = setTimeout(fail, TRACK_IO_MS);
    try {
      local = LocalAudioTrack.createAudioTrack(name, this.source);
      sid = (await target.publishTrack(local, new TrackPublishOptions({ source: mic }))).sid;
      clearTimeout(publishWatchdog);
      if (!sid || this.abort.signal.aborted) return;
      const stream = new AudioStream(remote, { sampleRate: SAMPLE_RATE, numChannels: CHANNELS, frameSizeMs: 10 });
      await pumpPcm(stream, async (frame) => {
        if (!shouldCapture()) {
          this.source.clearQueue();
          return;
        }
        this.captureInFlight = this.source.captureFrame(frame);
        try {
          await this.captureInFlight;
        } finally {
          this.captureInFlight = undefined;
        }
      }, this.abort.signal, fail);
    } finally {
      clearTimeout(publishWatchdog);
      const cleanupWatchdog = setTimeout(fail, TRACK_IO_MS);
      try {
        this.stop();
        try {
          if (sid && !roomClosing()) await target.unpublishTrack(sid, false);
        } finally {
          await Promise.all([local?.close(false), this.closeSource, this.captureInFlight?.catch(() => undefined)]);
        }
      } finally {
        clearTimeout(cleanupWatchdog);
      }
    }
  }
}
