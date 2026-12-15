import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createNativeShareSession } from '../nativeShareCore';
import { React, click, environment, load, noop, sourceOf } from './R171.phoneHarness';

it('возврат панели из ЛС сохраняет звук нативного показа до явной остановки стрима', async () => {
  await environment(async (host, render) => {
    const state = { nativeSharing: false };
    const stopped: string[] = [];
    const session = createNativeShareSession({
      getSharing: () => state.nativeSharing,
      setSharing: value => { state.nativeSharing = value; },
      stopCapture: async () => { stopped.push('video'); },
    });
    // В нативном показе видео принадлежит #screen, а системный звук — основному участнику.
    const localParticipant = {
      getTrackPublication: (source: string) =>
        source === 'screen-audio' && session.hasAudio() ? { isMuted: false } : undefined,
    };
    const room = { localParticipant };
    const { VoiceControls } = load<typeof import('./VoiceControls')>(
      new URL('./VoiceControls.tsx', import.meta.url), sourceOf('VoiceControls'), {
        '@livekit/components-react': {
          useLocalParticipant: () => ({ localParticipant, isScreenShareEnabled: false }),
          useRoomContext: () => room,
        },
        'livekit-client': { Track: { Source: { ScreenShareAudio: 'screen-audio' } } },
        '../store': { useStore: (select: (s: typeof state) => unknown) => select(state), voiceIsHere: () => false },
        '../nativeShareSession': {
          hasNativeAudio: session.hasAudio, stopNativeAudio: session.stopAudio, stopNativeShare: session.stop,
        },
        '../nativeStreamAudio': {
          setHotkeyKeys: noop, setHotkeyMouseMask: noop, onNativeKeyHotkey: () => noop, onNativeMouseHotkey: () => noop,
        },
        '../hotkeys': {
          isDesktop: () => true, isMobile: () => false, getHotkeys: () => ({}), subscribeHotkeys: () => noop,
          comboToKeyPacked: noop, mouseButtonOf: noop,
        },
        '../voiceSelf': { toggleSelfMute: noop, toggleSelfDeafen: noop },
        '../usePttMicButton': { usePttMicButton: () => ({}) },
        './Icon': { Icon: () => null },
        './Activities': { ActivitiesButton: () => null },
        './VoiceChannelView': { VoicePlaybackButton: () => null },
      },
    );
    const panel = (wide: boolean) => React.createElement(VoiceControls, { wide, screenOnly: true });
    await render(panel(true));
    session.markSharing({ sourceId: 'screen', isWindow: false });
    session.setAudioStop(async () => { stopped.push('audio'); });
    for (const wide of [false, true]) {
      await render(React.createElement('div'));
      await render(panel(wide));
      assert.deepEqual(stopped, []);
      assert.ok(session.isSharing() && session.hasAudio());
    }
    await click(host, 'button[title="Завершить показ экрана"]');
    assert.deepEqual(stopped, ['video', 'audio']);
    assert.ok(!session.isSharing() && !session.hasAudio());
  });
});
