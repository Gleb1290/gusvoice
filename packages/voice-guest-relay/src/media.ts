import {
  ConnectionState, RemoteAudioTrack, Room, RoomEvent,
  TrackKind, TrackSource,
} from '@livekit/rtc-node';
import type { RemoteParticipant, RemoteTrack, RemoteTrackPublication } from '@livekit/rtc-node';
import { canRelayMicrophone, guestMicrophoneName, relayIdentity } from './lease.ts';
import type { Lease, Side } from './lease.ts';
import { PcmTrack } from './pcmTrack.ts';
import type { MediaCommand, MediaEvent } from './supervisor.ts';

const mic = TrackSource.SOURCE_MICROPHONE;

function report(event: MediaEvent): void {
  if (process.connected) process.send?.(event, (error) => { if (error) process.exit(1); });
}

interface Input {
  participant: RemoteParticipant;
  publication: RemoteTrackPublication;
  pipe?: PcmTrack;
}

class RelaySession {
  private readonly id: string;
  private readonly generation: number;
  private readonly lease: Lease;
  private readonly channel = new Room();
  private readonly guest = new Room();
  private readonly pipes = new Set<PcmTrack>();
  private readonly disconnects = new Map<Room, Promise<void>>();
  private connecting?: Promise<unknown>;
  private ready = false;
  private closing = false;

  constructor(command: Extract<MediaCommand, { type: 'start' }>) {
    this.id = command.id;
    this.generation = command.generation;
    this.lease = command.lease;
  }

  start(): void {
    const scanChannel = this.observe('channel', this.channel, this.guest);
    const scanGuest = this.observe('guest', this.guest, this.channel);
    this.connecting = Promise.allSettled([
      this.connect(this.channel, this.lease.channelToken, this.lease.channelRoom, this.lease.guestIdentity),
      this.connect(this.guest, this.lease.guestRoomToken, this.lease.guestRoom, relayIdentity(this.id)),
    ]).then((results) => {
      if (this.closing || results.some(({ status }) => status === 'rejected')) return;
      this.ready = true;
      scanChannel();
      scanGuest();
      this.reportPresence('online');
    }).catch(this.stop);
  }

  stop = (): void => {
    if (this.closing) return;
    this.closing = true;
    this.ready = false;
    report({ type: 'stopping', id: this.id, generation: this.generation });
    void this.close().then(() => {
      sessions.delete(this.generation);
      report({ type: 'stopped', id: this.id, generation: this.generation });
    }, () => process.exit(1));
  };

  private async close(): Promise<void> {
    const stoppingPipes = Array.from(this.pipes, async (pipe) => {
      pipe.stop();
      await pipe.done;
    });
    await Promise.all([
      this.disconnect(this.channel), this.disconnect(this.guest), this.connecting, ...stoppingPipes,
    ]);
    this.channel.removeAllListeners();
    this.guest.removeAllListeners();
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

  private async connect(room: Room, token: string, name: string, identity: string): Promise<void> {
    try {
      await room.connect(this.lease.url, token, { autoSubscribe: false, dynacast: false });
      if (this.closing) {
        await this.disconnect(room);
      } else if (room.name !== name || room.localParticipant?.identity !== identity ||
                 room.connectionState !== ConnectionState.CONN_CONNECTED) {
        this.stop();
      }
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  private reportPresence(type: 'online' | 'presence'): void {
    if (!this.ready) return;
    const hasGuest = this.guest.remoteParticipants.has(this.lease.guestIdentity);
    report({ type, id: this.id, generation: this.generation, hasGuest });
  }

  private observe(side: Side, inputRoom: Room, outputRoom: Room): () => void {
    const selected = new Map<string, Input>();
    const allowed = (publication: RemoteTrackPublication, participant: RemoteParticipant) =>
      this.ready && canRelayMicrophone(side, participant.identity,
        publication.kind === TrackKind.KIND_AUDIO, publication.source === mic, this.lease);

    const attach = (track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant) => {
      const input = selected.get(participant.identity);
      if (!input || input.publication !== publication || input.pipe || !allowed(publication, participant) ||
          !(track instanceof RemoteAudioTrack) || !outputRoom.localParticipant) return;

      try {
        const name = side === 'channel' ? participant.name?.trim() || 'Участник' :
          guestMicrophoneName(participant.sid, publication.sid);
        const pipe = new PcmTrack(track, name, outputRoom.localParticipant,
          () => this.ready && !publication.muted, () => this.closing, this.stop);
        input.pipe = pipe;
        this.pipes.add(pipe);
        void pipe.done.catch(this.stop).then(() => {
          this.pipes.delete(pipe);
          input.pipe = undefined;
          // A replacement subscription can arrive before the old pipe is unpublished.
          const replacement = publication.track;
          if (replacement instanceof RemoteAudioTrack && replacement !== track) {
            attach(replacement, publication, participant);
          }
        });
      } catch {
        this.stop();
      }
    };

    const select = (publication: RemoteTrackPublication, participant: RemoteParticipant) => {
      if (!participant || !allowed(publication, participant) || selected.has(participant.identity)) return;
      selected.set(participant.identity, { participant, publication });
      if (publication.track instanceof RemoteAudioTrack) attach(publication.track, publication, participant);
      else {
        try {
          publication.setSubscribed(true);
        } catch {
          this.stop();
        }
      }
    };

    inputRoom
      .on(RoomEvent.TrackPublished, select)
      .on(RoomEvent.TrackSubscribed, attach)
      .on(RoomEvent.TrackUnsubscribed, (_track, publication, participant) => {
        const input = selected.get(participant.identity);
        if (input?.publication === publication) input.pipe?.stop();
      })
      .on(RoomEvent.TrackUnpublished, (publication, participant) => {
        const input = selected.get(participant.identity);
        if (input?.publication !== publication) return;
        input.pipe?.stop();
        selected.delete(participant.identity);
        for (const other of participant.trackPublications.values()) {
          if ('setSubscribed' in other) select(other, participant);
        }
      })
      .on(RoomEvent.ParticipantConnected, () => {
        if (side === 'guest') this.reportPresence('presence');
      })
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        const input = selected.get(participant.identity);
        if (input?.participant === participant) {
          input.pipe?.stop();
          selected.delete(participant.identity);
        }
        if (side === 'guest') this.reportPresence('presence');
      })
      .on(RoomEvent.ConnectionStateChanged, (state) => {
        if (state === ConnectionState.CONN_RECONNECTING || state === ConnectionState.CONN_DISCONNECTED) this.stop();
      })
      .on(RoomEvent.Disconnected, this.stop)
      .on(RoomEvent.Moved, this.stop);

    return () => {
      // Existing publications come from the connect result without TrackPublished events.
      for (const participant of inputRoom.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          if ('setSubscribed' in publication) select(publication, participant);
        }
      }
    };
  }
}

const sessions = new Map<number, RelaySession>();
process.on('message', (message: MediaCommand) => {
  if (message.type === 'start') {
    const session = new RelaySession(message);
    sessions.set(message.generation, session);
    session.start();
  } else {
    sessions.get(message.generation)?.stop();
  }
});
process.on('disconnect', () => process.exit(0));
