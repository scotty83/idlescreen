---
title: "The macro (optional)"
description: Add a Dashboard button to the board's Control Panel and configure digital signage with a RoomOS macro.
---

Use the Dashboard macro if you want a **Dashboard** button in the board's
Control Panel. It lets you open idlescreen without waiting for the board to
go idle. For automatic display alone, [set the signage address in Control Hub](/docs/board/point-your-board/).

:::caution[Boards with a setup in the signage URL]
The macro sets the signage address to `https://idlescreen.app` on startup.
Leave it off if the address contains your setup, including on
[non-touch devices](/docs/board/non-touch-devices/).
:::

## What it actually does

By default, the macro enables automatic startup for macros, the web engine,
interactive signage and signage audio. It also adds the **Dashboard** button
and changes how the board handles standby, meetings and time zones.

- **Standby delay** is set to eight hours. The board can keep showing the dashboard during the workday.
- **Wake at meeting start** is turned off. To keep Cisco's automatic join prompt, set `WAKE_AT_MEETING_START` to `'Auto'` in the file.
- **Time zone changes** trigger a web engine restart to update the clock. The macro skips this step during calls or if it can't check the call status.

To keep signage silent, set `SIGNAGE_AUDIO` to `'Off'` in the file.

## Installing it

1. Download [Dashboard.js](https://github.com/scotty83/idlescreen/blob/main/macro/Dashboard.js) and review the settings near the top.
2. Open the **Macro Editor** in the device's web interface. If your organization manages macros through Control Hub, select the board under **Devices** and open **Configurations → Macros** instead.
3. Create a macro, paste in the file contents, save it and enable it.
4. Open the board's Control Panel and select **Dashboard** to test it.

For permissions and setup, see [Cisco's macro guide](https://help.webex.com/article/np8b6m6/Use-of-Macros-with-Room-and-Desk-Devices).
