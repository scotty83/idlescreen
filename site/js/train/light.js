// What the light outside is doing: three looks (day, golden hour, moonlight)
// and the sun's real height deciding how much of each is on the glass. Every
// colour in the view comes from here, so sky, haze, ground and cabin agree.

const DEG = Math.PI / 180;

// The sun's height above the horizon in degrees. Good to about half a degree,
// which is a couple of minutes of dusk.
export function sunAltitude(date, lat, lon) {
  const days = date.getTime() / 86400000 - 10957.5; // since J2000
  const mean = (357.529 + 0.98560028 * days) * DEG;
  const lng = (280.459 + 0.98564736 * days + 1.915 * Math.sin(mean) + 0.02 * Math.sin(2 * mean)) * DEG;
  const tilt = 23.439 * DEG;
  const decl = Math.asin(Math.sin(tilt) * Math.sin(lng));
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(lng), Math.cos(lng));
  const sidereal = (280.46062 + 360.98564737 * days + lon) * DEG;
  return Math.asin(Math.sin(lat * DEG) * Math.sin(decl)
    + Math.cos(lat * DEG) * Math.cos(decl) * Math.cos(sidereal - ra)) / DEG;
}

const ease = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Weights of the three looks, always summing to one.
export function moodAt(altitude) {
  const up = ease(-9, -2, altitude); // night gives way to the horizon glow
  const high = ease(6, 15, altitude); // and that to plain day
  return { day: up * high, gold: up * (1 - high), night: 1 - up };
}

// Norway has a winter: snow lies from the middle of November to the end of March.
export function isWinter(date) {
  const m = date.getMonth();
  return m === 11 || m < 3 || (m === 10 && date.getDate() >= 15);
}

export function moodName(m) {
  if (m.night > 0.5) return 'Night';
  return m.gold > 0.5 ? 'Golden hour' : 'Day';
}

const LOOKS = {
  norway: {
    day: { sun: [1.0, 0.97, 0.9], amb: [0.5, 0.57, 0.66], haze: [0.74, 0.85, 0.94], card: [0.90, 1.0, 0.97], dir: [-0.55, 0.62, 0.45], thick: 0.00021, water: [0.11, 0.25, 0.33] },
    gold: { sun: [1.12, 0.72, 0.46], amb: [0.44, 0.46, 0.60], haze: [0.93, 0.74, 0.70], card: [0.90, 0.86, 0.84], dir: [-0.82, 0.3, 0.3], thick: 0.00015, water: [0.13, 0.19, 0.3] },
    night: { sun: [0.29, 0.38, 0.53], amb: [0.12, 0.17, 0.28], haze: [0.12, 0.20, 0.33], card: [0.25, 0.35, 0.50], dir: [-0.5, 0.6, 0.35], thick: 0.00019, water: [0.02, 0.05, 0.1] },
  },
  midwest: {
    day: { sun: [1.0, 0.97, 0.88], amb: [0.52, 0.56, 0.6], haze: [0.72, 0.85, 0.95], card: [1.0, 1.0, 1.0], dir: [-0.5, 0.68, 0.4], thick: 0.0004, water: [0, 0, 0] },
    gold: { sun: [1.0, 0.7, 0.4], amb: [0.46, 0.42, 0.46], haze: [0.93, 0.66, 0.47], card: [0.98, 0.8, 0.64], dir: [-0.85, 0.26, 0.3], thick: 0.0005, water: [0, 0, 0] },
    night: { sun: [0.28, 0.36, 0.5], amb: [0.12, 0.16, 0.25], haze: [0.12, 0.18, 0.30], card: [0.24, 0.32, 0.46], dir: [-0.5, 0.6, 0.35], thick: 0.0004, water: [0, 0, 0] },
  },
};

// The blended look for a mood. `lit` is how brightly house windows glow.
export function lookFor(route, mood) {
  const set = LOOKS[route];
  const mix = (key) => {
    const one = (i) => (i === undefined
      ? set.day[key] * mood.day + set.gold[key] * mood.gold + set.night[key] * mood.night
      : set.day[key][i] * mood.day + set.gold[key][i] * mood.gold + set.night[key][i] * mood.night);
    return Array.isArray(set.day[key]) ? [one(0), one(1), one(2)] : one();
  };
  const dir = mix('dir'), len = Math.hypot(...dir);
  return {
    sun: mix('sun'), amb: mix('amb'), haze: mix('haze'), card: mix('card'), thick: mix('thick'), water: mix('water'),
    dir: dir.map((v) => v / len), lit: Math.min(1, mood.night + mood.gold * 0.35),
  };
}
