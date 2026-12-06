# Controller and Steam Deck (roadmap #7)

The whole app works with a controller alone: a Steam Deck in Game Mode, or any PC with an Xbox,
PlayStation or other pad that the browser engine reads as a "standard" gamepad. The 1280x800
layout was already done. This file covers what the controller does, how Game Mode and the
on-screen keyboard are handled, how it was checked, and what has not been tried on a real Deck.

## The buttons

| Button | What it does |
|---|---|
| D-pad, left stick | Move to the nearest control in that direction. Held: repeats (a pause of 400 ms, then every 120 ms, every 60 ms after 1.6 s) |
| A | Press what has focus. On a drop-down list: opens the controller's list of choices. On a text box: asks Steam for its keyboard |
| B | Close the dialog, menu or message on top. Else go back a level: a server page to its list, a game or Settings to the library. In the setup guide: the previous step |
| X | The screen's main button (the focused card's, the dialog's, or the page's primary button: Play, Get it on Steam, Create a server, Copy report...) |
| Y | The screen's second button where there is one: Share on a game page, Join a friend on the library |
| LB / RB | Previous / next tab (the game page's tabs; a dialog's own tabs when one is open) |
| LT / RT, right stick | Scroll the box you're in (faster the further you press) |
| Start (☰) | Settings, and back to where you were |
| View (⧉) | The library. While a message (toast) with a button shows: that button |
| D-pad left/right on a slider | Changes its value |

The hints bar along the bottom says which of these do something on the screen in front of you,
with the button's name ("X Get it on Steam", "Y Share", "B Close"). It shows once a controller is
used, and goes away when the mouse moves, something is clicked or touched, or a key is pressed
(typing into a text box doesn't count: Steam's keyboard types real keys). Settings > Controller
turns the hints off, and the whole controller layer off.

The glyphs are drawn simply (circles with A/B/X/Y in the usual colours from the Mocha palette,
rounded LB/RB/LT/RT keys, a plus for the d-pad, ☰ and ⧉ for the middle buttons). No maker's
artwork.

## How it works

- `core/ui/gamepad.ts`: the hook (mounted by the shell). Polls `navigator.getGamepads()` once
  per frame, only while a standard-layout pad is connected and the switch is on. Turns presses
  into actions and runs them.
  - It listens for pads (`gamepadconnected`) only while the switch is on and the window has
    focus, or in Game Mode / on a Deck. Measured 2026-12-06 (Windows 11, no pad plugged in):
    once a page listens or calls `getGamepads()`, Chromium polls every pad through
    Windows.Gaming.Input for as long as the page is visible. That was most of the app's idle
    CPU, about 0.5-1.1 s per 30 s on two browser-process threads, even with the window in the
    background or the switch off. With the listener removed on blur, those threads drop to
    about 16 ms per 20 s, and polling starts again on focus.
- Pure logic, unit tested (vitest):
  - `core/ui/pad/input.ts`: the standard layout to actions; the left stick with a round dead zone
    (0.5 to count as pushed, 0.35 to let go, so it doesn't flicker); a stick held at start is
    ignored until it has been at rest once; triggers and the right stick to scroll speed (dead
    zones 0.12 and 0.25, a curve, capped per frame). Wheels, pedals and flight sticks (no
    standard mapping) are ignored, as before.
  - `core/ui/pad/repeat.ts`: press, then repeat while held, faster after a while.
  - `core/ui/pad/spatial.ts`: which control is "that way": its centre is further that way and it
    overlaps us by less than half along that axis; the closest wins, distance along the move
    weighted 13x over distance across (as TV and phone focus finders do); something in line
    beats something off to the side unless that one is entirely nearer and nearer sideways than
    the in-line one is ahead. When the focused control has scrolled out of sight (triggers),
    the move starts from the edge of what's visible.
  - `core/ui/pad/mode.ts`: controller vs mouse vs keyboard (the mouse has to move 8 px; keys the
    app sends itself don't count).
  - `core/ui/pad/hints.ts`: the hints for a description of the screen.
  - `core/main/platform/gameMode.ts`: Game Mode detection and the keyboard request.
- `core/ui/pad/dom.ts`: reads the page and acts on it. The window is cut into parts (title bar,
  sidebar, page, a dialog, messages): a move stays in its part, and goes into the next part only
  the way that part lies (left from the page into the sidebar, never down from the bottom of the
  page into the sidebar's last rows) or when that move is straight and staying would go off at
  an angle. The opposite of the last move goes back where it came from. A dialog keeps the
  controller inside it (the topmost one, like the keyboard focus trap).
- Page conventions (plain data attributes, all optional): `data-pad="x"` / `data-pad="y"` on the
  button X / Y presses, `data-pad-back` on a page's back button, `data-pad-tabs` on the tab bar
  LB/RB switch, `data-pad-initial` where focus starts, `data-pad-group` a box whose primary X
  presses, `data-pad-region` a part of the window, `data-pad-skip` never reached.
- The focus ring: while the controller is in use (`<html data-input="pad">`) whatever has focus
  gets a 3 px Mauve outline, on mouse focus too. It follows a `data-pad-focus` marker as well as
  `:focus`, because Chromium drops `:focus` while the window isn't the active one.
- Drop-down lists (`<select>`): the browser's own list can't be worked with a pad, so A opens
  `core/ui/pad/PadSelect.tsx`, a dialog with one big button per choice; picking one sets the
  `<select>` and tells React, B leaves it as it was. Every `<select>` in the app gets this
  without changes.
- Sliders: left/right step the value; up/down leave.
- Messages (toasts): one with a button waits while the controller is in use (it would go before
  you could reach it); View jumps to its button and B comes back. A message that stays until
  closed (a problem) is reached the same way, on its close button.
- Embedded web pages (PZ's Steam Workshop browser) are left out of the d-pad: the controller
  can't move inside them. The Deck's right trackpad works them as a mouse.

## Fixes to widgets on the way

- Dialogs: only the topmost one answers Escape / B (a confirm or the controller's list over a
  dialog closed both before).
- Toasts wait while a key or the controller is on one of their buttons.
- A radio or tick box drawn as a card with its input hidden (7 Days to Die's difficulty
  presets) gets the focus ring on the card.
- The library's first card is where the controller starts; Share (game page) and Join a friend
  (library) are on Y; the page header's back arrow and the setup guide's Back are on B.

## Steam Deck and Game Mode

`core/main/platform/gameMode.ts` reads the environment Steam gives the programs it starts:

- `SteamDeck=1`: a Steam Deck (Game Mode and desktop mode alike).
- `SteamGamepadUI` or `SteamTenfoot`: started from Steam's controller interface (Game Mode, Big
  Picture).
- gamescope (Game Mode's compositor): `XDG_CURRENT_DESKTOP` / `XDG_SESSION_DESKTOP` is
  `gamescope`, or `GAMESCOPE_WAYLAND_DISPLAY` is set (Linux only).
- `KESTRELS_NEST_GAME_MODE=1`: our own switch, for a TV PC or Big Picture when Steam doesn't say.

What changes:

- Any of them: the app starts in controller mode (hints and focus ring showing, focus on the
  page's main button) without waiting for a button press. Settings > Controller says so.
- Game Mode (not `SteamDeck=1` alone): the window starts full screen, the title bar's minimize
  and maximize buttons are hidden, and closing never hides to the tray (there's no tray in Game
  Mode, and Steam would think the app still runs with nothing on screen).
- `SteamDeck=1` alone (desktop mode): the window starts maximized.

## The on-screen keyboard

There is no documented way for a program Steam didn't build with Steamworks to open Steam's
keyboard (Steamworks games call `ShowFloatingGamepadTextInput`; this app has no Steam app id or
Steamworks). What the app does:

- A on a text box (only then, not when focus merely passes over it) asks the main process,
  which, under Steam on Linux (`SteamDeck=1` or Game Mode), runs
  `steam -ifrunning steam://open/keyboard`. `-ifrunning` hands the link to the Steam that's
  already running and does nothing when there isn't one, so it never starts Steam. On Windows
  the `steam://open/keyboard` link is used only when Steam's Big Picture started the app (then
  Steam is running). Nowhere else does it do anything. At most once every 1.5 s.
- `steam://open/keyboard` is what Steam Deck users put in desktop shortcuts to open the
  keyboard (for example the steamdeck-keyboard-opener shortcut runs exactly
  `steam -ifrunning steam://open/keyboard`). Valve doesn't document it.
- Because that can't be relied on, the hints bar always shows **STEAM + X Keyboard** on a text
  box under Steam, and Settings > Controller says "if Steam's keyboard doesn't come up, press
  STEAM + X". STEAM + X is Steam's own shortcut and works in any program in Game Mode.
- Typing with Steam's keyboard sends real key presses; they don't turn the controller hints off.

## How it was checked

- Unit tests: `core/ui/pad/*.test.ts`, `core/ui/gamepad.test.ts`,
  `core/main/platform/gameMode.test.ts`, the settings key, and the remote channel rules
  (`hub:deck:info` and `hub:deck:keyboard` are denied to a browser on a headless host: they're
  about the desktop window's own screen).
- The built app, driven over CDP with a throwaway profile (`C:/KNTest/deck/profile`, a copy of
  the polish profile with PZ's server path on a folder that doesn't exist; fake HOME
  `C:/KNTest/deck/home`; the WorldBox test tree). No real gamepad was available:
  `navigator.getGamepads` was replaced from the test driver with a fake standard pad whose
  buttons and axes the driver sets, which goes through exactly the same polling code as a real
  pad. Scripts: `C:/KNTest/deck/scripts` (`deck.mjs` start/stop/step, `s1.js`..`s6.js`,
  `probe.js`).
- Checked that way: moving around the library grid, the sidebar and back; opening a game with
  A; LB/RB through tabs; X and Y; Share, Join a friend, Report a problem and the setup guide
  (X Next, B back a step, B closes); a drop-down through the controller's list; a text box (A,
  hints); RT/LT/right stick scrolling and moving on from what's in sight afterwards; held
  d-pad repeat; the left stick; Start to Settings and back; View; switches; the hints appearing
  on first use and going on mouse move and on a Tab key press; `SteamDeck=1` starting in
  controller mode with the window maximized; the keyboard request answering "nothing to do"
  on Windows.
- Reachability: `probe.js` presses every direction on every control of a screen, starting
  where the controller starts, and lists what is never reached. Last run: every control
  reached on the library (50), Settings (65), Project Zomboid Overview/Server/Mods/Configs
  (36/31/32/31), Valheim Mods/Configs (29/28), WorldBox Mods/Play (40/45), Lethal Company Mods
  (28), Don't Starve Together Server (28) and 7 Days to Die Server (28). Counts include the
  sidebar and title bar. Messages are reached with View, not the d-pad.
- Screenshots at 1280x800 with focus and hints showing: `C:/KNTest/deck/shots/final`.

## Not verified on a real Deck

- Nothing ran on a Steam Deck, in Game Mode, in gamescope or with a physical pad. In
  particular:
  - Whether Steam Input's virtual pad reaches Chromium as a "standard" gamepad on SteamOS
    (expected: Steam presents an Xbox 360 pad, which Chromium maps as standard on Linux).
  - Whether `steam -ifrunning steam://open/keyboard` opens the keyboard in Game Mode (reported
    to work from desktop mode shortcuts). STEAM + X is the fallback either way.
  - The environment variables Steam sets: `SteamDeck`, `SteamGamepadUI` and the gamescope
    ones are from public reports, not from Valve documentation.
  - Full screen in gamescope (gamescope makes the focused window fill the screen anyway).
  - Steam Input's default layout for a non-Steam shortcut may turn the right trackpad into a
    mouse and the triggers into clicks; a mouse move hides the hints until the next button.
  - Whether Chromium keeps delivering the pad to the page while an embedded web page (PZ's
    Workshop browser) has focus. It's kept out of the d-pad for that reason.
- Game Mode's full screen was not run on this PC (it would cover the screen of a desktop in
  use); detection, the window options and the title bar are covered by the code and unit tests.
