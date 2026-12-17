// Builds site/data/ferry.json from NYC Ferry's static GTFS: the landing list,
// which Settings offers and the card names its landing from until the first
// digest arrives. Trips and routes are no longer bundled: the worker reads the
// schedule itself and sends each trip's route and headsign with the departures
// (worker/src/ferry.js), because NYC Ferry republishes the schedule often and
// reassigns trip ids between editions, which left a bundled trips map quietly
// wrong. Read with the worker's own parser, so the two landing lists agree.
// Run whenever a landing opens, closes or is renamed: a stale list only offers
// an old name in Settings, and the card takes the digest's names first.
// Run: node tools/build-ferry-data.js
import { writeFile } from 'node:fs/promises';
import { SCHEDULE_URL, parseFerrySchedule } from '../worker/src/ferryschedule.js';

const OUT = new URL('../site/data/ferry.json', import.meta.url);

const res = await fetch(SCHEDULE_URL);
if (!res.ok) throw new Error(`nycferry gtfs ${res.status}`);
// Throws on an implausibly small schedule (fewer than 20 landings or 500 ferry
// trips), the same floor the worker holds an edition to.
const sched = await parseFerrySchedule(new Uint8Array(await res.arrayBuffer()));

await writeFile(OUT, JSON.stringify({ stops: sched.landings }, null, 1));
console.log(`ferry: ${sched.landings.length} landings (schedule ${sched.version || 'unversioned'}, ${sched.trips.length} trips)`);
