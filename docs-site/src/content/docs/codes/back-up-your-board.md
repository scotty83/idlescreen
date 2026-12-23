---
title: Back up your board
description: Save a link to your dashboard so you can restore it after a reset or move it to another board.
---

**Save the setup link before you reset the board.** It contains your layout
and settings. A six-character setup code expires after an hour.

## Take the backup

1. On the board, tap the <span class="glyph glyph--gear" aria-hidden="true"></span> gear and choose **Setup code**.
2. Tap **Show QR of current config** and scan the QR code with your phone.
3. Bookmark the page that opens or save its full address, including the part
   that starts with `#cfg=`.

Keep the link private. Anyone with it can open your setup, including any
photo or video links you've added. Save a new link after you make changes.

## Restore from the backup

1. Open the saved link and check that your widgets appear on the setup page.
2. Tap **Get my setup code**.
3. On the welcome screen, tap **I have a setup code**. If the board already
   shows a dashboard, use **Settings → Setup code** instead.
4. Enter the six characters, review your settings and tap **Save**.

## Alternative: carry the configuration in the board's address

On the saved setup page, choose **Get signage URL (non-touch device)**.
Ask your administrator to [set the generated URL as the signage address](/docs/board/non-touch-devices/).
This works on touchscreens too.

When the board loads idlescreen, it uses the newer of the setup in the URL
and the one saved on the board. If the board loses its web storage but keeps
the signage address, it restores the setup from that address. Changes you
make on the board don't update the URL.

Keep a separate copy of the link in case a reset also clears the signage
address. The [Dashboard macro](/docs/board/the-macro/) replaces the signage
address on startup, so leave it off when using this method.
