import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { mapMtaAlerts, isMtaFeed, MAX_ALERTS } from '../worker/src/alerts.js';
import { mapNjtMessages } from '../worker/src/njt.js';
import { filterByCats } from '../site/js/widgets/art.js';

const fixture = async (name) =>
  JSON.parse(await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

describe('mapMtaAlerts', () => {
  it('digests the recorded subway feed: active only, routes, clean headers', async () => {
    const json = await fixture('mta-alerts-subway.json');
    const nowSec = json.entity[0].alert.active_period[0].start + 60;
    const alerts = mapMtaAlerts(json, nowSec);
    expect(alerts.length).toBeGreaterThan(0);
    for (const a of alerts) {
      expect(Array.isArray(a.routes)).toBe(true);
      expect(a.header.length).toBeGreaterThan(10);
      expect(a.header.startsWith('[')).toBe(false); // route tokens stripped
    }
  });
  it('drops alerts whose active window has passed', () => {
    const json = { entity: [{ alert: { active_period: [{ start: 100, end: 200 }], informed_entity: [{ route_id: 'A' }], header_text: { translation: [{ text: 'old news here', language: 'en' }] } } }] };
    expect(mapMtaAlerts(json, 500)).toEqual([]);
    expect(mapMtaAlerts(json, 150)).toHaveLength(1);
  });
  it('carries the end of the period that is active now, and nothing when no period ends', () => {
    const mk = (active_period, text = 'Delays on the line here.') => ({ alert: {
      ...(active_period && { active_period }),
      informed_entity: [{ route_id: 'A' }],
      header_text: { translation: [{ text, language: 'en' }] },
    } });
    // Overnight work on two nights: tonight's end, not the window's last.
    const nights = [{ start: 100, end: 200 }, { start: 1100, end: 1200 }];
    expect(mapMtaAlerts({ entity: [mk(nights)] }, 150)[0].until).toBe(200);
    expect(mapMtaAlerts({ entity: [mk(nights)] }, 1150)[0].until).toBe(1200);
    expect(mapMtaAlerts({ entity: [mk(nights)] }, 500)).toEqual([]); // between nights: not active
    // Overlapping active periods: the latest end. An active open one: no end.
    expect(mapMtaAlerts({ entity: [mk([{ start: 100, end: 300 }, { start: 120, end: 250 }])] }, 150)[0].until).toBe(300);
    expect('until' in mapMtaAlerts({ entity: [mk([{ start: 100, end: 300 }, { start: 120 }])] }, 150)[0]).toBe(false);
    // A period that starts before the active one ends carries the alert on,
    // even if it had not started yet; one after a gap does not.
    expect(mapMtaAlerts({ entity: [mk([{ start: 100, end: 200 }, { start: 180, end: 300 }])] }, 150)[0].until).toBe(300);
    expect(mapMtaAlerts({ entity: [mk([{ start: 100, end: 200 }, { start: 200, end: 300 }, { start: 290, end: 400 }])] }, 150)[0].until).toBe(400);
    expect('until' in mapMtaAlerts({ entity: [mk([{ start: 100, end: 200 }, { start: 180 }])] }, 150)[0]).toBe(false);
    // No periods at all is always active, and never ends.
    expect('until' in mapMtaAlerts({ entity: [mk(undefined)] }, 150)[0]).toBe(false);
    // A period's last second is still inside it.
    expect(mapMtaAlerts({ entity: [mk(nights)] }, 200)[0].until).toBe(200);
  });
  it('keeps the latest end when rows merge by header, and an open-ended entity leaves the row open', () => {
    const mk = (route, active_period) => ({ alert: {
      ...(active_period && { active_period }),
      informed_entity: [{ route_id: route }],
      header_text: { translation: [{ text: 'Same alert text for both.', language: 'en' }] },
    } });
    const later = mapMtaAlerts({ entity: [mk('A', [{ start: 0, end: 300 }]), mk('C', [{ start: 0, end: 900 }])] }, 100);
    expect(later).toHaveLength(1);
    expect(later[0]).toMatchObject({ routes: ['A', 'C'], until: 900 });
    const earlierSecond = mapMtaAlerts({ entity: [mk('A', [{ start: 0, end: 900 }]), mk('C', [{ start: 0, end: 300 }])] }, 100);
    expect(earlierSecond[0].until).toBe(900);
    for (const entity of [[mk('A', [{ start: 0, end: 300 }]), mk('C')], [mk('A'), mk('C', [{ start: 0, end: 300 }])]]) {
      expect('until' in mapMtaAlerts({ entity }, 100)[0]).toBe(false);
    }
  });
  it('dedupes repeated headers', () => {
    const entity = (route) => ({ alert: { informed_entity: [{ route_id: route }], header_text: { translation: [{ text: 'Same alert text for both.', language: 'en' }] } } });
    expect(mapMtaAlerts({ entity: [entity('A'), entity('C')] }, 0)).toHaveLength(1);
  });
  it('carries the informed stations so cards can judge relevance', () => {
    // Live LIRR shape: "first four cars to exit at Forest Hills" is tagged
    // route 12 (City Terminal) + stop 55 (Forest Hills).
    const json = { entity: [{ alert: {
      informed_entity: [{ route_id: '12' }, { stop_id: '55' }, { stop_id: '55' }, { route_id: '12', stop_id: '56' }],
      header_text: { translation: [{ text: 'You must be in the first four cars to exit at Forest Hills.', language: 'en' }] },
    } }] };
    const [row] = mapMtaAlerts(json, 0);
    expect(row.routes).toEqual(['12']);
    expect(row.stops).toEqual(['55', '56']);
  });
  it('classifies station-local notices by the Mercury alert type', () => {
    // Live MNR shape 2026-07-31: "Riverdale station north end access is
    // restricted" is alert_type "Station Notice", tagged route 1 + stop 16 —
    // branch-relevant by tag, station-local by nature.
    const mk = (alert_type) => ({ alert: {
      'transit_realtime.mercury_alert': { alert_type },
      informed_entity: [{ route_id: '1' }, { stop_id: '16' }],
      header_text: { translation: [{ text: 'Riverdale station north end access is restricted.', language: 'en' }] },
    } });
    expect(mapMtaAlerts({ entity: [mk('Station Notice')] }, 0)[0].kind).toBe('station');
    expect(mapMtaAlerts({ entity: [mk('Delays')] }, 0)[0].kind).toBe('service');
    // No Mercury extension at all: default to service, the show-by-branch side.
    const bare = { alert: { informed_entity: [{ route_id: '1' }], header_text: { translation: [{ text: 'Delays on the line here.', language: 'en' }] } } };
    expect(mapMtaAlerts({ entity: [bare] }, 0)[0].kind).toBe('service');
  });
  it('carries the long description so a tapped banner can show the whole story', () => {
    const json = { entity: [{ alert: {
      informed_entity: [{ route_id: '1' }],
      header_text: { translation: [{ text: 'Riverdale station north end access is restricted.', language: 'en' }] },
      description_text: { translation: [{ text: 'Use the main entrance at W 254 St &amp; allow extra time.', language: 'en' }] },
    } }] };
    const [row] = mapMtaAlerts(json, 0);
    expect(row.body).toBe('Use the main entrance at W 254 St & allow extra time.');
    // No description: body is an empty string, not undefined (stable shape).
    const bare = { entity: [{ alert: { informed_entity: [], header_text: { translation: [{ text: 'Delays everywhere today.', language: 'en' }] } } }] };
    expect(mapMtaAlerts(bare, 0)[0].body).toBe('');
  });
  it('ranks the digest before capping it, so a cap drops station notices first', () => {
    // A meltdown's worth of station notices listed ahead of one suspension:
    // the old cut kept the first thirty in feed order and lost the suspension.
    const notice = (i) => ({ alert: {
      'transit_realtime.mercury_alert': { alert_type: 'Station Notice' },
      informed_entity: [{ route_id: 'A', stop_id: `A${i}` }],
      header_text: { translation: [{ text: `The elevator at station ${i} is out of service.`, language: 'en' }] },
    } });
    const service = (text) => ({ alert: {
      informed_entity: [{ route_id: 'A' }],
      header_text: { translation: [{ text, language: 'en' }] },
    } });
    const entity = [
      ...Array.from({ length: 70 }, (_, i) => notice(i)),
      service('[A] trains are running with delays.'),
      service('No [A] trains between Jay St-MetroTech and Euclid Av.'),
    ];
    const out = mapMtaAlerts({ entity }, 0);
    expect(MAX_ALERTS).toBe(60);
    expect(out).toHaveLength(60);
    expect(out[0].header).toBe('No [A] trains between Jay St-MetroTech and Euclid Av.');
    expect(out[1].header).toBe('trains are running with delays.'); // its leading route token stripped
    // The notices that remain are the first 58 the feed listed, in its order.
    expect(out.slice(2).map((a) => a.header)).toEqual(
      Array.from({ length: 58 }, (_, i) => `The elevator at station ${i} is out of service.`),
    );
  });
  it('unions stops for entities sharing a header, like routes', () => {
    const entity = (stop) => ({ alert: { informed_entity: [{ stop_id: stop }], header_text: { translation: [{ text: 'Elevator outage at this station.', language: 'en' }] } } });
    const out = mapMtaAlerts({ entity: [entity('55'), entity('89'), entity('55')] }, 0);
    expect(out).toHaveLength(1);
    expect(out[0].stops.sort()).toEqual(['55', '89']);
  });
});

describe('mapNjtMessages', () => {
  it('repairs NJT\'s mangled dashes: a floating question mark is never punctuation', () => {
    // NJT's CMS pushes em dashes through a legacy charset and substitutes '?'
    // ("BTS Concerts ? Saturday", live 2026-07-31). English never puts a space
    // BEFORE a question mark, so the spaced form is unambiguous damage; a real
    // question keeps its mark.
    const out = mapNjtMessages({ STATIONMSGS: [
      { MSG_TEXT: 'Rail Service for BTS Concerts ? Saturday, August 1, 2026' },
      { MSG_TEXT: 'Have questions? Visit njtransit.com for details.' },
    ] });
    expect(out[0].header).toBe('Rail Service for BTS Concerts – Saturday, August 1, 2026');
    expect(out[1].header).toBe('Have questions? Visit njtransit.com for details.');
  });
  it('repairs NJT\'s lost apostrophes, and leaves a question that runs on alone', () => {
    // The same charset damage, live 2026-12: "New Year?s".
    const out = mapNjtMessages({ STATIONMSGS: [
      { MSG_TEXT: 'New Year?s Day schedule in effect. Don?t forget: we?re, you?ve, we?ll, it?d, I?m.' },
      { MSG_TEXT: 'NEW YEAR?S EVE SERVICE' },
      { MSG_TEXT: 'Train delayed?call 973-275-5555. Questions?Visit njtransit.com' },
    ] });
    expect(out[0].header).toBe('New Year\u2019s Day schedule in effect. Don\u2019t forget: we\u2019re, you\u2019ve, we\u2019ll, it\u2019d, I\u2019m.');
    expect(out[1].header).toBe('NEW YEAR\u2019S EVE SERVICE');
    expect(out[2].header).toBe('Train delayed?call 973-275-5555. Questions?Visit njtransit.com');
  });
  it('strips html and empty messages', () => {
    const out = mapNjtMessages({ STATIONMSGS: [
      { MSG_TEXT: '<p>Track work <strong>this weekend</strong>.</p>' },
      { MSG_TEXT: '  ' },
    ]});
    expect(out).toHaveLength(1);
    expect(out[0].header).toBe('Track work this weekend .');
    expect(out[0].header).not.toContain('<');
  });
});

describe('filterByCats', () => {
  const manifest = [
    { title: 'a', cat: 'european' },
    { title: 'b', cat: 'american' },
    { title: 'c', cat: 'asian' },
    { title: 'd' }, // uncategorized always passes
  ];
  it('filters to selected categories, keeps uncategorized', () => {
    expect(filterByCats(manifest, ['asian']).map((a) => a.title)).toEqual(['c', 'd']);
    expect(filterByCats(manifest, [])).toHaveLength(4);
    expect(filterByCats(manifest, undefined)).toHaveLength(4);
  });
  it('never filters to an empty slideshow', () => {
    expect(filterByCats([{ title: 'x', cat: 'european' }], ['asian'])).toHaveLength(1);
  });
});

describe('isMtaFeed', () => {
  const header = { gtfs_realtime_version: '2.0', timestamp: 1797827218 };
  it('takes the real feed, and one whose empty entity list was left out', () => {
    expect(isMtaFeed({ header, entity: [{ id: '1', alert: {} }] })).toBe(true);
    expect(isMtaFeed({ header, entity: [] })).toBe(true);
    expect(isMtaFeed({ header })).toBe(true);
  });
  it('refuses a body that is not a feed, so it cannot be read as no alerts', () => {
    expect(isMtaFeed({})).toBe(false);
    expect(isMtaFeed(null)).toBe(false);
    expect(isMtaFeed({ message: 'Internal server error' })).toBe(false);
    expect(isMtaFeed({ header: { gtfs_realtime_version: false }, entity: [] })).toBe(false);
    expect(isMtaFeed({ header, entity: {} })).toBe(false);
    expect(isMtaFeed({ header, entity: ['error'] })).toBe(false);
  });
});
