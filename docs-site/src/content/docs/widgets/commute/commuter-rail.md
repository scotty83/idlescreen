---
title: LIRR & Metro-North
description: "Live departure boards with minutes, track numbers and service alerts. Pick the station your trains must stop at."
---

Two widgets with the same design: a live departure board with each train's line (as a
colored chip in the railroad's own colors), destination, minutes to departure,
and track number when assigned. A service-alert banner appears when the
railroad has posted one — and the banner is its own tap target, opening the
full alert text. When several alerts apply, the most serious are shown first,
and station notices last. If the alerts can't be refreshed for more than 30 minutes,
the banner is removed rather than left up after the alert may have ended. An
alert is also removed once the end time the railroad gives for it has passed.

- **LIRR** departs from **Penn Station** (the default), **Grand Central**, or
  **both** — with each train tagged by terminal when you choose both.
- **Metro-North** departs from **Grand Central**.

Cancelled trains are left off the board, as are trains that will skip their
terminal or the station you picked.

The minutes count down between refreshes. If the card can't refresh, it dims
and keeps counting from each train's departure time, removing trains that have
left. When none are left, it shows **No current times** until the data comes
back.

**Tap the card** for the full board — every fetched departure, not just what
fits.

## Configure

Each has its own Settings section. The one required choice: **the station
your trains must stop at**. The card shows only trains that stop there, names
the station in its corner, and prompts until you've picked one. The alert
banner can be toggled off.

:::note[Why one page for two widgets]
They share a design — same board, same options, different railroad. Add
either or both; each is its own card with its own station.
:::
