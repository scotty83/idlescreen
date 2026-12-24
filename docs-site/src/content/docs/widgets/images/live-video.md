---
title: Live Video
description: "Set up an HLS stream on a beta board and use the full-screen controls."
---

Live Video is available only on boards running the beta site
(`beta.idlescreen.app`). Turn on **Settings →
Diagnostics → Nerd mode** and tap **Save** to make it available in the
[editor](/docs/using/edit-your-layout/).

On Cisco Board and Desk devices, use an HTTPS HLS stream, usually ending
in `.m3u8`. UniFi Protect **Share Livestream** links work only in regular
browsers. To show a UniFi camera on the board, restream it as HLS.

Add the card and tap the setup prompt.

<figure class="widget-example" data-pagefind-ignore>
  <img src="/docs/widget-examples/iptv.webp" width="445" height="319" alt="The Live Video setup prompt invites you to tap the card to add a stream.">
  <figcaption>3 × 3 card · Before setup <a href="/docs/widget-examples/iptv.webp">View larger</a></figcaption>
</figure>

## Configure

1. Open **Settings → Live Video** and scan the QR code.
2. On your phone, paste the link. You can add a label and tap **Preview**
   to test playback on your phone.
3. Tap **Get board code**.
4. On the board, tap **Enter code**, type the six characters and tap **Save**.

The code updates only Live Video. If the stream works on your phone but
not on the board, check that the board's network can reach it.

## Full-screen controls

- For a video stream, tap the video to open it full screen. Tap **Unmute**
  to hear sound. Tap the video again to return to the muted card.
- For a UniFi share link in a browser, use the corner button to enter or leave full screen.
  The camera player handles audio.

Sound also requires [signage audio](/docs/board/point-your-board/) on the board.
