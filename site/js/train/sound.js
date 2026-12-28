// A ride starts silent. Only a tap on the speaker opens an audio device
// and fetches the loop. The settings preview never has a speaker.
import { MUTED_ICON, SOUND_ICON } from '../icons.js';
import { SPEED } from './ride.js';

export function trainSound(gear, distance) {
  if (!globalThis.AudioContext) return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'gear gear--sound';
  let current = null, high = 0, low = 0;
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
      // Keep the open-water sound flat. Trees soften the top end, while
      // a train across the inlet brings up just the low rolling notes.
      const treble = context.createBiquadFilter(), rumble = context.createBiquadFilter();
      treble.type = 'highshelf'; treble.frequency.value = 820;
      rumble.type = 'peaking'; rumble.frequency.value = 155; rumble.Q.value = 0.85;
      treble.gain.value = high;
      rumble.gain.value = low;
      source.connect(treble);
      treble.connect(rumble);
      rumble.connect(level);
      level.connect(context.destination);
      level.gain.value = 0;
      level.gain.setTargetAtTime(0.56, context.currentTime, 0.22);
      // Join the loop where the wheels are, including after a mute.
      source.start(0, (distance() / SPEED) % buffer.duration);
      current.high = high;
      current.low = low;
      current.level = level;
      current.treble = treble;
      current.rumble = rumble;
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
    move(lift, forest, passing) {
      // Keep the latest scene while muted or decoding, ready for the first sample.
      high = -3.2 * forest;
      low = 2.6 * passing;
      if (!current?.level) return;
      const now = current.context.currentTime;
      if (now < current.next) return;
      current.next = now + 0.08;
      current.level.gain.setTargetAtTime(0.56 + 0.08 * Math.min(1, Math.abs(lift)), now, 0.09);
      if (current.high !== high) {
        current.treble.gain.setTargetAtTime(high, now, 0.75);
        current.high = high;
      }
      if (current.low !== low) {
        current.rumble.gain.setTargetAtTime(low, now, 0.45);
        current.low = low;
      }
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
