---
title: NJ Transit
description: "Scheduled departures from New York Penn, filtered to the lines you ride, with delays arriving as alert banners."
---

Scheduled NJ Transit departures from **New York Penn Station**: time,
destination, and line (as a colored chip in NJ Transit's line colors).

One caveat: NJ Transit's schedule data carries no live track numbers or
per-train status. Delays and disruptions arrive as a **service-alert banner**
on the card instead — tap the banner for the full text. If the alerts can't be
refreshed for more than 30 minutes, the banner is removed rather than left up
after the alert may have ended. Amtrak trains sharing Penn Station aren't shown
here; they have [their own card](/docs/widgets/commute/amtrak/).

The minutes count down between refreshes. If the card can't refresh, it dims
and keeps counting from each train's scheduled time, removing trains whose time
has passed, including one last listed as boarding. When none are left, it shows
**No current times** until the data comes back.

**Tap the card** for the full departure board.

## Configure

**Settings → NJ Transit.** Filter to just the lines you ride — selecting none
means all of them. The alert banner can be toggled off.
