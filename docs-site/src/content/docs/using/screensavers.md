---
title: Screensavers
description: "Slideshows, three clock faces, and an info strip with your weather and next departures."
---

![The art screensaver: a full-screen painting with a slim clock and temperature band](../../../assets/art-screensaver.jpeg)

**Settings → Screensaver** picks what fills the screen when the dashboard
rests. When it appears is decided separately, under
[Display modes](/docs/using/display-modes/).

## Screensaver options

**Slideshows**

- **Art** — a rotating public-domain artwork from major museum collections.
- **Landscapes** — a curated folder of landscape photography.
- **Your photos** — either photo widget's album ([iCloud](/docs/widgets/images/icloud-photos/)
  or [Google Drive](/docs/widgets/images/gdrive-photos/)).

**Clock faces**

- **Big clock** — a giant time and date.
- **World clocks** — an analog dial for each of your World Clock cities,
  night-time cities dimmed.
- **Clock + world times** — a big clock with a row of city times beneath.

Every option has a full-screen **Preview** — tap anywhere to exit it.

There is no "Off" here: a board that should never show a screensaver sets
[Display mode](/docs/using/display-modes/) to **Always dashboard** instead.

## Three toggles

| Toggle | What it does |
| --- | --- |
| **Info strip** | A slim band along the bottom: current weather and your next departures, plus the time (12- or 24-hour, as set in Settings) when a slideshow is showing. When the board cannot refresh the weather or a train line, that part leaves the strip until it updates again |
| **Hour markers** | Tick marks on the clock faces |
| **Backdrop image** | A curated photo behind a clock face — one per day |

## Fallback behavior

If a photo album or Landscapes cannot be reached, or none of its photos will
load, the screensaver falls back to Art, and failing that to the Big clock.
If no picture has loaded within ten seconds, the Big clock shows while the
screensaver keeps trying. It tries the album again every five minutes and
switches back once a photo from it loads. A photo that fails to load during a
slideshow is skipped, and the one on screen stays up. The screen never goes
blank.

If the day's backdrop photo will not load, the clock shows without one and
tries again five minutes later.

Clocks repaint once per minute, aligned to the minute boundary.
