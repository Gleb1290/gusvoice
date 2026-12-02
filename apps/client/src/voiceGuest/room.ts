import {
  createLocalAudioTrack, DisconnectReason, Room, RoomEvent, Track,
  type LocalAudioTrack, type RemoteParticipant, type RemoteTrack, type RemoteTrackPublication,
} from 'livekit-client';
import type { GuestVoice } from './guestApi';

interface RoomControls {
  tracks: HTMLElement;
  context: AudioContext | undefined;
  onAudioStatus: (canPlay: boolean) => void;
  onDisconnected: (duplicate: boolean) => void;
}

export function openVoiceRoom({ tracks, context, onAudioStatus, onDisconnected }: RoomControls) {
  const room = new Room({
    webAudioMix: context ? { audioContext: context } : false,
    // Each new connection must obtain fresh credentials from the guest API.
    reconnectPolicy: { nextRetryDelayInMs: () => null },
  });
  let connected = false;
  let disposed = false;
  let microphone: LocalAudioTrack | undefined;
  const attached = new Map<RemoteTrack, HTMLMediaElement>();

  function isRelay(participant: RemoteParticipant) {
    return participant.identity.startsWith('relay:');
  }

  function attach(track: RemoteTrack, _publication: RemoteTrackPublication, participant: RemoteParticipant) {
    if (!connected || track.kind !== Track.Kind.Audio || !isRelay(participant) || attached.has(track)) return;
    const element = track.attach();
    attached.set(track, element);
    tracks.append(element);
  }

  function detach(track: RemoteTrack) {
    const element = attached.get(track);
    if (!element) return;
    track.detach(element);
    element.remove();
    attached.delete(track);
  }

  function subscribe(publication: RemoteTrackPublication, participant: RemoteParticipant) {
    if (connected && isRelay(participant) && publication.kind === Track.Kind.Audio) {
      publication.setSubscribed(true);
      if (publication.track) attach(publication.track, publication, participant);
    }
  }

  function subscribeParticipant(participant: RemoteParticipant) {
    for (const publication of participant.audioTrackPublications.values()) subscribe(publication, participant);
  }

  function updatePlayback() {
    if (connected) onAudioStatus(room.canPlaybackAudio && (!context || context.state === 'running'));
  }

  function disconnected(reason?: DisconnectReason) {
    if (!connected) return;
    clean();
    onDisconnected(reason === DisconnectReason.DUPLICATE_IDENTITY);
  }

  function clean() {
    disposed = true;
    connected = false;
    microphone?.stop();
    microphone = undefined;
    for (const track of attached.keys()) detach(track);
    context?.removeEventListener('statechange', updatePlayback);
    room.off(RoomEvent.TrackPublished, subscribe)
      .off(RoomEvent.ParticipantConnected, subscribeParticipant)
      .off(RoomEvent.TrackSubscribed, attach)
      .off(RoomEvent.TrackUnsubscribed, detach)
      .off(RoomEvent.AudioPlaybackStatusChanged, updatePlayback)
      .off(RoomEvent.Disconnected, disconnected);
  }

  context?.addEventListener('statechange', updatePlayback);
  room.on(RoomEvent.TrackPublished, subscribe)
    .on(RoomEvent.ParticipantConnected, subscribeParticipant)
    .on(RoomEvent.TrackSubscribed, attach)
    .on(RoomEvent.TrackUnsubscribed, detach)
    .on(RoomEvent.AudioPlaybackStatusChanged, updatePlayback)
    .on(RoomEvent.Disconnected, disconnected);

  return {
    participantSid: () => connected ? room.localParticipant.sid : '',
    async connect(voice: GuestVoice) {
      await room.connect(voice.url, voice.token, {
        autoSubscribe: false, maxRetries: 0, websocketTimeout: 10_000, peerConnectionTimeout: 10_000,
      });
      if (disposed) return;
      if (room.name !== voice.room) throw new Error('Unexpected voice guest room');
      connected = true;
      for (const participant of room.remoteParticipants.values()) subscribeParticipant(participant);
      updatePlayback();
    },
    async startAudio() {
      if (context && context.state !== 'running') void context.resume().catch(() => {});
      await room.startAudio();
      updatePlayback();
    },
    async toggleMic(): Promise<boolean> {
      if (!connected) return false;
      if (microphone) {
        const track = microphone;
        microphone = undefined;
        track.stop();
        await room.localParticipant.unpublishTrack(track, true);
        return false;
      }
      const track = await createLocalAudioTrack();
      if (!connected) {
        track.stop();
        return false;
      }
      microphone = track;
      try {
        await room.localParticipant.publishTrack(track, { source: Track.Source.Microphone });
        return connected;
      } catch (error) {
        track.stop();
        if (microphone === track) microphone = undefined;
        throw error;
      }
    },
    close() {
      if (disposed) return;
      clean();
      void room.disconnect(true).catch(() => {});
    },
  };
}
