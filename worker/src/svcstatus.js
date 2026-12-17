// Public cloud-service status, normalized for the Service Status widget.
// Every endpoint is public — no keys, no auth. A whitelisted registry maps
// service ids to their status APIs (never caller-supplied URLs), one small
// mapper per provider family normalizes to
//   { state: 'ok'|'minor'|'major'|'unknown', note, incidents: [{title, since, update}] }
// and a fetch/parse failure reports 'unknown' — a status board must never
// fake green. Shapes were probe-verified live 2026-07-11 and are pinned by
// the recorded fixtures in test/worker/fixtures/svc-*.json.
// See spec docs/superpowers/specs/2026-07-11-service-status-widget-design.md.

import { htmlToText } from './htmltext.js';

// Every string that reaches the widget goes through htmlToText first: several
// of these feeds (Slack notes, Microsoft messages, AWS event logs, some
// Statuspage bodies) publish incident prose as HTML, and the board escapes at
// render time — so an unsanitized tag prints literally on the wall.
// text() for one-liners, clamp() for incident bodies, firstLine() for Google's
// markdown-ish blob. Sanitize BEFORE truncating, so the budget buys real words.
const text = (s) => htmlToText(s);
const clamp = (s) => htmlToText(s).slice(0, 500);
const firstLine = (s) => htmlToText(s).replace(/\*/g, '').split('\n')[0].slice(0, 140);

export function mapStatuspage(json) {
  const ind = json?.status?.indicator;
  const state = ind === 'none' ? 'ok' : ind === 'minor' || ind === 'maintenance' ? 'minor'
    : ind === 'major' || ind === 'critical' ? 'major' : 'unknown';
  return {
    state,
    note: text(json?.status?.description),
    incidents: (json?.incidents ?? []).slice(0, 3).map((i) => ({
      title: text(i.name),
      since: String(i.started_at ?? i.created_at ?? ''),
      update: clamp(i.incident_updates?.[0]?.body),
    })),
  };
}

export function mapSlack(json) {
  const active = json?.active_incidents ?? [];
  if (!active.length) return { state: json?.status === 'ok' ? 'ok' : 'unknown', note: 'All systems operational', incidents: [] };
  return {
    state: active.some((i) => i.type === 'outage') ? 'major' : 'minor',
    note: text(active[0].title ?? 'Active incident'),
    incidents: active.slice(0, 3).map((i) => ({
      title: text(i.title), since: String(i.date_created ?? ''), update: clamp(i.notes?.[0]?.body),
    })),
  };
}

// ---------------------------------------------------------------------------
// Microsoft 365: a composite row, one consumer half plus one enterprise half.
//
// The old portal.office.com/api/servicestatus/index feed (mapMicrosoft, removed
// 2026-08-02) is decommissioned — a permanent hard 404, so the row had been
// reporting "Status unavailable" for every reader. Microsoft's replacement is
// split in two, and neither half alone is the answer an OFFICE needs:
//   * the consumer feed covers Outlook.com, OneDrive, Teams Free — real, but
//     none of it is what a company runs on;
//   * the enterprise picture only exists behind an authenticated Graph call
//     (serviceAnnouncement), which a keyless public worker cannot make.
// So the row reads both: the consumer feed direct, and for the enterprise half
// whichever of two sources answered — the operator's OWN tenant via Graph when
// three optional secrets are set (see graphConfigured below), otherwise one
// tenant's Graph health republished as static JSON by aguidetocloud.com. Any
// source may be missing without blanking the row; only losing ALL of them
// reports unknown.

// Severity ordering for "worst of". Only present sources are ranked — an absent
// source is dropped entirely rather than counted as a state.
const RANK = { ok: 0, minor: 1, major: 2 };

// 'serviceDegradation' -> 'service degradation', 'Service degradation' -> same.
// Both feeds' vocabularies land on one phrasing, so the note reads identically
// whichever half of Microsoft reported the trouble.
const humanize = (s) => String(s ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().trim();

// The consumer feed's Status enum. Anything unrecognized is NO SIGNAL: it does
// not degrade the row (a new word is not evidence of an outage) and it does not
// paint green either, since a source that says nothing recognizable about any
// service is treated as absent below.
const CONSUMER_STATE = {
  'operational': 'ok', 'available': 'ok', 'service restored': 'ok', 'resolved': 'ok',
  'service degradation': 'minor',
  'service interruption': 'major',
};

// Microsoft Graph's serviceAnnouncement health enums — spoken by BOTH
// enterprise sources, since the mirror is republishing exactly this vocabulary.
// 'investigating' is Microsoft admitting it does not yet know, which an office
// feels as trouble, so it degrades rather than reads green. Graph serves these
// PascalCase live ("ServiceOperational") and camelCase in its docs; humanize()
// flattens both, and anything unlisted is no signal rather than a guess.
const MIRROR_STATE = {
  serviceoperational: 'ok', servicerestored: 'ok', resolved: 'ok', falsepositive: 'ok',
  postincidentreviewpublished: 'ok', investigationsuspended: 'ok',
  servicedegradation: 'minor', investigating: 'minor',
  extendedrecovery: 'minor', restoringservice: 'minor',
  serviceinterruption: 'major',
};

// The workloads an office actually FEELS. The mirror carries 33 services, most
// of which (Defender, Purview, Intune, Power BI...) are an admin's problem and
// not a reason to paint the board's Microsoft row amber — a permanent yellow
// from some back-office workload would make the signal worthless, the same
// lesson Webex's maintenance filter learned. Non-core trouble still appears in
// incidents; it just does not set the row's state.
// Matched on Microsoft's own service names, lowercased and trimmed (the mirror
// ships "Microsoft Clipchamp " with a trailing space, so trimming is required).
// The same strings serve a tenant's direct Graph answer, since the mirror is
// republishing exactly those names.
// 'onedrive for business' is Microsoft's older name for the same workload and
// is accepted in case the mirror reverts to it.
const M365_CORE = new Set([
  'exchange online',
  'microsoft teams',
  'sharepoint online',
  'microsoft onedrive',
  'onedrive for business',
  'microsoft 365 suite',
]);

// Past this age the mirror is not evidence of anything. It republishes on a ~2h
// cadence, so 6h means its publisher has missed several runs — and a stale copy
// must never claim green (the outage may have started after it froze) NOR red
// (the incident may be long resolved). Absent is the honest answer.
const MIRROR_MAX_AGE_MS = 6 * 3600e3;

// One entry per degraded workload, from both halves. Higher than the 3 the
// single-source adapters keep: a real Microsoft incident routinely lights four
// or five workloads at once, and the expanded ledger is exactly where a reader
// goes to see the whole picture.
const M365_INCIDENT_CAP = 6;

// Microsoft's own split, from serviceHealthIssue.classification ('advisory' |
// 'incident' | 'unknownFutureValue'), and the mirror republishes the same word.
// An ADVISORY is a narrow, long-running known issue; Microsoft leaves them open
// for months, so rendering one like a live outage is what kept this row
// permanently amber (measured 2026-08-27: 14 of 15 open issues were advisories,
// the oldest 58 days old, against exactly one real incident). Only incidents
// set the row's state now; advisories still ride along for the tap view.
//
// Anything that is not literally 'advisory' counts as an incident, including a
// missing value and 'unknownFutureValue'. A status board must never fake green,
// so an unrecognized classification errs toward reporting, the same reading
// every other unknown in this file takes.
const isAdvisory = (c) => humanize(c) === 'advisory';

// Advisories are one compact line each (name, feature, date), so the ledger can
// carry more of them than it can full incident paragraphs. A backlog longer
// than this is a Microsoft problem, not a board problem.
const M365_ADVISORY_CAP = 8;

// Returns null (source ABSENT) rather than a state when the payload is not the
// shape this feed promises — a top-level ARRAY of service rows. An object here
// means Microsoft reshaped the endpoint, and guessing at a reshaped payload is
// how a status board fakes green.
export function mapM365Consumer(json) {
  if (!Array.isArray(json) || !json.length) return null;
  const rows = json.filter((r) => r && typeof r.Status === 'string' && typeof r.ServiceDisplayName === 'string');
  if (!rows.length) return null;
  const graded = rows
    .map((r) => ({ row: r, state: CONSUMER_STATE[humanize(r.Status)] }))
    .filter((g) => g.state);
  if (!graded.length) return null; // nothing recognizable said about any service
  const bad = graded.filter((g) => g.state !== 'ok').sort((a, b) => RANK[b.state] - RANK[a.state]);
  if (!bad.length) return { state: 'ok', note: 'All systems operational', incidents: [] };
  return {
    state: bad[0].state,
    note: `${text(bad[0].row.ServiceDisplayName)}: ${humanize(bad[0].row.Status)}`,
    incidents: bad.map(({ row }) => ({
      title: `${text(row.ServiceDisplayName)}: ${humanize(row.Status)}`,
      // Deliberately no timestamp: LastUpdatedTime churns on EVERY request
      // (it is the response's own clock, not the incident's), so showing it
      // would tell a reader every outage started seconds ago.
      since: '',
      update: clamp(row.Message || row.Title),
    })),
  };
}

// Both enterprise sources say the same two things in different field names: a
// list of workloads carrying a Graph health enum, and a list of open issues
// whose prose belongs to the workload each one names. Grading them here rather
// than twice is what keeps the two paths honest — the core-set rule, the
// core-first sort and the note wording are one implementation, so a correction
// to either source's verdict can't quietly drift from the other's.
// Takes already-normalized rows: workloads [{name, status}] and open issues
// [{name, since, update}]. Returns null (source ABSENT) when nothing in the
// payload graded, which is a source saying nothing recognizable rather than a
// source saying "fine".
function gradeM365Workloads(workloads, openIssues) {
  const graded = workloads
    .map((w) => ({ ...w, state: MIRROR_STATE[humanize(w.status).replace(/ /g, '')] }))
    .filter((g) => g.state && g.name);
  if (!graded.length) return null;

  // Core workloads lead, then severity. The row's note names the worst core
  // finding, so that same workload must be the first thing a tap reveals —
  // sorting by severity alone put a back-office incident above the Exchange
  // outage the row was actually reporting.
  const isCore = (g) => M365_CORE.has(g.name.toLowerCase());
  const bad = graded.filter((g) => g.state !== 'ok')
    .sort((a, b) => (isCore(b) - isCore(a)) || (RANK[b.state] - RANK[a.state]));

  const issuesFor = (g) => openIssues.filter((i) => i.name.toLowerCase() === g.name.toLowerCase());

  // A degraded workload is ADVISORY-ONLY when it has open issues and every one
  // of them is an advisory. Two cases deliberately fall the other way:
  // a workload with no matching issue at all (the verdict is unexplained, and
  // an unexplained degradation is reported rather than hushed), and a mixed
  // workload carrying both kinds (the incident is the part a reader feels).
  // A MAJOR workload is never hushed, whatever its issues are classified as.
  // serviceInterruption is Microsoft saying users cannot access the service and
  // that it reproduces consistently; no classification outranks that, and a
  // board that swallowed it to keep a tidy row would be faking green on the one
  // state that matters most. The advisory split exists to stop a permanent
  // amber, not to buy silence on an outage.
  const advisoryOnly = (g) => {
    if (g.state === 'major') return false;
    const mine = issuesFor(g);
    return mine.length > 0 && mine.every((i) => isAdvisory(i.classification));
  };

  // The issue only supplies prose, a start time and a feature name; the
  // workload's own verdict is what titles the row.
  const rowFor = (g) => {
    const issue = issuesFor(g)[0];
    return {
      title: `${text(g.name)}: ${humanize(g.status)}`,
      since: String(issue?.since ?? ''),
      update: clamp(issue?.update),
      service: text(g.name),
      feature: text(issue?.feature ?? ''),
    };
  };

  const incidentRows = bad.filter((g) => !advisoryOnly(g));
  const incidents = incidentRows.map(rowFor);
  const advisories = bad.filter(advisoryOnly).map(rowFor);

  // Only incident-backed workloads set the state. A row whose whole trouble is
  // advisories reads Operational, which is the entire point of the split: the
  // backlog is still one tap away, it just stops painting the wall amber.
  const core = incidentRows.filter(isCore);
  if (!core.length) return { state: 'ok', note: 'All systems operational', incidents, advisories };
  return {
    state: core[0].state,
    note: `${text(core[0].name)}: ${humanize(core[0].status)}`,
    incidents,
    advisories,
  };
}

// The mirror's own service names arrive untrimmed (its feed ships "Microsoft
// Clipchamp " with a trailing space), and so do Graph's in principle.
const svcName = (s) => String(s ?? '').trim();

// Returns null (source ABSENT) when unusable: wrong shape, or too old to mean
// anything. nowMs is passed in so the freshness gate is testable.
export function mapM365Mirror(json, nowMs) {
  if (!json || !Array.isArray(json.services) || !json.services.length) return null;
  const generated = Date.parse(json.generated_at);
  if (!Number.isFinite(generated) || nowMs - generated > MIRROR_MAX_AGE_MS) return null;

  // An open issue for the same workload carries the prose a reader wants; the
  // services[] row only carries the verdict.
  return gradeM365Workloads(
    json.services.map((s) => ({ name: svcName(s.service), status: s.status })),
    (json.issues ?? [])
      .filter((i) => i && !i.is_resolved)
      .map((i) => ({
        name: svcName(i.service), since: i.start_time, update: i.impact || i.title,
        classification: i.classification, feature: i.feature,
      })),
  );
}

// The operator's OWN tenant, from GET /admin/serviceAnnouncement/healthOverviews
// ?$expand=issues: { value: [{ service, status, id, issues: [...] }] }. Field
// names verified against Microsoft's serviceHealth and serviceHealthIssue
// reference docs (v1.0), which is the only ground truth available to a repo
// that ships no credentials of its own.
//
// Returns null (source ABSENT) for anything that is not that shape, so a Graph
// answer we don't understand falls through to the mirror instead of painting
// the row green. No freshness gate: unlike the mirror this is live, and Graph
// has no "generated_at" to disbelieve.
export function mapM365Graph(json) {
  const rows = Array.isArray(json?.value) ? json.value : null;
  if (!rows?.length) return null;
  const workloads = rows
    .filter((r) => r && typeof r.service === 'string' && typeof r.status === 'string')
    .map((r) => ({ name: svcName(r.service), status: r.status }));
  if (!workloads.length) return null;

  // $expand nests each workload's issues under its own row, and that collection
  // is HISTORY as well as news — the docs' own example issue is isResolved:true.
  // Only the open ones describe anything a reader can still feel. The parent
  // row's service name backstops an issue that omits its own.
  const open = [];
  for (const r of rows) {
    for (const issue of Array.isArray(r?.issues) ? r.issues : []) {
      if (!issue || issue.isResolved) continue;
      open.push({
        name: svcName(issue.service || r.service),
        since: issue.startDateTime,
        update: issue.impactDescription || issue.title,
        classification: issue.classification,
        feature: issue.feature,
      });
    }
  }
  return gradeM365Workloads(workloads, open);
}

// Compose the row from whichever halves answered. Every argument may be null
// (that fetch failed, or that source isn't configured) or unusable (guarded
// above); only losing them all reports unknown, and an unknown ALWAYS carries a
// note — a blank one rendered as an empty amber line on the board.
//
// graphJson is optional and last so the three-argument callers this file shipped
// with keep working unchanged.
export function mapM365(consumerJson, mirrorJson, nowMs, graphJson = null) {
  // The two enterprise sources are not peers. A tenant's own Graph answer is
  // about the reader's OWN Microsoft; the mirror is about somebody else's. So
  // the moment Graph answers, the mirror is irrelevant and is dropped rather
  // than worst-of'd in — a stranger's outage must not amber a row whose own
  // tenant just reported healthy. The mirror speaks only when Graph is absent:
  // unconfigured, or configured and failing (which fetchOne reports as absent).
  const enterprise = mapM365Graph(graphJson) ?? mapM365Mirror(mirrorJson, nowMs);
  // Enterprise first: on an equal-severity tie its note wins, because the
  // workload an office actually feels is the more useful sentence for the wall.
  const sources = [enterprise, mapM365Consumer(consumerJson)].filter(Boolean);
  if (!sources.length) return { state: 'unknown', note: 'Status unavailable', incidents: [], advisories: [] };
  const worst = sources.reduce((a, b) => (RANK[b.state] > RANK[a.state] ? b : a));
  return {
    state: worst.state,
    note: worst.state === 'ok' ? 'All systems operational' : worst.note,
    incidents: sources.flatMap((s) => s.incidents).slice(0, M365_INCIDENT_CAP),
    // The consumer feed has no notion of an advisory, so its half contributes
    // none; ?? [] keeps that source shape-compatible rather than special-cased.
    advisories: sources.flatMap((s) => s.advisories ?? []).slice(0, M365_ADVISORY_CAP),
  };
}

export function mapGoogle(json, nowMs) {
  // A non-array envelope is a schema break (an error object, a 200-with-HTML, a
  // changed API), NOT "no incidents". Coercing it to [] used to report green;
  // throwing makes fetchOne report the row unknown and the digest partial, so
  // cached() serves stale instead of fabricating "all operational". A genuine
  // empty array is really all-clear and still passes through as healthy.
  if (!Array.isArray(json)) throw new Error('google: expected an incidents array');
  const active = json.filter((i) => !i.end || Date.parse(i.end) > nowMs);
  if (!active.length) return { state: 'ok', note: 'All systems operational', incidents: [] };
  return {
    state: 'minor',
    note: firstLine(active[0].external_desc),
    incidents: active.slice(0, 3).map((i) => ({
      title: firstLine(i.external_desc), since: String(i.begin ?? ''),
      update: clamp(i.updates?.[0]?.text ?? i.external_desc),
    })),
  };
}

// Every live component in the dashboard's tree, groups and their children alike.
const webexComponents = (list) => (Array.isArray(list) ? list : [])
  .flatMap((c) => (!c || c.deleted ? [] : [c, ...webexComponents(c.components)]));

export function mapWebex(json) {
  // Webex lists routine scheduled maintenance under unResolvedIncidents —
  // permanent yellow would make the signal worthless, so maintenance is not
  // "degraded" here (fixture: 3 open entries, all maintenance → ok).
  const isMaint = (i) => /maintenance/i.test(String(i.impact ?? '')) || /maintenance/i.test(String(i.incidentType ?? ''));
  // With nothing open the feed sends unResolvedIncidents: null, not [] (seen
  // live 2026-11-17, a day after the last incident closed; fixture
  // svc-webex-calm.json). That null reads as "no open incidents" only inside an
  // envelope that is recognizably the dashboard, one carrying its component
  // tree. Anything else (key missing, wrong type, an error object answered
  // with 200) is a broken envelope: throw so the row reports unknown rather
  // than fake green (see mapGoogle).
  const calm = json?.unResolvedIncidents === null && Array.isArray(json.components) && json.components.length > 0;
  if (!calm && !Array.isArray(json?.unResolvedIncidents)) throw new Error('webex: expected an unResolvedIncidents array');
  if (calm) {
    // A null list could also be the feed's incident query failing quietly, so
    // the component tree gets the last word: a component that is neither
    // operational nor in maintenance degrades the row and names itself.
    const down = webexComponents(json.components)
      .filter((c) => c.status && !/operational|maintenance/i.test(String(c.status)));
    if (!down.length) return { state: 'ok', note: 'All systems operational', incidents: [] };
    // A group repeats its children's trouble; name the children when there are any.
    const leaves = down.filter((c) => c.isGroup !== 'Y');
    const named = (leaves.length ? leaves : down).slice(0, 3);
    const words = (c) => text(String(c.status).replace(/_/g, ' '));
    return {
      state: down.some((c) => /major|critical|outage/i.test(String(c.status))) ? 'major' : 'minor',
      note: `${text(named[0].componentName)}: ${words(named[0])}`,
      incidents: named.map((c) => ({
        title: text(c.componentName), since: String(c.lastModifiedTime ?? ''), update: words(c),
      })),
    };
  }
  const open = json.unResolvedIncidents.filter((i) => !i.deleted && !isMaint(i));
  if (!open.length) return { state: 'ok', note: 'All systems operational', incidents: [] };
  return {
    state: open.some((i) => /major|critical|outage/i.test(String(i.impact ?? ''))) ? 'major' : 'minor',
    note: text(open[0].incidentName ?? 'Active incident'),
    incidents: open.slice(0, 3).map((i) => ({
      title: text(i.incidentName), since: String(i.createTime ?? ''), update: clamp(i.impact),
    })),
  };
}

export function mapAws(json, nowMs) {
  // data.json mixes resolved history into the same array (fixture events are
  // months old) — only an event from the last six hours counts as active.
  const RECENT_MS = 6 * 3600e3;
  // Same rule as mapGoogle: a non-array body is a broken envelope, not an empty
  // one — throw so the row reports unknown rather than green.
  if (!Array.isArray(json)) throw new Error('aws: expected an events array');
  const events = json.filter((e) => nowMs - Number(e.date) * 1000 < RECENT_MS);
  if (!events.length) return { state: 'ok', note: 'All systems operational', incidents: [] };
  return {
    state: 'minor',
    note: `${text(events[0].service_name)}: ${text(events[0].summary)}`,
    incidents: events.slice(0, 3).map((e) => ({
      title: `${text(e.service_name)} (${text(e.region_name)}): ${text(e.summary)}`,
      since: new Date(Number(e.date) * 1000).toISOString(),
      update: clamp(e.event_log?.[e.event_log.length - 1]?.message),
    })),
  };
}

// AWS serves data.json as UTF-16 with a BOM — and it's big-endian (FE FF),
// which a hardcoded 'utf-16le' silently byte-swaps into garbage. Sniff the
// BOM so either endianness (or a future switch to UTF-8) parses correctly.
export function decodeBomJson(buffer) {
  const b = new Uint8Array(buffer);
  const enc = b[0] === 0xFE && b[1] === 0xFF ? 'utf-16be'
    : b[0] === 0xFF && b[1] === 0xFE ? 'utf-16le'
    : 'utf-8';
  return JSON.parse(new TextDecoder(enc).decode(b).replace(/^﻿/, ''));
}

const MAPPERS = { statuspage: mapStatuspage, slack: mapSlack, google: mapGoogle, webex: mapWebex, aws: mapAws };

export const SERVICES = {
  zoom: { label: 'Zoom', adapter: 'statuspage', url: 'https://status.zoom.us/api/v2/summary.json' },
  ubiquiti: { label: 'Ubiquiti', adapter: 'statuspage', url: 'https://status.ui.com/api/v2/summary.json' },
  cloudflare: { label: 'Cloudflare', adapter: 'statuspage', url: 'https://www.cloudflarestatus.com/api/v2/summary.json' },
  github: { label: 'GitHub', adapter: 'statuspage', url: 'https://www.githubstatus.com/api/v2/summary.json' },
  slack: { label: 'Slack', adapter: 'slack', url: 'https://status.slack.com/api/v2.0.0/current' },
  // Two URLs, one row (see the m365 block above). The mirror is fetched at its
  // www host on purpose: the bare domain 301s, and paying for a redirect on
  // every cache miss is a needless round trip.
  m365: {
    label: 'Microsoft 365',
    adapter: 'm365',
    urls: [
      'https://status.cloud.microsoft/api/posts/m365Consumer',
      'https://www.aguidetocloud.com/data/service-health/latest.json',
    ],
  },
  gworkspace: { label: 'Google Workspace', adapter: 'google', url: 'https://www.google.com/appsstatus/dashboard/incidents.json' },
  webex: { label: 'Webex', adapter: 'webex', url: 'https://service-status.webex.com/customer/dashServices/891?commercial=true' },
  aws: { label: 'AWS', adapter: 'aws', url: 'https://status.aws.amazon.com/data.json' },
  claude: { label: 'Claude', adapter: 'statuspage', url: 'https://status.claude.com/api/v2/summary.json' },
  // incident.io statuspage-compat feed: same shape, but no `incidents` key —
  // the adapter's ?? [] fallback covers it (state still tracks the indicator).
  openai: { label: 'OpenAI', adapter: 'statuspage', url: 'https://status.openai.com/api/v2/summary.json' },
};

// Full browser UA: CloudFront (AWS's status CDN) rejects thin/bot agents
// from datacenter egress — same lesson as the Yahoo markets fetch.
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// A failed fetch gets two quick retries before the row reports unknown: these
// endpoints alternate 200/error on back-to-back requests often enough that one
// bad roll would otherwise paint "Status unavailable" for a whole cache TTL.
// Retries run on a shorter timeout so a genuinely dead feed can't hold the
// digest hostage for 30s, with a beat between attempts — an instant retry
// against a rate-limiting or mid-failover upstream just draws the same error
// three times (the lesson f1.js serialization learned).
//
// Parsing happens INSIDE the loop, which is the point: Microsoft's hosts answer
// 200 with an HTML error/consent page more often than they answer with a bad
// status code, and a parse that lived after the loop turned that into an
// unretried 'unknown'. A body that isn't the JSON we asked for is a failed
// attempt like any other, so it retries.
const RETRY_PAUSE_MS = 250;

// ...except a 4xx, which is the server's considered answer to THIS request (403
// a WAF or bot rule, 404 no such route, 429 a rate limit) and draws the same
// answer 250 ms later. Retrying one only tripled the errors on the upstream's
// side and spent two more of the invocation's 50 subrequests: the worker's
// dashboard showed ~40% of a day's requests to status.cloud.microsoft failing,
// 641 of those 662 errors 4xx, while a residential IP got 200 every time. 408
// (the request timed out) is the one 4xx a retry can fix. The retry above was
// born for portal.office.com flapping 200/404 while Microsoft unrouted it; that
// endpoint is gone (see the m365 block), and a 404 from a live one is not a flap.
const isFinalStatus = (status) => status >= 400 && status < 500 && status !== 408;

// The whole /services/status fan-out must finish before the health self-probe's
// 13s deadline (worker/src/health.js) and the board's 15s fetch (site/js/net.js):
// otherwise 10 + 5 + 5s of retries against ONE slow provider outlives both, and
// the browser aborts the request so the entire card fails instead of showing the
// providers that DID answer. Two mechanisms hold the budget: fetchJson is handed
// the remaining time so it shrinks each attempt's timeout and skips a retry it
// can't afford, and fetchServiceRows abandons any provider still running at
// the deadline (its row goes unknown, which marks the digest partial).
export const SVC_DEADLINE_MS = 12000; // under 13s, leaving margin for serialize + cache writes
const MIN_ATTEMPT_MS = 1200; // don't open an attempt (or retry) with less budget than this

// Every failure message in this file ends up in a log line (fetchServiceRows,
// the m365 block), and a JSON parser's error quotes the very text it choked on:
// `Unexpected token 'S', "SECRET..." is not valid JSON`. So a body that will not
// parse fails with a fixed diagnostic naming its media type and nothing of its
// content. Any other error from reading the body (a timeout or a dropped
// connection mid-stream) passes through as is: it says nothing about what the
// upstream sent. `what` prefixes the message the way the Graph calls label
// theirs ('token', 'health').
async function readJson(read, ctype, what) {
  try {
    return await read();
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const media = ctype.split(';')[0].trim() || 'no content-type';
    throw new Error(`${what ? `${what} ` : ''}invalid JSON body (${media})`);
  }
}

async function fetchJson(url, { binary = false, deadline = Infinity } = {}) {
  let lastErr;
  let attempts = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const remaining = deadline - Date.now();
    // Out of budget: stop rather than open an attempt that would overrun the
    // route deadline and take the whole digest down with it.
    if (remaining < MIN_ATTEMPT_MS) break;
    attempts++;
    try {
      const res = await fetch(url, {
        // Shrink the per-attempt timeout to whatever budget is left, so the last
        // attempt can't outlive the overall deadline.
        signal: AbortSignal.timeout(Math.min(attempt ? 5000 : 10000, remaining)),
        headers: { 'User-Agent': UA },
      });
      if (!res.ok) {
        // A rate limit's Retry-After is the one header worth a log line: it
        // says whether the limit is a burst or a long block. Never the body.
        const after = res.headers.get('retry-after');
        throw Object.assign(new Error(`HTTP ${res.status}${after ? ` (retry-after ${after})` : ''}`), { final: isFinalStatus(res.status) });
      }
      // Only HTML is rejected up front, not "anything that isn't application/
      // json": AWS serves its JSON as charset=utf-16 and a stricter gate would
      // break feeds that are merely sloppy about the header. A wrong body still
      // fails at the parse below.
      const ctype = res.headers.get('content-type') ?? '';
      if (/text\/html/i.test(ctype)) throw new Error(`HTML body (content-type ${ctype})`);
      // AWS is UTF-16-with-BOM (see decodeBomJson); everything else is plain JSON.
      // A malformed body is still a failed attempt, so it still retries.
      return await readJson(async () => (binary ? decodeBomJson(await res.arrayBuffer()) : res.json()), ctype);
    } catch (e) {
      lastErr = e;
      if (e.final) break;
      // Only pause before a retry we can still afford (and never past the deadline).
      if (attempt < 2 && deadline - Date.now() > MIN_ATTEMPT_MS + RETRY_PAUSE_MS) await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS));
    }
  }
  // Every failure names its host and how many requests it spent, so a warn in
  // Workers Logs says which upstream answered what without the URL (or any
  // body) riding along. lastErr is unset only if the very first attempt was
  // skipped for lack of budget.
  const why = lastErr ? String(lastErr.message ?? lastErr) : 'no budget for status request';
  throw new Error(`${new URL(url).host} failed after ${attempts} attempt${attempts === 1 ? '' : 's'}: ${why}`, { cause: lastErr });
}

// ---------------------------------------------------------------------------
// Optional: the operator's own Microsoft tenant, via Graph.
//
// Bring-your-own-tenant. Set three secrets and the enterprise half of the m365
// row stops being a stranger's tenant republished on a two-hour delay and
// becomes YOUR Microsoft, live:
//   npx wrangler secret put MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET
// (an Entra app registration with the ServiceHealth.Read.All APPLICATION
// permission and admin consent — read-only, no mailbox or user scope).
// With any of them missing the source is simply not attempted and the row
// behaves exactly as it does in a fork that never heard of this, which is the
// contract an open-source repo owes its self-hosters.
const GRAPH_HEALTH_URL = 'https://graph.microsoft.com/v1.0/admin/serviceAnnouncement/healthOverviews?$expand=issues';
const GRAPH_SCOPE = 'https://graph.microsoft.com/.default';

// All three or nothing: two of three is a half-finished setup, and guessing at
// it would only produce a confusing 401 every poll.
function graphConfigured(env) {
  return ['MS_TENANT_ID', 'MS_CLIENT_ID', 'MS_CLIENT_SECRET']
    .every((k) => String(env?.[k] ?? '').trim().length > 0);
}

// Token cache, per isolate. Deliberately NOT the Cache API that the rest of
// this worker leans on: that cache is keyed by URL and shared across routes, so
// parking a live bearer token in it would leave a credential lying somewhere it
// was never meant to be readable. An isolate-local memo is the smaller blast
// radius, and the cost of the miss is one extra token POST on a cold start.
// Refreshed ~5 min before expiry so a token can't die mid-request.
let graphToken = null; // { token, exp } — the token itself is NEVER logged
const TOKEN_EARLY_MS = 5 * 60e3;

// Test hook: clear the isolate memo so credentials can't leak between cases.
export function resetGraphToken() { graphToken = null; }

// Client-credentials grant. Two attempts, not the public feeds' three: this
// endpoint either accepts the credentials or it does not, and a rejected secret
// is not going to change its mind on the third ask — the retry exists only for
// a transient network blip.
//
// Nothing about the credentials reaches a log, ever. The only detail that
// escapes is the HTTP status and, when the body offers one, AAD's short error
// CODE ('invalid_client'), which names the failure class without echoing back
// any request material.
async function graphAccessToken(env) {
  if (graphToken && graphToken.exp > Date.now() + TOKEN_EARLY_MS) return graphToken.token;
  const url = `https://login.microsoftonline.com/${encodeURIComponent(String(env.MS_TENANT_ID).trim())}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: String(env.MS_CLIENT_ID).trim(),
    client_secret: String(env.MS_CLIENT_SECRET).trim(),
    scope: GRAPH_SCOPE,
  }).toString();
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(attempt ? 4000 : 8000),
      });
      if (!res.ok) {
        // Only something shaped like a code ('invalid_client') is taken; a free-
        // text `error` would be body prose riding into the log.
        const code = await res.json().then((j) => (typeof j?.error === 'string' && /^[a-z0-9_]{1,64}$/i.test(j.error) ? j.error : null)).catch(() => null);
        throw new Error(`token HTTP ${res.status}${code ? ` (${code})` : ''}`);
      }
      // A 200 that will not parse must not quote itself into the log: the body of
      // a token answer is the one place a credential could be sitting.
      const j = await readJson(() => res.json(), res.headers.get('content-type') ?? '', 'token');
      if (typeof j?.access_token !== 'string' || !j.access_token) throw new Error('token response missing access_token');
      // expires_in is SECONDS from now, counted from the answer landing rather
      // than from when we started asking.
      const ttl = Number(j.expires_in);
      graphToken = { token: j.access_token, exp: Date.now() + (Number.isFinite(ttl) && ttl > 0 ? ttl : 3600) * 1000 };
      return graphToken.token;
    } catch (e) {
      lastErr = e;
      if (attempt < 1) await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS));
    }
  }
  throw lastErr;
}

// Throws on any failure — the caller turns that into an ABSENT source, never a
// green one. A 401/403 on the DATA call means the memoized token went bad (or
// consent was pulled), so the memo is dropped and the next poll starts clean
// instead of replaying a dead token every five minutes.
async function fetchGraphHealth(env) {
  const token = await graphAccessToken(env);
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(GRAPH_HEALTH_URL, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(attempt ? 5000 : 8000),
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) graphToken = null;
        throw new Error(`health HTTP ${res.status}`);
      }
      // Same lesson as fetchJson: Microsoft's hosts answer 200 with an HTML
      // consent/error page often enough that the body has to be checked.
      const ctype = res.headers.get('content-type') ?? '';
      if (/text\/html/i.test(ctype)) throw new Error('health HTML body');
      return await readJson(() => res.json(), ctype, 'health');
    } catch (e) {
      lastErr = e;
      if (attempt < 1) await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS));
    }
  }
  throw lastErr;
}

// env is optional: every caller that predates the tenant source (and every test
// that maps a fixture) may leave it off, and without it the Graph source is
// simply never reached. Resolves to the mapped row alone ({state, note,
// incidents, ...}); serviceDigest adds the id and label, so the shared row map
// in index.js stores nothing a deploy could rename underneath it.
async function fetchOne(id, env, deadline = Infinity) {
  const svc = SERVICES[id];
  if (svc.adapter === 'm365') {
    // All sources in parallel, each with its own retries; any of them may come
    // back null without blanking the row (mapM365 composes whatever answered).
    // Graph runs alongside the public feeds rather than ahead of them, so a
    // tenant that is misconfigured or mid-outage costs the fallback no latency.
    // The public feeds honour the route deadline; the optional Graph call keeps
    // its own (shorter) internal timeouts and is capped by the withDeadline guard
    // in fetchServiceRows rather than threaded through here.
    const [consumer, mirror, graph] = await Promise.all([
      ...svc.urls.map((u) => fetchJson(u, { deadline }).catch((e) => {
        // fetchJson's message already names the host, the attempts and the
        // HTTP status; the URL itself adds nothing (the two hosts differ).
        console.warn(`[svcstatus] m365 source ${String(e?.message ?? e)}`);
        return null;
      })),
      graphConfigured(env) ? fetchGraphHealth(env).catch((e) => {
        // Failure CLASS only. No URL (it carries the tenant id), no headers, no
        // body prose — a status code and AAD's error code are enough to tell an
        // operator whether they mistyped a secret or never granted consent.
        console.warn(`[svcstatus] m365 graph ${String(e?.message ?? e)}`);
        return null;
      }) : null,
    ]);
    return mapM365(consumer, mirror, Date.now(), graph);
  }
  const json = await fetchJson(svc.url, { binary: svc.adapter === 'aws', deadline });
  return MAPPERS[svc.adapter](json, Date.now());
}

// Abandon a provider still running when the overall route budget lapses, so one
// slow or hung source can't hold the digest past the health probe's deadline. The
// loser settles as a rejection, which fetchServiceRows leaves out, so it reads
// as an unknown row (and thus a partial digest); the orphaned fetch is cut with
// the request context. This is the backstop under fetchJson's own budget-aware
// timeouts, and the only cap on the optional Graph tenant call.
function withDeadline(promise, deadline) {
  const ms = deadline - Date.now();
  if (ms <= 0) return Promise.reject(new Error('service deadline exceeded'));
  let timer;
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('service deadline exceeded')), ms); });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

// Fetch and map each provider, all at once. Resolves to a Map of id -> mapped
// row for every provider that ANSWERED, including one whose mapper could only
// say 'unknown'; a provider that threw, or was still running at the deadline, is
// simply absent. Never rejects.
//
// One shared deadline for the whole fan-out (not per provider), so N slow
// providers can't each spend the full budget in series behind Promise.allSettled.
// The route passes its own, started before its cache reads, so those count too.
export async function fetchServiceRows(ids, env, deadline = Date.now() + SVC_DEADLINE_MS) {
  const settled = await Promise.allSettled(ids.map((id) => withDeadline(fetchOne(id, env, deadline), deadline)));
  const rows = new Map();
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') rows.set(ids[i], s.value);
    // The only trace a failed provider leaves besides its unknown row: the host,
    // attempts and HTTP status fetchJson put in the message, or the deadline.
    else console.warn(`[svcstatus] ${ids[i]} ${String(s.reason?.message ?? s.reason)}`);
  });
  return rows;
}

// The digest the board reads, in the order the ids were asked for. rowOf(id)
// returns that provider's mapped row, or nothing when there is none to show,
// which renders as the unknown row.
export function serviceDigest(ids, rowOf) {
  const services = ids.map((id) => {
    const row = rowOf(id);
    return row ? { id, label: SERVICES[id].label, ...row }
      : { id, label: SERVICES[id].label, state: 'unknown', note: 'Status unavailable', incidents: [] };
  })
    // An unknown row ALWAYS says why. The card prints .svc__note in amber under
    // an unknown state, so a mapper that returned a blank note (an unrecognized
    // schema used to) drew an empty amber line and told the reader nothing.
    .map((s) => (s.state === 'unknown' && !s.note ? { ...s, note: 'Status unavailable' } : s));
  if (services.every((s) => s.state === 'unknown')) throw new Error('all services unavailable');
  // One dead upstream makes the digest PARTIAL. Without this flag the whole
  // digest cached at the route's full TTL and overwrote the 24h backup with a
  // copy carrying an unknown row, so a single flaky provider erased the very
  // history the mend below borrows from (same failure the F1 card hit).
  const partial = services.some((s) => s.state === 'unknown');
  return { services, ...(partial && { partial: true }) };
}

// How old a backup row may be and still stand in for an unknown one. NOT the
// backup's own 24h lifetime: this file's rule is that a status board never
// fakes green, and a day-old "operational" is fiction — the outage it would
// paper over could have started 23 hours ago. An hour is the window where "what
// it said last time we could reach it" is still a fair answer for a reader.
export const MEND_MAX_AGE_S = 3600;

// Fill a partial digest's unknown rows from the 24h backup, per service id. A
// whole card of grey because one provider bounced is a worse lie than a row
// that is one poll behind. Keeps partial: true (short cache, never overwrites
// the backup it borrowed from) and adds mended: true for diagnosability.
//
// The age is the backup's updatedAt, applied to every row in it, which is only
// honest because the route stamps a digest with its OLDEST row's fetch time
// (rows come from a shared map and may be up to a TTL older than the digest
// that carries them; see fetchServices in index.js). Stamping the assembly time
// instead would let a row past MEND_MAX_AGE_S slip through by up to that TTL.
//
// The same rule holds for what the mend serves: a digest is as old as its
// oldest row, so once a row is borrowed its updatedAt becomes the older of the
// two digests' clocks, and the card's "as of" never presents an hour-old
// "Operational" as current. With nothing borrowed the digest is returned as
// it came, neither restamped nor marked mended.
export function mendServiceStatuses(fresh, stale) {
  const staleAt = Number(stale?.updatedAt);
  const age = Math.floor(Date.now() / 1000) - staleAt;
  if (!Number.isFinite(age) || age > MEND_MAX_AGE_S) return fresh;
  const backup = new Map((stale?.services ?? []).map((s) => [s.id, s]));
  let borrowed = false;
  const services = (fresh?.services ?? []).map((s) => {
    if (s.state !== 'unknown') return s;
    const b = backup.get(s.id);
    if (!b || b.state === 'unknown') return s;
    borrowed = true;
    return { ...b };
  });
  if (!borrowed) return fresh;
  const freshAt = Number(fresh?.updatedAt);
  const updatedAt = Number.isFinite(freshAt) ? Math.min(freshAt, staleAt) : staleAt;
  return { ...fresh, updatedAt, services, mended: true };
}
