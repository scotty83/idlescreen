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

// How the light runs, by the board's setting: a whole day every twenty minutes,
// so that anyone who sees the view in office hours sees all of it; the sun
// outside; or night throughout. The short day is read off the clock, so boards
// side by side agree and one that restarts carries on.
export const DAY_LONG = 20 * 60000;
export function moodNow(light, date, loc) {
  if (light === 'night') return { day: 0, gold: 0, night: 1 };
  if (light === 'real') return moodAt(sunAltitude(date, loc?.lat ?? 40.75, loc?.lon ?? -73.99));
  return moodAt(3 + 25 * Math.sin(date.getTime() / DAY_LONG * 2 * Math.PI));
}

// Separate dawn from dusk even if the board is in another time zone.
// Fade the effect near a polar sunrise where the sun barely climbs.
export function morningLight(light, date, loc) {
  if (light === 'night') return 0;
  if (light !== 'real') return ease(0, 0.5, Math.cos(date.getTime() / DAY_LONG * 2 * Math.PI));
  const lat = loc?.lat ?? 40.75, lon = loc?.lon ?? -73.99;
  const height = ms => sunAltitude(new Date(date.getTime() + ms), lat, lon);
  return ease(0, 1, height(300000) - height(-300000));
}

// The dial follows the same twenty-minute day as the sun. Fixed night
// still tells board time, as does a ride following the local sun.
export function stationHour(light, date) {
  if (light === 'cycle') return (6 + date.getTime() % DAY_LONG / DAY_LONG * 24) % 24;
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

// Whether the cabin's lamps are due to burn. In the short day they go out at ten at
// night and come on again at five, with the first light: as there, the hour is read
// off the clock (its sun rises at six). By the other settings they burn throughout.
export function lampsDue(light, date) {
  if (light === 'real' || light === 'night') return true;
  const hour = stationHour('cycle', date);
  return hour >= 5 && hour < 22;
}

// Norway has a winter: snow lies from the middle of November to the end of March.
export function isWinter(date) {
  const m = date.getMonth();
  return m === 11 || m < 3 || (m === 10 && date.getDate() >= 15);
}

// The same, unless the board's setting says snow always or never.
export const snowLies = (snow, date) => snow === 'always' || (snow !== 'never' && isWinter(date));

export function moodName(m) {
  if (m.night > 0.5) return 'Night';
  return m.gold > 0.5 ? 'Golden hour' : 'Day';
}

const LOOKS = {
  norway: {
    day: { sun: [1.0, 0.97, 0.9], amb: [0.5, 0.57, 0.66], haze: [0.74, 0.85, 0.94], card: [0.90, 1.0, 0.97], wall: [0.97, 0.96, 0.95], dir: [-0.55, 0.62, 0.45], thick: 0.00021, water: [0.11, 0.25, 0.33] },
    gold: { sun: [1.42, 0.92, 0.56], amb: [0.44, 0.49, 0.64], haze: [0.80, 0.72, 0.78], card: [0.90, 0.86, 0.84], wall: [0.94, 0.85, 0.82], dir: [-0.82, 0.3, 0.3], thick: 0.00015, water: [0.13, 0.19, 0.3] },
    night: { sun: [0.40, 0.475, 0.60], amb: [0.185, 0.24, 0.33], haze: [0.16, 0.235, 0.345], card: [0.34, 0.43, 0.56], wall: [0.34, 0.43, 0.56], dir: [-0.5, 0.6, 0.35], thick: 0.00019, water: [0.02, 0.05, 0.1] },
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
    sun: mix('sun'), amb: mix('amb'), haze: mix('haze'), card: mix('card'), wall: mix('wall'), thick: mix('thick'), water: mix('water'),
    dir: dir.map((v) => v / len), lit: Math.min(1, mood.night + mood.gold * 0.35),
  };
}

// Long quiet intervals between displays, with smaller surges within one.
// The same strength lights the sky, snow and carriage.
export function auroraAt(clock) {
  const wave = Math.sin(clock / 47) + 0.55 * Math.sin(clock / 19);
  return 0.12 + 1.12 * ease(-1.35, 0.45, wave);
}
