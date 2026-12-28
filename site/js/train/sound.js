// A ride starts silent. Only a tap on the speaker opens an audio device
// and fetches the loop. The settings preview never has a speaker.
import { MUTED_ICON, SOUND_ICON } from '../icons.js';
import { SPEED } from './ride.js';

export function trainSound(gear, distance) {
  if (!globalThis.AudioContext) return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'gear gear--sound';
  let current = null;
  function label(text) {
    button.innerHTML = current ? SOUND_ICON : MUTED_ICON;
    button.setAttribute('aria-label', text);
    button.title = text;
  }

  function mute() {
    if (!current) return;
    const { context, controller } = current;
    current = null;
    controller.abort();
    context.close().catch(() => {});
    label('Unmute train sound');
  }

  async function toggle() {
    if (current) return mute();
    if (document.hidden) return;
    let context;
    try {
      context = new AudioContext();
      const controller = new AbortController();
      current = { context, controller };
      label('Cancel train sound');
      // Resume inside the user gesture, even on a cold network load.
      await context.resume();
      const res = await fetch('assets/train/rail.mp3', { signal: controller.signal });
      if (!res.ok) throw new Error('Train sound unavailable');
      const buffer = await context.decodeAudioData(await res.arrayBuffer());
      if (current?.context !== context) return;
      const source = context.createBufferSource(), level = context.createGain();
      source.buffer = buffer;
      source.loop = true;
      source.connect(level);
      level.connect(context.destination);
      level.gain.value = 0;
      level.gain.setTargetAtTime(0.56, context.currentTime, 0.22);
      // Join the loop where the wheels are, including after a mute.
      source.start(0, (distance() / SPEED) % buffer.duration);
      current.level = level;
      current.next = context.currentTime + 0.8;
      label('Mute train sound');
    } catch {
      if (current?.context !== context) return;
      mute();
      label('Train sound unavailable. Tap to retry');
    }
  }

  function onVisibility() { if (document.hidden) mute(); }
  button.addEventListener('click', toggle);
  gear.addEventListener('click', mute);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', mute);
  label('Unmute train sound');
  gear.before(button);
  return {
    // The same spring that lifts the view gently swells the rolling sound.
    move(lift) {
      if (!current?.level) return;
      const now = current.context.currentTime;
      if (now < current.next) return;
      current.next = now + 0.08;
      current.level.gain.setTargetAtTime(0.56 + 0.08 * Math.min(1, Math.abs(lift)), now, 0.09);
    },
    mute,
    stop() {
      mute();
      button.removeEventListener('click', toggle);
      gear.removeEventListener('click', mute);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', mute);
      button.remove();
    },
  };
}
