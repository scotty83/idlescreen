// How the carriage rides. The track pushes, and everything hung on springs
// answers in its own time: the carriage itself, which tilts the view outside
// against the frame of the window, and in some cabins a tassel or a flower.
// The push belongs to the place, not the moment, so what stands farther along
// the carriage feels it a little later.

const TAU = 2 * Math.PI;
const WAVES = [[4.3, 0.42, 0], [6.9, 0.5, 1.7], [10.7, 0.5, 3.1], [17.3, 0.45, 5.2]]; // metres long, how strong, where it starts
const POINTS = 270; // metres of line that hold one set of points
const WHEELS = [[0, 1], [14, 0.55]]; // the carriage's, fore and aft: metres behind, how much is felt of them

// The push at `x` metres along the line. About -1 to 1, in stretches rougher and
// smoother, but for a jolt where there are points in the track.
export function rough(x) {
  const lively = 0.6 + 0.4 * Math.sin(x / 61) * Math.sin(x / 173 + 1);
  let push = 0;
  for (const [long, much, from] of WAVES) push += much * Math.sin(TAU * x / long + from);
  push *= lively;
  for (const [late, much] of WHEELS) {
    const i = Math.floor((x - late) / POINTS), luck = Math.abs(Math.sin(i * 127.1 + 3.3) * 43758.5453) % 1;
    const off = (x - late - (i + 0.2 + 0.6 * luck) * POINTS) / 0.55;
    push += (luck < 0.5 ? -1.8 : 1.8) * much * Math.exp(-off * off);
  }
  return push;
}

// Something hung or sprung that would swing `hz` times a second if left alone,
// and how soon it settles (`drag`: 1 is at once, without swinging past). Takes the
// time gone by and the push on it, and answers where it is.
export function spring(hz, drag) {
  const w = TAU * hz;
  let at = 0, going = 0;
  return (dt, push) => {
    const steps = Math.ceil(dt * 240);
    for (let n = 0; n < steps; n++) {
      going += (w * w * (push - at) - 2 * drag * w * going) * dt / steps;
      at += going * dt / steps;
    }
    return at;
  };
}
