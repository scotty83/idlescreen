---
title: Express Bus
description: "Live arrivals for up to two express-bus stops, in minutes or stops away."
---

Check live arrivals for up to two route and stop combinations. Each
arrival shows either a time in minutes or a distance such as “3 stops away.”

<figure class="widget-example" data-pagefind-ignore>
  <img src="/docs/widget-examples/bus.webp" width="445" height="319" alt="QM24 arrivals at Madison Avenue and East 34th Street, with two estimates in minutes and one in stops.">
  <figcaption>3 × 3 card · Sample data <a href="/docs/widget-examples/bus.webp">View larger</a></figcaption>
</figure>

The minutes count down between refreshes. If the card can't refresh, it dims
and keeps counting from each bus's predicted arrival, removing buses that have
arrived. Arrivals shown as a distance can't be counted down, so they're removed
too. When none are left, it shows **No current times** until the data comes
back.

**Tap the card** for the full arrivals list.

## Configure

Open **Settings → Commute → Express Bus**. Choose a route, direction
and stop. Repeat to add a second stop.
