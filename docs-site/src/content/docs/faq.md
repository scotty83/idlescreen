---
title: FAQ & Troubleshooting
description: Common questions and known issues, each with the fix.
---

## The dashboard disappears on its own during the day

If the dashboard switches to a clock or slideshow, check
[Settings → Display](/docs/using/display-modes/) for a schedule.

If Cisco's join prompt appears just before meetings, ask the board
administrator to check **Standby → WakeupAtMeetingStart** in Control Hub.
The [Dashboard macro](/docs/board/the-macro/) turns this setting off by
default. To keep the prompt, set `WAKE_AT_MEETING_START` to `'Auto'` in the
macro.

## I moved the board and the clock is wrong

Check the device's time zone. If the clock still shows the old time,
restart the board when it's free. A page refresh alone may leave the
browser using the previous time zone.

The [Dashboard macro](/docs/board/the-macro/) tries to restart the web
engine when the time zone changes. It skips the restart during a call.

<span class="bookmark" id="i-reset-or-wiped-my-board--how-do-i-get-my-dashboard-back"></span>

## I reset or wiped my board. How do I get my dashboard back?

- If you saved a [backup link](/docs/codes/back-up-your-board/), open it and generate a fresh setup code.
- If your setup was part of the signage URL, check that the device still uses the full address. Reapply the saved URL if the reset cleared it.
- If you don't have either, [set up the dashboard again](/docs/set-up-your-board/).

## A card is dimmed and says "as of …"

The last refresh failed. The card shows the most recent data it has and
when it was last updated. For older readings, the time includes the day
or date. The card updates automatically when its source responds.

## A card says "Loading …" or "Couldn't load …"

A new card or a card with changed settings shows **Loading** until its
first update. **Couldn't load** means the first attempt failed and the
card has no saved readings for those settings. Look for the time of the
last attempt below the message.

The card retries automatically. If the problem continues, check the card's
settings and the board's network connection.

## Do I need an account?

No idlescreen account is required. Your dashboard settings are saved on
the board. When you request a [setup code](/docs/codes/setup-codes/),
idlescreen temporarily stores the settings you want to transfer. There is
no account to sign back into after a reset, so [save a backup link](/docs/codes/back-up-your-board/)
before wiping the board.
