import { AudioStream, ConnectionState, RemoteAudioTrack, Room, RoomEvent, TrackKind, TrackSource } from '@livekit/rtc-node';
import type { RemoteParticipant, RemoteTrack, RemoteTrackPublication } from '@livekit/rtc-node';
import type { VoiceListener, VoiceListenEnd, VoiceListenHost, VoiceListenOptions, VoiceListeningResult } from '@gusvoice/bot';
import { isSpeakerId, listeningRoomId, publisherIdentity, receivePcm, validListeningTicket } from './receivePcm.js';

interface Incoming {
  publication: RemoteTrackPublication;
  participant: RemoteParticipant;
  receiving?: AbortController;
}

export class Listener implements VoiceListener {
  readonly channelId: string;
  readonly room: string;
  readonly closed: Promise<VoiceListenEnd>;
  private readonly rtc: Room;
  private readonly publisher: string;
  private readonly tracks = new Map<string, Incoming>();
  private readonly host: VoiceListenHost;
  private readonly options: VoiceListenOptions;
  private readonly ticket: VoiceListeningResult;
  private readonly renewAbort = new AbortController();
  private settle!: (result: VoiceListenEnd) => void;
  private shutdown?: Promise<void>;
  private ready = false;
  private ending = false;
  private connecting?: Promise<void>;
  private renewTimer?: ReturnType<typeof setTimeout>;

  static async open(
    host: VoiceListenHost, channelId: string, options: VoiceListenOptions, createRoom = () => new Room(),
  ): Promise<VoiceListener> {
    if (typeof options?.onFrame !== 'function') throw new TypeError('Voice reception requires onFrame');
    options.signal?.throwIfAborted();
    const ticket = await host.api.listenVoice(channelId);
    if (!validListeningTicket(ticket)) {
      if (listeningRoomId(ticket?.room)) await host.api.stopListeningVoice(channelId, ticket.room).catch(() => undefined);
      throw new Error('Invalid voice listening ticket');
    }
    let listener: Listener | undefined;
    try {
      listener = new Listener(host, channelId, options, ticket, createRoom);
      await listener.connect();
      return listener;
    } catch (error) {
      if (listener) await listener.finish({ reason: 'error', error });
      else await host.api.stopListeningVoice(channelId, ticket.room).catch(() => undefined);
      throw error;
    }
  }

  private constructor(
    host: VoiceListenHost, channelId: string, options: VoiceListenOptions, ticket: VoiceListeningResult, createRoom: () => Room,
  ) {
    this.host = host;
    this.channelId = channelId;
    this.options = options;
    this.ticket = ticket;
    this.room = ticket.room;
    this.rtc = createRoom();
    this.publisher = publisherIdentity(listeningRoomId(ticket.room)!);
    this.closed = new Promise((resolve) => { this.settle = resolve; });
  }

  private async connect(): Promise<void> {
    this.options.signal?.throwIfAborted();
    this.options.signal?.addEventListener('abort', this.abort, { once: true });
    this.rtc
      .on(RoomEvent.TrackPublished, this.select)
      .on(RoomEvent.TrackSubscribed, this.attach)
      .on(RoomEvent.TrackUnsubscribed, (_track, publication) => this.find(publication)?.receiving?.abort())
      .on(RoomEvent.TrackUnpublished, (publication) => {
        const track = this.find(publication);
        if (track) this.drop(track);
      })
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        for (const track of this.tracks.values()) if (track.participant === participant) this.drop(track);
      })
      .on(RoomEvent.Disconnected, this.disconnected)
      .on(RoomEvent.Moved, this.disconnected)
      .on(RoomEvent.ConnectionStateChanged, (state) => {
        if (this.ready && state !== ConnectionState.CONN_CONNECTED) this.disconnected();
      });
    this.connecting = this.rtc.connect(this.ticket.url, this.ticket.token, { autoSubscribe: false, dynacast: false });
    await this.connecting;
    if (this.ending || this.rtc.connectionState !== ConnectionState.CONN_CONNECTED || this.rtc.name !== this.room) {
      throw new Error('Isolated voice room failed to connect');
    }
    this.ready = true;
    for (const participant of this.rtc.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        if ('setSubscribed' in publication) this.select(publication, participant);
      }
    }
    if (this.ending) throw new Error('Isolated voice room closed during startup');
    this.scheduleRenew(this.ticket.renew_in);
  }

  close(): Promise<void> {
    return this.finish({ reason: 'closed' });
  }

  private abort = (): void => { void this.close(); };
  private disconnected = (): void => { void this.finish({ reason: 'disconnected' }); };
  private fail = (error: unknown): void => { void this.finish({ reason: 'error', error }); };

  private scheduleRenew(seconds: number): void {
    this.renewTimer = setTimeout(() => {
      if (this.ending) return;
      void this.renew().catch((error: unknown) => { if (!this.ending) this.fail(error); });
    }, seconds * 1000);
    this.renewTimer.unref();
  }

  private async renew(): Promise<void> {
    const ticket = await this.host.api.listenVoice(this.channelId, this.room, this.renewAbort.signal);
    if (this.ending) return;
    if (!validListeningTicket(ticket) || ticket.room !== this.room || ticket.url !== this.ticket.url) {
      throw new Error('Voice listening renewal changed room');
    }
    this.scheduleRenew(ticket.renew_in);
  }

  private finish(result: VoiceListenEnd): Promise<void> {
    if (this.shutdown) return this.shutdown;
    this.ending = true;
    this.ready = false;
    clearTimeout(this.renewTimer);
    this.renewAbort.abort();
    this.options.signal?.removeEventListener('abort', this.abort);
    for (const track of this.tracks.values()) track.receiving?.abort();
    this.tracks.clear();
    this.rtc.removeAllListeners();
    this.shutdown = Promise.allSettled([
      // The room fence lets stop win even when an HTTP renewal is still in flight.
      this.host.api.stopListeningVoice(this.channelId, this.room),
      (async () => {
        await this.connecting?.catch(() => undefined);
        if (this.rtc.isConnected) await this.rtc.disconnect();
      })(),
    ]).then(() => { this.settle(result); });
    return this.shutdown;
  }

  private allows(publication: RemoteTrackPublication, participant: RemoteParticipant): boolean {
    return this.ready && this.rtc.name === this.room && participant.identity === this.publisher &&
      this.rtc.remoteParticipants.get(participant.identity) === participant && !!publication.sid &&
      participant.trackPublications.get(publication.sid) === publication &&
      publication.kind === TrackKind.KIND_AUDIO && publication.source === TrackSource.SOURCE_MICROPHONE &&
      typeof publication.name === 'string' && isSpeakerId(publication.name);
  }

  private find(publication: RemoteTrackPublication): Incoming | undefined {
    const input = publication.sid ? this.tracks.get(publication.sid) : undefined;
    return input?.publication === publication ? input : undefined;
  }

  private drop(input: Incoming): void {
    input.receiving?.abort();
    if (input.publication.sid) this.tracks.delete(input.publication.sid);
  }

  private select = (publication: RemoteTrackPublication, participant: RemoteParticipant): void => {
    if (!participant || !this.allows(publication, participant) || !publication.sid || this.tracks.has(publication.sid)) return;
    this.tracks.set(publication.sid, { publication, participant });
    try {
      if (publication.track instanceof RemoteAudioTrack) this.attach(publication.track, publication, participant);
      else publication.setSubscribed(true);
    } catch (error) {
      this.fail(error);
    }
  };

  private attach = (track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant): void => {
    const input = this.find(publication);
    const { sid, name } = publication;
    if (!input || input.participant !== participant || input.receiving || !(track instanceof RemoteAudioTrack) ||
        !sid || !name || track.sid !== sid || !this.allows(publication, participant)) return;
    const receiving = new AbortController();
    input.receiving = receiving;
    try {
      const stream = new AudioStream(track, { sampleRate: 48000, numChannels: 1, frameSizeMs: 10 });
      void receivePcm(stream, { trackId: sid, speakerId: name }, this.options.onFrame, receiving.signal,
        () => this.allows(publication, participant) && publication.track === track && !publication.muted, this.fail,
      ).catch(this.fail).then(() => {
        input.receiving = undefined;
        const replacement = publication.track;
        if (replacement instanceof RemoteAudioTrack && replacement !== track) this.attach(replacement, publication, participant);
      });
    } catch (error) {
      this.fail(error);
    }
  };
}
