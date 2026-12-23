---
title: Amtrak
description: "Departures from Moynihan Train Hall, filtered to trains that stop at your destination, with the arrival time there."
---

See trains from **Moynihan Train Hall at New York Penn Station** that
stop at your chosen destination. Each row shows the route, train number,
minutes to departure and arrival time at your stop. Track numbers appear
when assigned. Delays of five minutes or more appear beside the train.

<figure class="widget-example" data-pagefind-ignore>
  <img src="/docs/widget-examples/amtrak.webp" width="600" height="432" alt="Amtrak departures to Philadelphia with an alert, minutes until departure, arrival times and a track assignment.">
  <figcaption>4 × 4 card · Sample data <a href="/docs/widget-examples/amtrak.webp">View larger</a></figcaption>
</figure>

On a narrow card (four columns wide or less), each train shows its route and
number without the departure time, for example "Acela 2151 · 5 min late".
Wider cards and the full board show the departure time too.

Amtrak service alerts appear as a banner above the trains. If the alerts can't
be refreshed for more than 30 minutes, the banner is removed rather than left
up after the alert may have ended.

The minutes count down between refreshes. If the card can't refresh, it dims
and keeps counting from each train's departure time, removing trains that have
left. When none are left, it shows **No current times** until the data comes
back.

**Tap the card** for the full board.

## Configure

Open **Settings → Commute → Amtrak** and choose a destination.
Until you do, the card shows a setup prompt. You can turn service
alerts on or off here.
