---
title: Non-touch devices
description: Set up a Room Series device connected to a TV by including the dashboard settings in its signage address.
---

On a device without a touchscreen, use a **signage URL** that includes your
dashboard settings. You won't need to enter a setup code on the device.

## Limitation

Live data and screensavers work as usual. You can't tap a card to open it
full screen or edit the layout on the display.

## Getting the address

A new setup uses the **Art slideshow**. To use a different
[screensaver](/docs/using/screensavers/), choose it on a touch board first,
then copy that board's settings using the QR code in step 1.

1. Open [idlescreen.app/setup](https://idlescreen.app/setup) and choose your
   widgets. To start from another board's layout, open **Settings → Setup code →
   Show QR of current config** on that board and scan the QR code instead.
2. Review your settings, then select **Get signage URL (non-touch device)**.
3. Select **Copy** and keep the entire address, including the part that starts
   with `#cfg=`. Treat it as a private link to your setup.

## Applying it

1. In [Control Hub](https://admin.webex.com), open **Devices** and select the device.
2. Under **Configurations**, open **Digital signage**.
3. Turn on **Enable digital signage** and leave **Interactivity** off.
4. Choose **URL**, paste the address you copied and select **Save**.

If you use the device command line, replace the placeholder with the full address.

```
xConfiguration WebEngine Mode: On
xConfiguration Standby Signage Mode: On
xConfiguration Standby Signage InteractionMode: NonInteractive
xConfiguration Standby Signage Url: <the address you generated>
```

:::caution[Leave the Dashboard macro off]
The [macro](/docs/board/the-macro/) replaces the signage URL on startup,
which removes the setup from the address.
:::

## Changing the configuration later

Generate a new signage URL and replace the old address in Control Hub.
The device reads the settings when it loads the new URL. If you need to
restore the device after a factory reset, reapply the saved address.
