---
title: NYC Ferry
description: "Next ferry departures from your landing, with each route's name and color."
---

The next NYC Ferry departures from one landing, with each sailing's route name
and color.

<figure class="widget-example" data-pagefind-ignore>
  <img src="/docs/widget-examples/ferry.webp" width="600" height="319" alt="Departures from East 34th Street with colored route markers, destinations and sailing times.">
  <figcaption>4 × 3 card · Sample data <a href="/docs/widget-examples/ferry.webp">View larger</a></figcaption>
</figure>

Times come from NYC Ferry's schedule, adjusted by the live delays its boats
report. A sailing too far ahead to have a live report yet (usually more than
about 40 minutes away) shows its scheduled time. The card lists sailings up to about
three hours ahead.

Cancelled sailings are left off, as are sailings that will skip your landing.
When NYC Ferry suspends service, the card shows no departures rather than
scheduled boats that are not running.

The minutes count down between refreshes. If the card can't refresh, or NYC
Ferry stops updating its live times, it dims and keeps counting from each
sailing's departure time, removing sailings that have left. When none are
left, it shows **No current times** until the data comes back.

**Tap the card** for the full departure list.

## Configure

Open **Settings → Commute → NYC Ferry** and choose a landing. Its name
appears in the corner of the card.
