import { ConnectionState, ParticipantKind, RemoteAudioTrack, Room, RoomEvent, TrackKind, TrackSource } from '@livekit/rtc-node';
import type { RemoteParticipant, RemoteTrack, RemoteTrackPublication } from '@livekit/rtc-node';
import { EarGate, earPublisherIdentity, earSubscriberIdentity } from './earLease.ts';
import type { EarAdmission, EarInput } from './earLease.ts';
import type { EarCommand } from './earWorker.ts';
import { PcmTrack } from './pcmTrack.ts';
import type { MediaEvent } from './supervisor.ts';

type Start = Extract<EarCommand, { type: 'start' }>;
interface Input {
  participant: RemoteParticipant;
  publication: RemoteTrackPublication;
  pipe?: PcmTrack;
}

function describe(participant: RemoteParticipant, publication: RemoteTrackPublication): EarInput {
  let bot = participant.kind !== ParticipantKind.STANDARD;
  try {
    bot ||= JSON.parse(participant.metadata)?.bot === true;
  } catch {
    // The controller still has to explicitly admit a real human or a consented guest.
  }
  return {
    identity: participant.identity, participantSid: participant.sid, trackSid: publication.sid, bot,
    audio: publication.kind === TrackKind.KIND_AUDIO, microphone: publication.source === TrackSource.SOURCE_MICROPHONE,
  };
}

function send(event: MediaEvent): void {
  if (process.connected) process.send?.(event, (error) => { if (error) process.exit(1); });
}

class EarSession {
  private readonly command: Start;
  private readonly gate: EarGate;
  private readonly source = new Room();
  private readonly output = new Room();
  private readonly selected = new Map<string, Input>();
  private readonly pipes = new Set<PcmTrack>();
  private readonly disconnects = new Map<Room, Promise<void>>();
  private connecting?: Promise<void>;
  private expiry?: ReturnType<typeof setTimeout>;
  private ready = false;
  private closing = false;

  constructor(command: Start) {
    this.command = command;
    this.gate = new EarGate(command.lease);
  }

  start(): void {
    const { id, generation, lease } = this.command;
    this.armExpiry();
    if (this.closing) return;
    for (const room of [this.source, this.output]) {
      room.on(RoomEvent.ConnectionStateChanged, (state) => {
        if (this.ready && state !== ConnectionState.CONN_CONNECTED) this.stop();
      }).on(RoomEvent.Disconnected, this.stop).on(RoomEvent.Moved, this.stop);
    }
    this.source
      .on(RoomEvent.TrackPublished, this.select)
      .on(RoomEvent.TrackSubscribed, this.attach)
      .on(RoomEvent.TrackUnsubscribed, (_track, publication) => this.find(publication)?.pipe?.stop())
      .on(RoomEvent.TrackUnpublished, (publication) => {
        const input = this.find(publication);
        if (input) this.drop(input);
      })
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        if (participant.identity === lease.botId && participant.sid === lease.botSid) return this.stop();
        for (const input of this.selected.values()) if (input.participant === participant) this.drop(input);
      })
      .on(RoomEvent.TrackMuted, (publication) => this.find(publication)?.pipe?.clearQueue());

    this.connecting = Promise.allSettled([
      this.connect(this.source, lease.channelRoom, lease.channelToken, earSubscriberIdentity(id)),
      this.connect(this.output, lease.listenerRoom, lease.listenerToken, earPublisherIdentity(id)),
    ]).then((results) => {
      if (this.closing) return;
      if (this.gate.remainingMs <= 0 || !this.botInChannel() || results.some((r) => r.status === 'rejected')) return this.stop();
      this.ready = true;
      this.scan();
      if (this.ready) send({ type: 'online', id, generation, hasGuest: false });
    }).catch(this.stop);
  }

  private async connect(room: Room, name: string, token: string, identity: string): Promise<void> {
    try {
      await room.connect(this.command.lease.url, token, { autoSubscribe: false, dynacast: false });
      if (room.name !== name || room.localParticipant?.identity !== identity ||
          room.connectionState !== ConnectionState.CONN_CONNECTED) this.stop();
      if (this.closing) await this.disconnect(room);
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  refresh(expiresAt: number, sources: EarAdmission[]): void {
    if (this.closing) return;
    this.gate.refresh(expiresAt, sources);
    this.armExpiry();
    if (!this.ready) return;
    try {
      for (const input of this.selected.values()) {
        const { participant, publication } = input;
        if (this.allows(participant, publication)) continue;
        this.drop(input);
        if (publication.sid && participant.trackPublications.get(publication.sid) === publication) {
          publication.setSubscribed(false);
        }
      }
      this.scan();
    } catch {
      this.stop();
    }
  }

  private scan(): void {
    for (const participant of this.source.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        if ('setSubscribed' in publication) this.select(publication, participant);
      }
    }
  }

  private armExpiry(): void {
    clearTimeout(this.expiry);
    const remaining = this.gate.remainingMs;
    if (!(remaining > 0)) this.stop();
    else this.expiry = setTimeout(() => this.armExpiry(), Math.ceil(remaining));
  }

  stop = (): void => {
    if (this.closing) return;
    this.closing = true;
    this.ready = false;
    this.gate.revoke();
    clearTimeout(this.expiry);
    const { id, generation } = this.command;
    send({ type: 'stopping', id, generation });
    void this.close().then(() => {
      sessions.delete(generation);
      send({ type: 'stopped', id, generation });
    }, () => process.exit(1));
  };

  private async close(): Promise<void> {
    const stoppingPipes = Array.from(this.pipes, async (pipe) => {
      pipe.stop();
      await pipe.done;
    });
    this.selected.clear();
    await Promise.all([this.disconnect(this.source), this.disconnect(this.output), this.connecting, ...stoppingPipes]);
    this.source.removeAllListeners();
    this.output.removeAllListeners();
  }

  private disconnect(room: Room): Promise<void> | undefined {
    if (!room.isConnected) return;
    let pending = this.disconnects.get(room);
    if (!pending) {
      pending = room.disconnect();
      this.disconnects.set(room, pending);
    }
    return pending;
  }

  private allows(participant: RemoteParticipant, publication: RemoteTrackPublication): boolean {
    const sid = publication.sid;
    return this.ready && this.botInChannel() && this.source.name === this.command.lease.channelRoom &&
      this.source.remoteParticipants.get(participant.identity) === participant &&
      !!sid && participant.trackPublications.get(sid) === publication &&
      this.gate.allows(describe(participant, publication));
  }

  private botInChannel(): boolean {
    const { botId, botSid } = this.command.lease;
    return this.source.remoteParticipants.get(botId)?.sid === botSid;
  }

  private find(publication: { sid: string | undefined }): Input | undefined {
    const input = publication.sid ? this.selected.get(publication.sid) : undefined;
    return input?.publication === publication ? input : undefined;
  }

  private drop(input: Input): void {
    input.pipe?.stop();
    if (input.publication.sid) this.selected.delete(input.publication.sid);
  }

  private select = (publication: RemoteTrackPublication, participant: RemoteParticipant): void => {
    if (!participant || !publication.sid || !this.allows(participant, publication) || this.selected.has(publication.sid)) return;
    this.selected.set(publication.sid, { participant, publication });
    try {
      if (publication.track instanceof RemoteAudioTrack) this.attach(publication.track, publication, participant);
      else publication.setSubscribed(true);
    } catch {
      this.stop();
    }
  };

  private attach = (track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant): void => {
    const input = this.find(publication);
    const target = this.output.localParticipant;
    if (!input || input.participant !== participant || input.pipe || !(track instanceof RemoteAudioTrack) ||
        !target || publication.track !== track || track.sid !== publication.sid || !this.allows(participant, publication)) return;
    try {
      const current = () => publication.track === track && track.sid === publication.sid && this.allows(participant, publication);
      const pipe = new PcmTrack(track, participant.identity, target,
        () => current() && !publication.muted, () => this.closing, this.stop);
      input.pipe = pipe;
      this.pipes.add(pipe);
      void pipe.done.catch(this.stop).then(() => {
        this.pipes.delete(pipe);
        input.pipe = undefined;
        const replacement = publication.track;
        if (replacement instanceof RemoteAudioTrack && replacement !== track) this.attach(replacement, publication, participant);
      });
    } catch {
      this.stop();
    }
  };
}

const sessions = new Map<number, EarSession>();
process.on('message', (message: EarCommand) => {
  if (message.type === 'start') {
    const session = new EarSession(message);
    sessions.set(message.generation, session);
    session.start();
  } else if (message.type === 'refresh') {
    sessions.get(message.generation)?.refresh(message.expiresAt, message.sources);
  } else {
    sessions.get(message.generation)?.stop();
  }
});
process.on('disconnect', () => process.exit(0));
