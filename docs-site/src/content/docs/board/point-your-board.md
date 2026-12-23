---
title: Point your board at idlescreen
description: Configure interactive digital signage on a Cisco touchscreen using Control Hub or RoomOS commands.
---

An administrator can set the board to open idlescreen whenever it goes idle.
You don't need to install an app. For a display without touch controls,
follow the [non-touch instructions](/docs/board/non-touch-devices/) instead.

## In Collaboration Control Hub

1. Sign in to [Control Hub](https://admin.webex.com), open **Devices** and select the board.
2. Under **Configurations**, open **Digital signage**.
3. Turn on **Enable digital signage** and **Interactivity** so you can tap the dashboard.
4. Choose **URL**, enter `https://idlescreen.app` and select **Save**.

The next time the board goes idle, look for the welcome screen and
[set up your dashboard](/docs/set-up-your-board/).

:::tip[Audio]
If you're using [Live Video](/docs/widgets/images/live-video/) on a beta board,
turn on **Standby → Signage → Audio** under **All configurations** to allow
sound. The optional Dashboard macro enables signage audio by default.
:::

## Equivalent commands

If you use the device command line, enter these RoomOS commands.

```
xConfiguration WebEngine Mode: On
xConfiguration Standby Signage Mode: On
xConfiguration Standby Signage InteractionMode: Interactive
xConfiguration Standby Signage Url: https://idlescreen.app
```

## Which address to use

Use `https://idlescreen.app` for a new board. To restore a specific layout
automatically if the board loses its web storage, you can
[include the setup in the signage URL](/docs/codes/back-up-your-board/).

## Recommendations

Test on one board before rolling out to several. [Cisco recommends limiting
digital signage to 12 hours a day](https://help.webex.com/en-us/article/nmd8log/Enable-digital-signage-on-Board,-Desk,-and-Room-Series-devices).
Switching to an idlescreen screensaver still uses the display.
