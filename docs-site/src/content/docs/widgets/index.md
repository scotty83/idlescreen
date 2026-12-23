---
title: How widgets work
description: "Thirty-five cards in eight groups, all optional. What's common to every one of them, before the per-widget detail."
---

To find a widget by name or topic, search the [widget guide](https://idlescreen.io/widgets).
Choose a group to narrow the results, then select a widget for its instructions.

Everything on the dashboard is a widget you chose. There are thirty-five,
sorted into the eight groups in the sidebar — the same groups you'll see in
the editor's tray and in Settings.

A few things are true of every widget, so the per-widget pages don't repeat
them:

## They're all optional

Add and remove any card with the [<span class="glyph glyph--pencil" aria-hidden="true"></span> pencil editor](/docs/using/edit-your-layout/).
Only the clock and greeting across the top are always there.

## Bigger shows more

Most cards show more content as you give them room. The
[editor](/docs/using/edit-your-layout/) tells you how many rows fit at any
size, and a **+N** in a card's corner means there's more than fits — tap to
see it all.

## Tap to open

[Nearly every card opens full screen on a tap](/docs/using/buttons-and-navigation/) —
the whole board, the full forecast, every story. The per-widget pages describe
what's behind the tap where it's interesting.

## Stale data is shown, not hidden

A card that can't refresh dims slightly and shows "as of …" with the time of
its last good data, then recovers when its source does. Data from before today
also shows its day ("as of Tue 4:10 PM"), and data more than six days old
shows its date instead. On a card two columns wide, the "as of" line sits
under the card's name. A failed feed never
leaves an empty card.

Some cards are built from several sources. If one of them can't be reached, the
card keeps what it last had from that source, for up to a day:

- **Headlines, Markets News, Sports News, Substack and Bluesky** keep that source's stories, each with its own
  age, and dim only when every story on the card is from saved data.
- **My Teams** keeps that team's last row and dims, with the time of the oldest
  out-of-date row on the card.

## While a card loads

A card only shows data fetched for its current settings. Right after a card
is added, or after a change to the setting it loads for (a station, a
location, tickers, sources), it shows "Loading …" and the setting it is
loading for, for example "Loading departures, For Great Neck", until the
first data arrives. Data saved for the previous setting is not shown in the
meantime.

If that first load fails and the card has nothing saved for its current
settings, it shows "Couldn't load …" with the time of the last attempt, and
"not loaded" in the top-right corner. The card keeps retrying on its own and
fills in as soon as a load succeeds. Tapping a card in either state does
nothing.

## Cards that require a choice

A few widgets require a choice before they can show data — a station, a
destination, a stream link. Those cards prompt until configured, and their
pages say so.
