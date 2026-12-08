# Headless server mode (branch `headless`, roadmap #8)

Run Kestrel's Nest on a box without a screen (a Linux server in the closet, a VM, a PC you
reach over SSH), keep the game servers running there, and manage it from a browser on another
computer with the same screens as the app.

```
kestrels-nest --headless            # serve the app on http://127.0.0.1:7979 (this computer only)
kestrels-nest --headless --lan      # https://<this box>:7979 for the local network
kestrels-nest --pair                # a pairing code for one more browser
kestrels-nest --pair --view-only    # ...for a browser that may only look
kestrels-nest --list-devices        # who is paired, what each may do, last seen when and where
kestrels-nest --set-role <id|name> --view-only | --full
kestrels-nest --revoke <id|name|all>
```

This document is the design, the security reasoning, how to run it, and a review of the
result. Code: `core/main/remote/` (server side), `shared/remote/wire.ts` and
`shared/hubApi.ts` (both sides), `core/ui/remote/install.ts` (the browser side). The desktop
app as a client of a host: section 6.

## 1. Approach: the same Electron app without a window

Two ways were possible:

| | Electron without a window (chosen) | A separate Node entry |
|---|---|---|
| Binary | the installed app, `--headless` | needs a system Node, or Electron's `runAsNode` fuse turned back on (it is off on purpose) |
| `electron` imports | work | every module importing `app`, `safeStorage`, `Notification`... needs a fake `electron` module |
| `safeStorage` (encrypted secrets) | works where a keyring exists; otherwise the existing fallback | no OS keyring at all: same fallback, always |
| `app.getPath` / data folder | the same folders as the desktop app, so a server made on the desktop is the same server headless | reimplemented, easy to get subtly different |
| Risk of drift | none: one code path, one build | two entry points to keep in step |

So `--headless` is a switch on the normal app. What it changes:

- **No window.** `createWindow()` is skipped, as is the `kestrel://` protocol registration (a
  join link must not open a box without a screen).
- **Linux without a display.** Chromium aborts at startup without X11/Wayland unless it gets
  `--ozone-platform=headless` on its *real* command line; `app.commandLine.appendSwitch` comes
  too late (the platform is chosen before the main script's synchronous part ends). So on Linux
  the app re-executes itself with that flag added, using `process.execve`: the same PID, so a
  terminal, `nohup` and systemd keep tracking the same process. GPU acceleration is turned off.
  Measured in WSL with `DISPLAY` and `WAYLAND_DISPLAY` unset: starts, serves, runs Valheim.
- **`safeStorage`.** With no desktop session there is no keyring: `isEncryptionAvailable()` is
  false (backend `basic_text`, measured in WSL). The app's existing fallback applies unchanged:
  secrets (webhooks, passwords) go to a file only the user can read (0600), as they already do
  on a desktop without a keyring. Settings shows that state the same way.
- **`getPath`.** Unchanged: `~/.config/kestrels-nest` and `~/.local/share/kestrels-nest` on
  Linux, `%APPDATA%` on Windows. `--user-data-dir` works as before.
- **`Notification` and `Tray`.** `setupNotify(..., { headless: true })` turns off desktop
  notifications and the tray; everything else in the notification service (Discord webhooks,
  the bell in the window) works, and the bell events go to the browsers.
- **`dialog` and `shell`.** They need the host's screen. Every channel that uses them is
  denied for browsers (section 4). Nothing else calls them on its own.
- **`clipboard`.** Writes go to the host's clipboard, which nobody sees: the channels that copy
  secrets are denied; the report "copy" channels also return the text, and the page copies it
  in the browser.
- **Single instance.** Unchanged. A second `--headless` says the app is already running and
  quits; a desktop start while headless runs quits as before, and the headless log says where
  the app is. `--pair`, `--list-devices` and `--revoke` run
  before that lock: they work while the server runs, sharing `devices.json` under a lock file.

Everything headless is additive and behind the switch: `earlyHeadless(argv)` returns null for
a normal start and none of the remote code is reached. The debug-switch refusal of the packaged
app runs first; headless is not even parsed when it refused.

## 2. Transport: the built window, plus an IPC bridge

The browser gets **the same built renderer** (`dist/`), not a fork:

- The preload's `window.hub` object moved to `shared/hubApi.ts` as `makeHub(ipcRenderer, os,
  remote)`. The preload calls it with Electron's `ipcRenderer`; the browser shim
  (`core/ui/remote/install.ts`, the first import of `core/ui/main.tsx`) calls it with a
  transport that has the same five methods (`invoke`, `send`, `on`, `removeListener`,
  `removeAllListeners`). A test checks the two hubs have the same shape.
- The shim only installs itself when there is no `window.hub` (so never in the app) and the
  server injected `<meta name="kn-remote">` into `index.html`. It imports nothing from `node:*`
  (checked by `core/ui/windowBundle.test.ts`, like the rest of the window).
- `window.hub.platform.remote` is `null` in the app and `{ device, host }` in a browser. The
  title bar shows "Remote: host:port" instead of the window buttons; nothing else differs.

Calls:

| What | How |
|---|---|
| `invoke(channel, ...args)` | `POST /api/invoke` `{channel, args}` → `{ok, value}` or `{ok:false, error}`; errors read exactly like Electron's (`Error invoking remote method 'x': Error: ...`) so the screens' error handling is unchanged |
| `send(channel, ...args)` | `POST /api/send` |
| events from the main process | one `EventSource` on `GET /api/events` (server-sent events). The first event names the tab (`hello` with a client id); the tab sends it back as `X-KN-Client`, so replies through `event.sender.send` (PZ's SteamCMD progress) reach only the tab that asked |
| values | JSON with tags for what JSON can't carry (`undefined`, `Date`, `Map`, `Set`, bytes, `NaN`/`Infinity`, `bigint`, `Error`); `__proto__` keys are dropped |

In the main process, `tapIpc(ipcMain)` (headless only) records each `ipcMain.handle` handler
as it is registered; the dispatcher calls the recorded handler with a stand-in event whose
`sender.send` goes to the calling tab. `ipcMain.on` channels are called through
`ipcMain.listeners()`. Broadcast events (`win.webContents.send` in the core, games' scoped
`send`, the updater, notifications, links) get one extra line, `forwardToRemote(channel, ...)`,
which does nothing unless the headless server set a sink.

## 3. Auth and threat model

### Who we defend against

| Threat | Defence |
|---|---|
| **Someone else on the LAN** (guest Wi-Fi, a roommate's laptop) | Every request needs a paired device token; pairing needs a code shown only on the host. LAN access is opt-in (`--lan`) and then HTTPS only. |
| **Sniffing** on the LAN | `--lan` / `--bind` forces HTTPS with a self-signed certificate; its SHA-256 fingerprint is printed by the server and by `--pair`, to compare in the browser. Plain HTTP is only possible bound to loopback. |
| **CSRF**: another site in the user's browser posts to the server | Cookie is `SameSite=Strict`. All state changes are `POST` with `Content-Type: application/json` and a custom `X-KN: 1` header (a cross-site form or no-cors fetch can't send those; a CORS fetch triggers a preflight we never answer). `Origin` must equal the server's own `scheme://host:port`, `Sec-Fetch-Site` must be `same-origin` when present. No CORS headers are ever sent. |
| **DNS rebinding**: evil.example resolves to 127.0.0.1 / the LAN address | `Host` must be in an allowlist (loopback names; with `--lan` the box's addresses, hostname, `hostname.local`, and `--allow-host` names). Anything else: 421, on pages and API alike. Rebinding also changes the origin, so the cookie is never sent. |
| **Stolen token** | Tokens are 256-bit random, sent only as an `HttpOnly` cookie (`__Host-` prefixed and `Secure` over HTTPS) so page scripts and other sites can't read them. Only their SHA-256 is stored. Each device can be revoked (`--revoke`, or from another paired browser), which closes its open event stream at once; open streams re-check the token every 20 seconds. Devices idle for 90 days stop working. |
| **Brute force** | The pairing code is 8 characters from a 31-letter alphabet (~2^39), valid 10 minutes, for one device, and burned after 5 wrong tries. Per address: 5 wrong codes per 15 minutes, then 15 minutes locked out; all addresses together: 20 per 15 minutes. Wrong device tokens: 20 per 5 minutes per address, then 10 minutes locked. All answers are 429 with `Retry-After`. |
| **A malicious page in the user's own browser** | Same as CSRF plus: frames are refused (`X-Frame-Options: DENY`, `frame-ancestors 'none'`), `Cross-Origin-Opener-Policy`/`-Resource-Policy: same-origin`, `nosniff`, `no-referrer`. The window's own CSP (`script-src 'self'`, `connect-src 'self'`) applies to the served page too. |
| **A paired browser is compromised** | A full-access device can do what a person at the app can do, *minus* the host-only actions in section 4: no file pickers, no opening folders or programs on the host, no secrets onto the host's clipboard, no installs/updates of the app, no firewall changes. Paths it sends are only accepted inside folders the app already knows. A **view-only** device (Roles, below) can only call channels that look: it can't start, stop or change anything, make pairing codes, remove other devices or change roles, and secrets are cut out of everything it gets. |
| **The internet** | Not a supported exposure. Bound to 127.0.0.1 by default; `--lan` prints a warning; the docs and the banner say to use a VPN (Tailscale, WireGuard) or an SSH tunnel instead of port forwarding. |

### Cookie or bearer token

**Cookie** (`HttpOnly; SameSite=Strict; Path=/`, plus `Secure` and the `__Host-` prefix over
HTTPS; `Max-Age` 400 days, the browser maximum). Reasons:

- The page is our own built renderer with many dependencies. A bearer token would have to live
  in `localStorage` or page memory, where any script injection could read and exfiltrate it.
  An `HttpOnly` cookie can't be read by script at all (the e2e checks `document.cookie` is
  empty).
- `EventSource` can't send an `Authorization` header; a token would end up in the URL (logs,
  history).
- The cookie's CSRF weakness is closed by `SameSite=Strict` *and* the Origin/`X-KN`/JSON checks
  above; each alone would already stop a cross-site POST.

### Pairing

1. The host makes a one-time code: on start when no device is paired yet (or a code is
   pending), with `kestrels-nest --pair`, or from an already paired browser ("pair another
   device"). It is printed in the terminal and written to
   `<data>/remote/pairing-code.txt` (mode 0600, folder 0700). When the output isn't a terminal
   (systemd's journal), only the file's path is printed.
2. The browser opens the server, gets the pairing page (a small separate page with its own
   strict CSP), and enters the code and a device name.
3. The server checks the code (constant-time), burns it, makes a device
   `{id, name, tokenHash, pairedAt, lastSeen, lastIp}` and sets the cookie.

`--list-devices` shows them; `--revoke <id|name|all>` removes them.

### Roles

Every device has a role: **full access** (everything a person at the app can do: the only
kind before roles existed, and what devices paired then still are) or **view only** (it can
look at every screen but change nothing; for a wall tablet, a friend who likes to watch the
server, a phone you lend out).

- **Choosing it.** The pairing code carries the role: `kestrels-nest --pair --view-only`, or
  from a full-access browser `POST /api/devices/code {"role":"view"}`. Without it a code gives
  full access. `--set-role <id|name> --view-only | --full` (or `POST /api/devices/role`)
  changes a paired device; its open windows are disconnected and reload with the new role.
  `--list-devices` shows each device's role.
- **Enforced on the host.** Every channel rule in `core/main/remote/channels.ts` says whether
  it only looks (`read`: no side effects at all and nothing secret in the answer) or acts
  (`act`); the dispatcher refuses an `act` channel from a view-only device before any handler
  runs (403, `code: "view-only"`, logged as `denied ... (view only)`). The channel table below
  has a View-only column; `channels.test.ts` fails when a rule doesn't say, and when a channel
  whose name says it changes something (start, stop, install, delete, write...) is marked read.
  A view-only device also can't make pairing codes, remove other devices (only itself) or
  change roles.
- **Some reads that were "allow" are act for viewers** because the answer can hold a secret:
  `fs:readFile` (a raw config file can hold passwords; the Configs tab masks them and stays
  readable), `hub:share:export` (a share code can carry the join password), and
  `hub:notify:read` (marking alerts read changes them for every device).
- **Secrets.** Every event on the stream (server log lines, install progress, alerts), for
  every device, has the secret values the app keeps cut out (game passwords in the secret
  stores, PZ's profile passwords, Discord webhook links), and any webhook link masked. For a
  view-only device the same goes for every answer, and password-like fields
  (`adminPassword`, `RCONPassword`, `token`, `discordWebhook`...) are emptied as well
  (`core/main/remote/redact.ts`). A full-access device gets answers as the app's window does.
- **In the window.** A view-only browser shows a "View only" badge in the title bar. The shared
  buttons and switches (core/ui/ds) grey out what acts, with the tip "This device can only
  look"; a screen can mark a button with `act` itself, otherwise danger buttons and labels
  that start with a doing word (Start, Save, Install, Delete...) count, and buttons that only
  move around stay usable. Anything that still reaches the host (Project Zomboid's own buttons
  aren't the shared ones) is refused there and shows one friendly toast, not an error. Writes
  the window makes on its own (the last opened game, the bell's read marks, the setup guide)
  are skipped.

### HTTPS

Bound to loopback, the server speaks HTTP: loopback traffic can't be sniffed, browsers treat
`http://127.0.0.1` as a secure context, and the usual remote way in, an SSH tunnel
(`ssh -L 7979:127.0.0.1:7979 box`), is already encrypted. With `--lan` or `--bind` it is
HTTPS only: a self-signed ECDSA P-256 certificate (made by the app, no OpenSSL needed) for the
box's addresses and names, valid 397 days, renewed when names change or less than 30 days are
left. The browser warns once; compare the fingerprint shown there with the one the server
printed, then continue. That is the same trust-on-first-use as SSH.

## 4. What a browser may call

Every IPC channel has a verdict:

- **allow**: safe for a paired browser (reads, the app's own actions on its own data).
- **guard**: allowed after checking the arguments (paths must be inside folders the app already
  knows for that game: its configured install/save/server folders; never the data folder root
  or arbitrary paths).
- **deny**: needs the host's screen (pickers, opening folders/apps/browsers), touches the host
  beyond the app (firewall rules, start at login, installing the app's update, Playit's
  installer), or would hand a secret to the host's clipboard.

Unknown channels are refused: if a branch adds a channel and nobody classified it, browsers
can't call it (fail closed). `core/main/remote/channels.test.ts` scans the source for every
`ipcMain.handle/on` (core, every game, the shared Thunderstore client) and fails when one is
unclassified, or when a rule names a channel that no longer exists. It also writes the table
below (`KN_WRITE_CHANNEL_TABLE=1 npx vitest run core/main/remote/channels.test.ts`) and fails
when it is out of date.

When a browser is refused, it gets the same kind of error the app would show ("That only works
in the app on the host (...)"), and the server log says who asked for what.

<!-- channel-table:begin -->
| Channel | Remote | View-only | Why |
|---|---|---|---|
| `app:startupProblem` | allow | yes | reads app or game state, no side effects outside the app |
| `app:startWithWindows` | deny | no | changes how the host's desktop starts the app; headless runs from systemd (docs/HEADLESS.md) |
| `diagnostics:copy` | deny | no | puts the diagnostics on the host's clipboard; a browser gets the same facts through hub:report:build (Report a problem) |
| `diagnostics:reportError` | allow | no | the window's own errors, for the diagnostics report (length-limited) |
| `diagnostics:startup` | deny | no | the desktop window's startup timing (one log line); a browser's clock isn't the host's |
| `dialog:openFile` | deny | no | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `dialog:openFolder` | deny | no | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `dialog:saveFile` | deny | no | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `discord:test` | allow | no | posts a test message to a Discord webhook link (strict Discord URL parser) |
| `fs:readFile` | allow | no | only config files inside the games' config folders (allowedFile); files picked in a dialog never exist remotely. The raw file can hold passwords: not for view-only devices |
| `fs:writeFile` | allow | no | only config files inside the games' config folders (allowedFile); files picked in a dialog never exist remotely |
| `game:dst:mods:add` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:dst:mods:download` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:dst:mods:options` | allow | no | a mod's options, checked against the choices its modinfo.lua offers |
| `game:dst:mods:remove` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:dst:mods:state` | allow | yes | reads app or game state, no side effects outside the app |
| `game:dst:mods:toggle` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:dst:play:copyFriendPassword` | allow | yes | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:dst:play:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:dst:play:openWorkshop` | deny | no | opens a program or web page on the host's screen: desktop only |
| `game:dst:saves:delete` | allow | no | snapshots inside the app's own folders, named by id |
| `game:dst:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:dst:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:dst:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:dst:saves:snapshotSettings` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:dst:servers:checks` | allow | yes | reads app or game state, no side effects outside the app |
| `game:dst:servers:commandLine` | allow | yes | the start command (the token is never on it) |
| `game:dst:servers:console` | allow | no | save, an announcement or a rollback (1-10 saves) typed into a running server's console; no free-form commands |
| `game:dst:servers:create` | allow | no | name, who can join, caves, world style and players only; every folder comes from the app |
| `game:dst:servers:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:dst:servers:install` | allow | no | SteamCMD into the app's one DST server folder next to SteamCMD |
| `game:dst:servers:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:dst:servers:live` | allow | yes | reads app or game state, no side effects outside the app |
| `game:dst:servers:log` | allow | yes | reads app or game state, no side effects outside the app |
| `game:dst:servers:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:dst:servers:openTokenPage` | deny | no | opens a program or web page on the host's screen: desktop only |
| `game:dst:servers:restart` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:dst:servers:start` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:dst:servers:stop` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:dst:servers:update` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:dst:token:remove` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:dst:token:set` | allow | no | stores a server's Klei token in the host's secrets (never sent back) |
| `game:dst:world:new` | allow | no | a new world for a stopped server named by id, after a snapshot of the old one |
| `game:lethalcompany:mods:createProfile` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:lethalcompany:mods:deleteProfile` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:lethalcompany:mods:indexStatus` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:install` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:loader` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:loadIndex` | allow | yes | downloads the Thunderstore package list (a cache refresh, nothing else changes) |
| `game:lethalcompany:mods:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:lethalcompany:mods:package` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:r2Export` | allow | no | uploads the profile's mod list to Thunderstore, only with confirmUpload |
| `game:lethalcompany:mods:r2Import` | allow | no | downloads an r2modman profile code's mods from Thunderstore |
| `game:lethalcompany:mods:remove` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:search` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:set` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:setActive` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:lethalcompany:mods:sets` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:toggle` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:undo` | allow | no | undoes the newest mod change only, under the mod lock |
| `game:lethalcompany:mods:undoList` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:update` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:updates` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:play:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:play:launch` | deny | no | starts the game client on the host: desktop only |
| `game:lethalcompany:play:setClientDir` | deny | no | sets a game client folder from a path the browser typed |
| `game:lethalcompany:saves:delete` | allow | no | snapshots inside the app's own folders, named by id |
| `game:lethalcompany:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:lethalcompany:saves:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:lethalcompany:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:lethalcompany:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:palworld:admin:announce` | allow | no | a message to the players through the server's admin API |
| `game:palworld:admin:ban` | allow | no | bans a player through the server's admin API |
| `game:palworld:admin:bans` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:admin:kick` | allow | no | kicks a player through the server's admin API |
| `game:palworld:admin:unban` | allow | no | unbans a player |
| `game:palworld:coop:import` | deny | no | takes a co-op world folder from the browser; bring co-op worlds over in the app on the host |
| `game:palworld:coop:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:coop:plan` | deny | no | takes a co-op world folder from the browser; bring co-op worlds over in the app on the host |
| `game:palworld:mods:add` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:palworld:mods:all` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:palworld:mods:remove` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:palworld:mods:startWithout` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:palworld:mods:state` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:mods:toggle` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:palworld:mods:workshop` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:play:copyFriendPassword` | allow | yes | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:palworld:play:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:saves:delete` | allow | no | snapshots inside the app's own folders, named by id |
| `game:palworld:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:palworld:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:palworld:servers:checks` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:servers:commandLine` | allow | yes | the start command with passwords redacted |
| `game:palworld:servers:create` | allow | no | installDir is only the default, an existing server's, inside the servers folder or a picked folder (checkedInstallDir) |
| `game:palworld:servers:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:palworld:servers:fixAdminPassword` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:palworld:servers:install` | allow | no | SteamCMD into the server's own folder |
| `game:palworld:servers:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:servers:live` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:servers:log` | allow | yes | reads app or game state, no side effects outside the app |
| `game:palworld:servers:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:palworld:servers:restart` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:palworld:servers:start` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:palworld:servers:stop` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:palworld:servers:update` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:backups:check` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:backups:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:backups:rollback` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:backups:summary` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:backups:undoRollback` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:backups:updateGame` | guard | no | updates a server install the app knows (SteamCMD, with backups first) |
| `game:pz:busy:dismiss` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:busy:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:client:exportPack` | allow | no | makes a server pack code from a server profile (no secrets unless asked) |
| `game:pz:client:installFixes` | deny | no | writes into the game client on the host: desktop only |
| `game:pz:client:installPackFixes` | deny | no | takes a file path from the browser |
| `game:pz:client:launch` | deny | no | starts the game client on the host: desktop only |
| `game:pz:client:listServers` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:client:openPack` | deny | no | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `game:pz:client:openPackForHost` | deny | no | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `game:pz:client:removeServer` | deny | no | the game client's server list on the host: desktop only |
| `game:pz:client:searchDrives` | deny | no | searches the host's drives for the game client: desktop only |
| `game:pz:client:setAccount` | deny | no | the game client's saved account on the host: desktop only |
| `game:pz:client:state` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:client:useGameDir` | deny | no | sets a game client folder from a path the browser typed |
| `game:pz:clientMods:installed` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:clientMods:profile` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:clientMods:setList` | deny | no | changes the game client's mod list on the host: desktop only |
| `game:pz:config:presets` | guard | yes | reads the game's presets from a server install the app knows |
| `game:pz:config:sources` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:config:writeIni` | guard | no | writes the server's .ini into one of its known data folders |
| `game:pz:config:writeSandbox` | guard | no | writes the server's sandbox settings into one of its known data folders |
| `game:pz:fs:findServerBat` | deny | no | probes a folder the browser typed |
| `game:pz:knox:dismiss` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:knox:import` | allow | no | imports the host's own Knox Launcher setup (no paths from the browser) |
| `game:pz:knox:scan` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:knox:undo` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:localMods:install` | guard | no | copies the app's bundled mods into a known data folder |
| `game:pz:modBackups:backupNow` | guard | no | backs up Workshop mods from known server installs |
| `game:pz:modBackups:configure` | guard | no | turns mod backups on or off, but not where they go |
| `game:pz:modBackups:status` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:modBackups:use` | guard | no | puts a backed-up mod into a known data folder |
| `game:pz:mods:getCollection` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:mods:getDetails` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:mods:resolvePack` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:mods:scanInstalled` | guard | yes | reads which mods a known server install has |
| `game:pz:network:addFirewallRule` | deny | no | needs an admin prompt (UAC) on the host's screen |
| `game:pz:network:checkUpnp` | allow | yes | asks the host's router about one port number |
| `game:pz:network:firewallStatus` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:network:removeFirewallRule` | deny | no | needs an admin prompt (UAC) on the host's screen |
| `game:pz:presets:serverBuild` | guard | yes | reads which build a known server install is |
| `game:pz:profiles:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:profiles:duplicate` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:profiles:get` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:profiles:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:profiles:save` | guard | no | a server profile, but its install and data folders must be ones the app knows (or empty: the defaults) |
| `game:pz:server:backupNow` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:server:dataFolder` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:server:getAllStatuses` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:server:getPlayers` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:server:getStatus` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:server:knownPlayers` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:server:listBackups` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:server:networkInfo` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:server:openBackups` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:pz:server:playerAction` | allow | no | kick/ban/etc. of a player through the server console |
| `game:pz:server:preflight` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:server:restart` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:pz:server:restartWithWarning` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:pz:server:restoreBackup` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:server:sendCommand` | allow | no | a line for the PZ server's own admin console (RCON-style), not a shell |
| `game:pz:server:start` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:pz:server:stop` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:pz:server:useOwnDataFolder` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:settings:get` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:settings:set` | guard | no | PZ app settings, but not its folders |
| `game:pz:steamcmd:branches` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:steamcmd:checkInstalled` | guard | yes | checks a known server install |
| `game:pz:steamcmd:checkUpdate` | guard | yes | checks a known server install for updates |
| `game:pz:steamcmd:chooseBranch` | allow | no | picks a Steam branch for a known install (knownInstall) |
| `game:pz:steamcmd:download` | deny | no | downloads SteamCMD into a folder the browser names |
| `game:pz:steamcmd:downloadMods` | allow | no | Workshop ids (digits only) into a known install (knownInstall) |
| `game:pz:steamcmd:findSteamInstall` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:steamcmd:installServer` | guard | no | SteamCMD from the app's own folder into a known server install |
| `game:pz:steamcmd:updateServer` | guard | no | SteamCMD from the app's own folder into a known server install |
| `game:pz:workshop:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:pz:workshop:prepare` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:workshop:status` | allow | yes | reads app or game state, no side effects outside the app |
| `game:pz:workshop:useWorkshopCopy` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:world:getSize` | guard | yes | size of a known data folder's world |
| `game:pz:world:wipe` | guard | no | wipes a world in one of the servers' known data folders |
| `game:repo:mods:createProfile` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:repo:mods:deleteProfile` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:repo:mods:indexStatus` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:mods:install` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:loader` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:loadIndex` | allow | yes | downloads the Thunderstore package list (a cache refresh, nothing else changes) |
| `game:repo:mods:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:repo:mods:package` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:mods:r2Export` | allow | no | uploads the profile's mod list to Thunderstore, only with confirmUpload |
| `game:repo:mods:r2Import` | allow | no | downloads an r2modman profile code's mods from Thunderstore |
| `game:repo:mods:remove` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:search` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:mods:set` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:mods:setActive` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:repo:mods:sets` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:mods:toggle` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:undo` | allow | no | undoes the newest mod change only, under the mod lock |
| `game:repo:mods:undoList` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:mods:update` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:updates` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:play:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:play:launch` | deny | no | starts the game client on the host: desktop only |
| `game:repo:play:setClientDir` | deny | no | sets a game client folder from a path the browser typed |
| `game:repo:saves:delete` | allow | no | snapshots inside the app's own folders, named by id |
| `game:repo:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:repo:saves:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:repo:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:repo:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:satisfactory:mods:add` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:satisfactory:mods:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:mods:remove` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:satisfactory:mods:search` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:mods:state` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:mods:undo` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:satisfactory:mods:update` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:satisfactory:play:copyFriendPassword` | allow | yes | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:satisfactory:play:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:saves:delete` | allow | no | snapshots inside the app's own folders, named by id |
| `game:satisfactory:saves:download` | deny | no | asks where to save the file with the host's file picker: desktop only |
| `game:satisfactory:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:satisfactory:saves:saveNow` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:satisfactory:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:satisfactory:saves:upload` | deny | no | takes a save file from the host's file picker: desktop only |
| `game:satisfactory:servers:checks` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:servers:commandLine` | allow | yes | the start command with passwords redacted |
| `game:satisfactory:servers:create` | allow | no | installDir is only the default, an existing server's, inside the servers folder or a picked folder (checkedInstallDir); a browser can't pick |
| `game:satisfactory:servers:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:satisfactory:servers:install` | allow | no | SteamCMD into the server's own folder |
| `game:satisfactory:servers:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:servers:live` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:servers:log` | allow | yes | reads app or game state, no side effects outside the app |
| `game:satisfactory:servers:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:satisfactory:servers:restart` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:satisfactory:servers:retrySignIn` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:satisfactory:servers:setAdminPassword` | allow | no | sets a server's admin password (kept in the host's secrets, never sent back) |
| `game:satisfactory:servers:setJoinPassword` | allow | no | sets a server's join password (kept in the host's secrets, never sent back) |
| `game:satisfactory:servers:start` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:satisfactory:servers:stop` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:satisfactory:servers:trustCertificate` | allow | no | trusts the new certificate of a running server the app set up, named by id |
| `game:satisfactory:servers:update` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:satisfactory:settings:apply` | allow | no | config files the game declares, named by id; secrets stay masked |
| `game:satisfactory:settings:get` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:admin:ban` | allow | no | bans a player through the server's admin console |
| `game:sevendays:admin:kick` | allow | no | kicks a player through the server's admin console |
| `game:sevendays:admin:save` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:sevendays:admin:say` | allow | no | a message to the players through the server's admin console |
| `game:sevendays:mods:install` | deny | no | installs a mod picked with the host's file picker (mods:pick, desktop only) |
| `game:sevendays:mods:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:mods:openClientFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:sevendays:mods:pick` | deny | no | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `game:sevendays:mods:remove` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:sevendays:mods:setEac` | allow | no | turns the server's anti-cheat setting on or off, named by id |
| `game:sevendays:mods:toggle` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:sevendays:mods:undo` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:sevendays:play:copyFriendPassword` | allow | yes | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:sevendays:play:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:sandbox:read` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:saves:delete` | allow | no | snapshots inside the app's own folders, named by id |
| `game:sevendays:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:sevendays:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:sevendays:servers:checks` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:servers:commandLine` | allow | yes | the start command with passwords redacted |
| `game:sevendays:servers:create` | allow | no | installDir and dataDir are only the defaults, an existing server's, inside the servers folder or a picked folder (checkedDir); a browser can't pick |
| `game:sevendays:servers:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:sevendays:servers:install` | allow | no | SteamCMD into the server's own folder |
| `game:sevendays:servers:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:servers:live` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:servers:log` | allow | yes | reads app or game state, no side effects outside the app |
| `game:sevendays:servers:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:sevendays:servers:restart` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:sevendays:servers:setGame` | allow | no | game settings (world, difficulty, name) for a server named by id, checked like the form |
| `game:sevendays:servers:start` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:sevendays:servers:stop` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:sevendays:servers:update` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:terraria:modconfigs:copyFromClient` | allow | no | copies mod settings files from the host's own tModLoader into a server, the replaced ones kept in config history |
| `game:terraria:modconfigs:fromClient` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:mods:add` | allow | no | Workshop ids (digits only) downloaded with SteamCMD |
| `game:terraria:mods:client` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:mods:clientRestore` | allow | no | puts the host's tModLoader client mods back from the app's backup |
| `game:terraria:mods:matchClient` | allow | no | matches the host's own tModLoader client to a server, with a backup |
| `game:terraria:mods:remove` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:terraria:mods:state` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:mods:toggle` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:terraria:mods:update` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:terraria:play:copyFriendPassword` | allow | yes | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:terraria:play:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:play:launch` | deny | no | starts the game client on the host: desktop only |
| `game:terraria:saves:delete` | allow | no | snapshots inside the app's own folders, named by id |
| `game:terraria:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:terraria:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:terraria:servers:checks` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:servers:command` | allow | no | one of the console commands the app knows (SAFE_COMMANDS), never a raw line |
| `game:terraria:servers:commandLine` | allow | yes | the start command with passwords redacted |
| `game:terraria:servers:create` | allow | no | installDir is only the default, an existing server's, inside the servers folder or a picked folder (checkedInstallDir) |
| `game:terraria:servers:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:terraria:servers:install` | allow | no | downloads the official server into the server's own folder |
| `game:terraria:servers:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:servers:live` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:servers:log` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:servers:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:terraria:servers:restart` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:terraria:servers:start` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:terraria:servers:stop` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:terraria:servers:update` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:terraria:worlds:import` | allow | no | a world from one of the folders the app finds itself, by index |
| `game:terraria:worlds:new` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:terraria:worlds:sources` | allow | yes | reads app or game state, no side effects outside the app |
| `game:terraria:worlds:use` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:lists:get` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:lists:set` | allow | no | admin/ban/allow lists of a server (id lists, checked) |
| `game:valheim:mods:compare` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:mods:createProfile` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:deleteProfile` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:indexStatus` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:mods:install` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:loader` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:loadIndex` | allow | yes | downloads the Thunderstore package list (a cache refresh, nothing else changes) |
| `game:valheim:mods:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:valheim:mods:package` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:mods:r2Export` | allow | no | uploads the set's mod list to Thunderstore, only with confirmUpload |
| `game:valheim:mods:r2Import` | allow | no | downloads an r2modman profile code's mods from Thunderstore |
| `game:valheim:mods:remove` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:renameProfile` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:search` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:mods:serverModded` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:set` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:mods:setActive` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:sets` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:mods:toggle` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:undo` | allow | no | undoes the newest mod change only, under the mod lock |
| `game:valheim:mods:undoList` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:mods:update` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:updates` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:play:info` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:play:launch` | deny | no | starts the game client on the host: desktop only |
| `game:valheim:play:setClientDir` | deny | no | sets a game client folder from a path the browser typed |
| `game:valheim:saves:clientWorlds` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:saves:delete` | allow | no | snapshots inside the app's own folders, named by id |
| `game:valheim:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:valheim:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:valheim:saves:upload` | allow | no | copies a world from one of the folders the app finds itself (the source must be on its list) |
| `game:valheim:servers:commandLine` | allow | yes | the start command with passwords redacted |
| `game:valheim:servers:create` | allow | no | installDir is only the default, an existing server's or a picked folder (checkedInstallDir); a browser can't pick |
| `game:valheim:servers:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:servers:get` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:servers:install` | allow | no | SteamCMD into the default or an existing server folder (checkedInstallDir) |
| `game:valheim:servers:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:servers:log` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:servers:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:valheim:servers:restart` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:valheim:servers:start` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:valheim:servers:state` | allow | yes | reads app or game state, no side effects outside the app |
| `game:valheim:servers:stop` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:valheim:servers:update` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:coop:guest:act` | deny | no | plays in a friend's world from the desktop window's live map |
| `game:worldbox:coop:guest:chat` | deny | no | plays in a friend's world from the desktop window's live map |
| `game:worldbox:coop:guest:cursor` | deny | no | plays in a friend's world from the desktop window's live map |
| `game:worldbox:coop:guest:join` | deny | no | connects the host PC to the addresses in a code: desktop only |
| `game:worldbox:coop:guest:leave` | allow | no | leaves a friend's world; only closes a connection |
| `game:worldbox:coop:guest:pause` | deny | no | plays in a friend's world from the desktop window's live map |
| `game:worldbox:coop:host:chat` | allow | no | a chat line to the guests, cleaned and cut to 300 characters |
| `game:worldbox:coop:host:kick` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:coop:host:newCode` | allow | no | makes a new invite secret so the old code stops working |
| `game:worldbox:coop:host:setDefaultLevel` | allow | no | what new guests may do: one of three fixed values |
| `game:worldbox:coop:host:setLevel` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:coop:host:start` | deny | no | opens a network listener on the host (and maybe a port on its router): only from the app on that PC |
| `game:worldbox:coop:host:stop` | allow | no | closes the co-op listener and the router port; only ever makes the host less reachable |
| `game:worldbox:coop:pending:clear` | allow | no | forgets an invite that came through the Join dialog; no arguments |
| `game:worldbox:coop:settings` | deny | no | co-op choices include where the listener listens (every network adapter) and asking the router: desktop only |
| `game:worldbox:coop:view` | allow | no | reads the co-op state (the invite code the host is already sharing, guests, choices); no side effects, but the invite code is a secret a view-only device must not get |
| `game:worldbox:coop:watch` | deny | no | streams the live world map into the desktop window and follows the game on that PC: desktop only |
| `game:worldbox:coop:world` | deny | no | the live world map for the desktop window (megabytes of pixels): desktop only |
| `game:worldbox:legacy:cleanup` | deny | no | removes a Windows scheduled task and old program files on the host after a confirmation in front of its screen: desktop only |
| `game:worldbox:legacy:openBackup` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:worldbox:legacy:view` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:manager:set` | allow | no | picks who updates the suite mods: one of two fixed values |
| `game:worldbox:manager:view` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:mods:autoUpdate` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:worldbox:mods:getSuite` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:worldbox:mods:install` | allow | no | installs suite mods by folder name (checked against a strict pattern) from the suite pack |
| `game:worldbox:mods:nmlInstall` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:worldbox:mods:nmlUndo` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:mods:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:worldbox:mods:setEnabled` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:mods:uninstall` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:mods:update` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:worldbox:mods:view` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:overview` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:perf:get` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:play:launch` | deny | no | starts the game client on the host: desktop only |
| `game:worldbox:presets:apply` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:presets:list` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:presets:preview` | allow | yes | what a preset would change, without changing it |
| `game:worldbox:presets:undo` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:saves:check` | allow | yes | checks the save slots, changes nothing |
| `game:worldbox:saves:deleteSnapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:openFolder` | deny | no | opens a folder in the host's file manager: desktop only |
| `game:worldbox:saves:preview` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:saves:repair` | allow | no | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:restore` | allow | no | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:restoreAutosave` | allow | no | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:snapshot` | allow | no | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:verify` | allow | yes | checks a snapshot's files, changes nothing |
| `game:worldbox:saves:view` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:settings:get` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:settings:set` | allow | no | keeps snapshots to keep; paths can only be reset to the detected ones (null), never set |
| `game:worldbox:studio:dismiss` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:studio:import` | allow | no | imports WorldBox Studio data from its own known folders on the host |
| `game:worldbox:studio:scan` | allow | yes | reads app or game state, no side effects outside the app |
| `game:worldbox:studio:undo` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:configs:files` | allow | yes | config files the game declares, named by id; secrets stay masked |
| `hub:configs:history` | allow | yes | config files the game declares, named by id; secrets stay masked |
| `hub:configs:read` | allow | yes | config files the game declares, named by id; secrets stay masked |
| `hub:configs:scopes` | allow | yes | config files the game declares, named by id; secrets stay masked |
| `hub:configs:undo` | allow | no | config files the game declares, named by id; secrets stay masked |
| `hub:configs:writeRaw` | allow | no | config files the game declares, named by id; secrets stay masked |
| `hub:configs:writeValues` | allow | no | config files the game declares, named by id; secrets stay masked |
| `hub:deck:info` | deny | no | whether the desktop window runs in Steam's Game Mode: about the host's own screen, not a browser's |
| `hub:deck:keyboard` | deny | no | opens a program or web page on the host's screen: desktop only |
| `hub:diagnose:answer` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:diagnose:back` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:diagnose:launch` | deny | no | starts the game client on the host: desktop only |
| `hub:diagnose:restore` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:diagnose:start` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:diagnose:suspects` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:diagnose:view` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:firewall:allow` | deny | no | needs an admin prompt (UAC) on the host's screen |
| `hub:firewall:remove` | deny | no | needs an admin prompt (UAC) on the host's screen |
| `hub:firewall:status` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:fixes:set` | allow | no | turns one of our registry fixes on or off, by id |
| `hub:fixes:state` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:games:art` | allow | yes | Steam's pictures of a registry game, as data: URLs |
| `hub:games:cached` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:games:detect` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:joinAddress:get` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:joinAddress:set` | allow | no | saves the address friends join a server of the app at (checked to be an address) |
| `hub:link:take` | allow | yes | a join link that reached the host (none in headless mode, so always nothing) |
| `hub:notify:clear` | allow | no | clears the bell's history |
| `hub:notify:example` | allow | no | shows an example alert |
| `hub:notify:get` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:notify:history` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:notify:read` | allow | no | marks the bell's alerts as seen, for every device |
| `hub:notify:set` | allow | no | alert settings (checked patch) |
| `hub:notify:webhook:add` | allow | no | stores a Discord webhook (strict parser, encrypted at rest, only masked links come back) |
| `hub:notify:webhook:remove` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:notify:webhook:replace` | allow | no | replaces a stored Discord webhook link (strict parser) |
| `hub:notify:webhook:test` | allow | no | posts a test message to a stored or given Discord webhook (strict parser) |
| `hub:notify:webhook:update` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:create` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:delete` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:duplicate` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:export` | allow | yes | a mod profile as a code: mod names and versions, nothing secret |
| `hub:profiles:games` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:profiles:import` | allow | no | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `hub:profiles:list` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:profiles:preview` | allow | yes | decodes a profile code and lists every mod in it |
| `hub:profiles:rename` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:switch` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:turnOff` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:turnOn` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:report:build` | allow | no | the scrubbed problem report; it quotes recent app and server logs, so a view-only device never gets it |
| `hub:report:copy` | deny | no | puts the report on the host's clipboard; a browser copies it to its own clipboard instead |
| `hub:report:save` | deny | no | a save dialog on the host's screen; a browser downloads the report itself |
| `hub:routerPorts:state` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:saves:list` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:saves:snapshots` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:secrets:copy` | deny | no | puts a password on the host's clipboard; the window never gets a secret |
| `hub:secrets:status` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:servers:checks` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:servers:fix` | allow | no | a pre-start check's own one-click fix, by id, with an undo point |
| `hub:servers:list` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:servers:start` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `hub:servers:stop` | allow | no | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `hub:servers:undoFix` | allow | no | puts a pre-start fix back, by id |
| `hub:settings:get` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:settings:set` | guard | no | app settings, but not the SteamCMD folder (a folder on the host the app runs a program from) |
| `hub:share:export` | allow | no | makes a share code; secrets the app keeps are refused in it, but it can carry the join password when asked |
| `hub:share:import` | allow | no | same import as the desktop app: official mod sources only, after the preview |
| `hub:share:preview` | allow | yes | decodes a share code and lists every mod and setting it would change |
| `hub:steam:open` | deny | no | opens a program or web page on the host's screen: desktop only |
| `hub:updates:ack` | guard | no | "play anyway" is fine; "and launch the game" would start the client on the host |
| `hub:updates:check` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:updates:rollback` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `hub:updates:status` | allow | yes | reads app or game state, no side effects outside the app |
| `hub:updates:undoRollback` | allow | no | acts on things the app already has, named by id; the handler checks every argument |
| `network:checkUpnp` | allow | yes | asks the host's router about one port number (checked) |
| `playit:install` | deny | no | runs an installer (winget) on the host with its own prompt |
| `playit:openDashboard` | deny | no | opens a program or web page on the host's screen: desktop only |
| `playit:setup` | deny | no | opens playit's interactive setup console on the host's screen |
| `playit:start` | allow | no | starts the playit agent the host already has (found by the app, not named by the browser) |
| `playit:state` | allow | yes | reads app or game state, no side effects outside the app |
| `remote:hosts:check` | deny | no | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `remote:hosts:inspect` | deny | no | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `remote:hosts:list` | deny | no | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `remote:hosts:open` | deny | no | opens a paired host in a window on this PC's screen: desktop only |
| `remote:hosts:pair` | deny | no | pairs this PC with another host and keeps that host's key here: desktop only |
| `remote:hosts:remove` | deny | no | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `remote:hosts:rename` | deny | no | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `shell:openAppData` | deny | no | opens a folder in the host's file manager: desktop only |
| `shell:openExternal` | deny | no | opens a program or web page on the host's screen: desktop only |
| `shell:openPath` | deny | no | opens a folder in the host's file manager: desktop only |
| `system:info` | allow | yes | reads app or game state, no side effects outside the app |
| `updater:check` | allow | yes | reads app or game state, no side effects outside the app |
| `updater:getVersion` | allow | yes | reads app or game state, no side effects outside the app |
| `updater:install` | deny | no | downloads and runs an installer from a URL the window sends |
| `updater:openReleasePage` | deny | no | opens a program or web page on the host's screen: desktop only |
| `window:close` | deny | no | controls the desktop window, which a headless host doesn't have |
| `window:maximize` | deny | no | controls the desktop window, which a headless host doesn't have |
| `window:minimize` | deny | no | controls the desktop window, which a headless host doesn't have |
<!-- channel-table:end -->

## 5. Running it

### Command line

```
kestrels-nest --headless [--port 7979] [--lan | --bind <address>] [--allow-host <name>]... [--keep-servers-on-exit]
kestrels-nest --pair [--view-only] | --list-devices | --revoke <id|name|all>
kestrels-nest --set-role <id|name> --view-only | --full
kestrels-nest --headless --help
```

- `--port`: default 7979.
- `--lan`: listen on all addresses, HTTPS, Host allowlist from the box's addresses and names.
- `--bind <address>`: one address only (for example the Tailscale address), HTTPS unless it is
  loopback.
- `--allow-host <name>`: one more name browsers may use (a DNS name, a Tailscale MagicDNS
  name). Needs `--lan` or `--bind`.
- `--keep-servers-on-exit`: on stop, leave game servers that can run on their own (Linux,
  detachable ones) running; the next start picks them up. Default: stop them gracefully first.

Wrong flags print the usage and exit with code 2. With a packaged app the binary is
`kestrels-nest` (the .deb/pacman packages put it on PATH); in development:
`npx electron . --headless` (Linux without a display: add `--no-sandbox` for the unpacked
dev Electron, whose sandbox helper isn't setuid).

### Logs

Everything the server says goes to stdout (so the terminal or the journal) and to
`<data>/remote/headless.log` (0600, rotated at 5 MB): start, pairings, refused requests and
denied channels with the device name, revocations, stops. Pairing codes and tokens are never
logged.

### systemd

- **User unit** (simplest): [`docs/headless/kestrels-nest-headless.service`](headless/kestrels-nest-headless.service).
  Needs `sudo loginctl enable-linger $USER`: without linger the user's systemd stops about 10
  seconds after the last login session ends and takes the service with it (seen in the WSL
  test: the service stopped 10 s after the last shell closed; the servers were saved, but they
  are stopped). Tested in WSL (systemd 259, user manager, no linger) with a test copy of this
  unit: start, `systemctl --user stop` with Valheim running (world saved, 3 s), restart.
- **System unit** with a dedicated user:
  [`docs/headless/kestrels-nest-headless-system.service`](headless/kestrels-nest-headless-system.service).
  Never as root.

Both use `KillMode=process` and `TimeoutStopSec=150`: systemd signals only the app, which
stops the game servers in their own graceful way (Valheim saves on SIGINT, PZ on `quit`, ...)
within 120 s, then exits; with `--keep-servers-on-exit` it leaves them running instead.
Both are ordered `After=dbus.socket dbus.service`: Electron quits on the spot when its message
bus goes away, so on a shutdown or logout the app has to be stopped before the bus (review H12).

**Each server in a scope of its own** (Linux, headless and the desktop app, under a systemd
*user* manager; review O3). A game server starts through `systemd-run --user --scope --unit=kestrels-nest-<game>-<server>-<time>.scope
--property=Before=<the app's units> -- <the server's own command line>`. systemd-run makes the
scope and then *becomes* the server (exec: same PID, same pipes, same session), so stopping,
console commands, killing the process tree, run records and adopting after a restart work as
before. The scope is ordered `Before=` the app's service (from `KN_SYSTEMD_UNIT=%n` in the user
unit, and the cgroup the app started in) and the `app-kestrels\x2dnest-<pid>.scope` Chromium may
move the app into, and `After=dbus.socket dbus.service`, so the user's bus also waits for the
app (H12; the unit files have that line too). So:

- `systemctl --user stop/restart kestrels-nest-headless`: only the app is signalled, as before;
  the scopes aren't touched (`Before=` only orders, it doesn't pull them along).
- The whole user manager going down: systemd stops the app's units first (the app saves and
  stops every server its own way), and the server scopes only after that, when they are empty.
  Before, servers in Chromium's scope got SIGTERM at the same moment as the app.
- `--keep-servers-on-exit`: the servers stay in their own scopes, not in the app's cgroup.
- `systemctl --user list-units 'kestrels-nest-*'` shows which server runs where.

When it can't be used the server starts as a child of the app, as before, and the log says why
once: not Linux, no `systemd-run`, no user manager (the system unit, distributions without
systemd, a desktop without it), or a test start (`systemd-run --user --scope -- true`) failed.
`KN_NO_SERVER_SCOPE=1` turns it off. Project Zomboid's own start (`start-server.sh`) goes the
same way.

**The desktop app on Linux** uses the same code (branch `desktop-scopes`). Started from the
menu, the app lives in a unit the desktop made: GNOME's `app-gnome-kestrels\x2dnest-<pid>.scope`,
KDE's `app-kestrels\x2dnest@<id>.service` (and sometimes Chromium's own scope after that); from
a terminal, a login session's `session-<n>.scope` (the system manager's: nothing to order
against, the servers still get scopes of their own). The server scopes are ordered `Before=`
those units (names read from `/proc/self/cgroup`, backslashes doubled for systemd-run). At
logout or shutdown systemd stops the app's unit first and sends the app SIGTERM: nobody can
answer the quit question then, so the desktop app does what its default button does, without
asking: the window goes, every server saves and stops its own way (80 s at most), the app quits,
and only then are the server scopes stopped, empty. SIGHUP the same. The quit question is as
before (Stop servers / Keep running in background / Cancel); servers kept running stay in their
own scopes (in KDE's app service they used to be killed when the app quit) and the next start
adopts them. Also falls back inside a Flatpak or Snap and in Steam's Game Mode (Steam Deck), with
the reason on stdout once (`[servers] ...`). Windows: unchanged.

Stopping a scope signals *every* process in it, Chromium's helpers too (unlike the headless
units' `KillMode=process`). With its zygote gone Chromium can't start a GPU process again, and
after three failed tries it quit on the spot ("GPU process isn't usable. Goodbye."), 10 ms
into the servers' stop (found in the WSL test below; Valheim still saved because the app's
SIGINT had gone out first, but a game stopped by a console command or RCON would not have). So
on SIGTERM/SIGHUP the desktop app first adds `--disable-gpu-process-crash-limit` to its own
command line: Chromium then keeps retrying instead of giving up, which keeps one core busy
until the app quits (closing the windows doesn't stop the retries: tried). A plain
`kill <pid>` of the main process only touches the main process.

Limits: a desktop that takes the display away before it stops the app's unit makes Electron
quit at once (like H12's bus); the servers then keep running in their scopes and are adopted by
the next start, or stopped by systemd when the user manager goes. Not tested on a real GNOME or
KDE logout (WSLg has no desktop session).

Stop behaviour: SIGTERM, SIGINT and SIGHUP start the stop. A second Ctrl+C quits at once; a
repeated SIGTERM is ignored (systemd sends one more when the whole user manager goes down) so
it can't cut a world save short. `Restart=on-failure` brings it back after a crash, and the
restarted app adopts the servers that kept running (next section).

### Servers across restarts

The core supervisor already records running servers (run records with PID and start time) and
adopts them on start when the PID still belongs to that server. Headless uses this as is:

- `systemctl --user restart` with `--keep-servers-on-exit`: servers keep running, the new
  process adopts them, the browser shows them running (tested with Valheim in WSL).
- Without the flag: servers are saved and stopped, and started again only by a person (or by
  the game's own "start with the app" setting).
- A crash: the servers keep running (they are detached on Linux) and are adopted on restart.

### Windows as the host (optional)

`--headless` works on Windows too (tested: the whole browser check passes against
`127.0.0.1`). What a Windows host still lacks:

- **Running without a login.** A service would need a wrapper (NSSM, WinSW, or the Task
  Scheduler "run whether user is logged on or not"); a Task Scheduler task at logon is the
  simple path. Electron as a real Windows service (session 0) is untested.
- **Graceful stop.** Windows has no SIGTERM for a windowless process; `taskkill` without `/F`
  sends WM_CLOSE to windows the process doesn't have. A stop endpoint, or a named-pipe "stop"
  command used by a `--stop` switch, would be needed. Today: Ctrl+C in the console works.
- **Servers outliving the app.** Windows servers run in the app's job; they don't survive the
  app (same as the desktop app on Windows).
- The firewall prompt for the port appears on the host's screen once (`--lan`).

### WSL

WSL is a fine test bed but not a server: the distro shuts down when no Windows-side process
keeps it running, systemd units included. Keep a `wsl` session open (or a scheduled
`wsl -e sleep infinity`) if you run it there for real. Browsers on Windows reach it at the
WSL address that `--lan` prints.

## 6. The desktop app as a client (branch `remote-client`)

The desktop app can manage a headless host itself, so you don't need a browser for it.
**Settings > Remote hosts** adds a host. Once at least one is added, a **Remote** list in the
sidebar shows each host and whether it's online. Clicking a host opens it in a window of its
own. People who never add a host see only the Settings card.

### Adding a host

1. **Address.** You can type `https://box:7979`, `box`, `box:7979`, `192.168.1.20`, `[fd7a::1]:7979`
   or `127.0.0.1:7979`. Without a port the app uses 7979; without a scheme it uses https, and on
   this computer it falls back to http. The checks are in `shared/remote/client.ts`
   (`parseHostAddress`):
   - plain http only for loopback (127/8, `::1`, `localhost`)
   - no user name or password, path, query or fragment
   - no `0.0.0.0`
   - no number forms that a URL parser would read as another address (`127.0.0.010`,
     `1.2.3`, `0x7f.1`, `2130706433`)
2. **Looking.** The main process reads the certificate with a bare TLS hello: it sends nothing
   else and closes the connection. Then it asks `GET /api/session` without a key, through a
   scratch session pinned to that certificate. A headless host answers 401 with its own JSON.
   Anything else gets a plain message:
   - 421: "use one of its printed addresses or `--allow-host`"
   - nothing answers: "is it running"
   - a name that isn't found
   - not https: "a host on the network needs `--lan`"
3. **Checking the certificate.** The dialog shows the SHA-256 fingerprint in four lines of
   eight pairs. **Pair** stays disabled until you tick "It matches the fingerprint the host
   printed". This step is skipped for plain http on this computer.
4. **Pairing code.** You also give the host a name in this app, and this PC a name on the
   host (by default the computer's name). `POST /api/pair` goes through a fresh scratch session
   that accepts only the certificate you were shown. If the host shows another one in
   between, the request fails before anything is sent, and you start again. The key comes out
   of that session's cookie jar, goes into the store, and the scratch session is cleared.

Failures:

| What happened | What you see |
|---|---|
| Wrong code (403) | "That code isn't right. Check it on the host and type it again. After a few wrong tries the host makes everyone wait 15 minutes." |
| Expired, used up, none made, too many devices | The host's own message, which already says what to run |
| Rate limited (429) | The host's "Too many wrong codes. Try again in N minute(s)." |
| Certificate moved during pairing | Nothing sent; back to the address step |

### Where the key lives

`<userData>/remote-hosts/hosts.json` holds the name, the origin, the pinned fingerprint, and this
PC's device id and name on the host. Nothing in it is secret.

`<userData>/remote-hosts/secrets.json` holds each host's device key. It goes through the app's
secrets store (`createSecretStore`), so it's encrypted with `safeStorage` where the OS offers it,
with the same fallback as every other secret where it doesn't.

Only the main process reads the key, for two things:

- to put it into that host's window session as the host's own `HttpOnly` cookie
- to ask that host about this PC (`/api/session`, `/api/logout`, `/api/devices/revoke`)

What the window gets (`viewOf`, the `remote:hosts:*` answers) never contains it. A unit test
checks this, and the real test checks it again against the actual files.

### The host's window

- **A session per host and pin.** The partition is `kn-remote-<id>-<first 16 hex of the
  fingerprint>` (`-http` for plain http). There's no `persist:`, so it lives in memory only: the
  cookie never lands in a browser profile on disk. A new pinned certificate is a new session, so
  nothing the old one cached carries over: connections, or Chromium's per-session memory of a
  verified certificate (measured: Chromium asks the verify procedure only once per session).
- **Pinning** (`setCertificateVerifyProc` + `pinDecision`). For the host's own name, only the
  pinned fingerprint is accepted (`callback(0)`). Any other certificate for that name, even a
  CA-signed one, is refused (`-2`) and remembered as "certificate changed". There's never a
  warning page or a "continue anyway". Other hostnames get Chromium's normal checks (`-3`): the
  host's page loads mod pictures from Steam's and Thunderstore's servers, and its own CSP
  already limits what it may load.
- **The window.** It's a normal framed `BrowserWindow` titled "<host name> - Kestrel's Nest",
  with:
  - no menu
  - **no preload**, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`,
    `webviewTag: false`
  - devtools only in unpackaged runs

  The host's page brings its own `window.hub` (the browser shim). Nothing of this app's IPC
  exists there. The `remote:hosts:*` handlers also refuse any sender that isn't the app's own
  window.
- **Navigation** (`remoteNavigation`, used by `will-navigate`, `will-redirect` and the window
  open handler):
  - the host's own origin: allowed
  - its `/pair` page: the window closes, because the host no longer knows this PC and the app
    takes over
  - other http(s) links: the user's browser, as in the app's own window
  - anything else (`file:`, `data:`, `javascript:`, another app's protocol, credentials in the
    URL): blocked
- **Permissions.** The session grants only `clipboard-sanitized-write` (the page's Copy
  buttons). Camera, location, notifications, devices and downloads are refused.
- **Closing.** Closing the app's main window closes the host windows.

### States and what the app does

The app checks every host when it starts, every 30 seconds while hosts exist, and when the
window comes back to the front. Each check is `GET /api/session` with the key, 5 seconds at most.

| State | When | Sidebar | What to do |
|---|---|---|---|
| online | 200 | green dot, "Online" | click opens the window |
| offline | nothing answered | grey, "Offline" | click says "didn't answer, is it running" |
| removed | 401: revoked on the host, or idle 90 days | yellow, "Pair again" | click opens Settings at that host; "Pair again" keeps its name and id and replaces the key |
| cert-changed | the host's name showed another certificate | red, "Certificate changed" | never accepted on its own. Settings explains it: normal after a new certificate, but also what someone in between looks like. "Check and pair again" shows the old fingerprint struck through, the new one, the same tick box, and asks for a **new pairing code**. On success the new certificate is pinned, and the host's old entry for this PC is revoked with the new key. |
| busy | 429 | yellow, "Wait a bit" | try later |
| problem | 421 or anything else | yellow, with the message | |

Why a cert change needs a new pairing code and not just "trust the new fingerprint": on
`kestrels-nest --pair` the host prints the code right next to its fingerprint, so the person has
to look at the host's own screen. If someone in between is presenting the new certificate,
trusting it would hand them this PC's key, while a new code gives them nothing they can reuse.

If the window is open when the host revokes this PC, the shim's event stream fails and it goes
to `/pair`. The app catches that navigation, closes the window, marks the host "removed" and
shows a toast with "Open Settings". A main-frame load failure closes the window with the reason
from a fresh check.

**Removing** a host closes its window. If the host can be reached through the pinned session
with its key, the app sends `POST /api/logout`, so the host forgets this PC too. The entry and
the key are then deleted and the session is cleared. If the host couldn't be told, the toast
gives the `--revoke` line to run there.

### Roles

The client only pairs. Whatever the host decides about this device at pairing (a "view only"
role, branch `headless-roles`) is the host's business. The window shows the host's own page,
which applies the role as it would in any browser. Nothing here depends on roles or blocks them.

### Channels

`remote:hosts:list`, `check`, `inspect`, `pair`, `rename`, `remove` and `open` are desktop-only.
They're denied for browsers on a headless host (section 4) and aren't even registered in
headless mode. The window's events are `remote:hosts:changed` (the list) and
`remote:hosts:problem` (a window had to close). The channel scan reads
`core/main/remote/clientElectron.ts`, while the rest of `core/main/remote/` stays skipped.

### Code

- `shared/remote/client.ts`: addresses, fingerprints, `pinDecision`, `partitionFor`,
  `remoteNavigation`, status words. Pure: the window bundle uses it too.
- `core/main/remote/hostStore.ts`: hosts.json, the keys, and `viewOf`.
- `core/main/remote/client.ts`: inspect, pair, probe, prepareOpen, rename and remove, over a
  `ClientTransport`.
- `core/main/remote/clientElectron.ts`: the Electron transport (`net.request` in the pinned
  session, `tls` for the certificate), the windows, and IPC.
- `core/ui/remote/remoteHostsStore.ts`, `RemoteNav.tsx`, `RemoteHostsSettings.tsx`.

### Tests

- `shared/remote/client.test.ts`:
  - address validation: accepted forms; refused schemes, paths, credentials, ports and
    numeric tricks; http only on loopback
  - fingerprint forms
  - the pinning decision: accept, changed, another host, no pin
  - partition naming: per host and pin, never `persist:`
  - cookie names
  - the navigation rule
- `core/main/remote/client.test.ts`, against the real `RemoteServer` over real HTTP(S):
  - https pairing with the checked certificate
  - the key encrypted on disk and absent from every view
  - the scratch session cleared
  - http on this computer only
  - a wrong code, then the 15-minute lockout
  - the host's own words for a missing code
  - a different certificate refused without the code being sent
  - revoked on the host -> removed -> pair again in place
  - certificate changed -> refused without sending the key -> re-pair pins the new one and
    revokes the old device
  - offline
  - rename
  - remove telling the host (and not, when it's gone)
  - the cookie names matching the server's
  - a damaged or hand-edited hosts file

**Real test on Windows (2026-12-04).** Two copies of the unpackaged app from this branch (vite
build) ran side by side:

- a headless host with its own `--user-data-dir` (`C:\KNTest\remote-host`)
- the desktop app with its own data folder (`C:\KNTest\remote-client`), driven over CDP

Port 7980 was used because another branch's dev host had 7979. Two runs:

- **http**: the host on `127.0.0.1:7980`.
- **https**: `--bind 127.0.0.2`. That's loopback, so nothing is on the LAN, but the host
  treats it as a non-loopback bind, so it's HTTPS with its own certificate.

Both runs passed:

- **Address and certificate.** `http://192.168.1.50` was refused with the plain-http message.
  Over https, the dialog showed exactly the fingerprint of the host's `cert.pem`, and **Pair**
  stayed disabled until the box was ticked.
- **Pairing.** A wrong code showed the friendly message. The right code paired: the host's
  `--list-devices` showed this PC, and the sidebar got "Remote hosts / This computer, Online".
- **The key.** `secrets.json` holds it as `enc: "os"` (DPAPI), and it appears nowhere in
  `remote:hosts:list`.
- **Opening the host from the sidebar.** The window loaded the host's page ("Remote:
  127.0.0.x:7980" in the title bar). There, `document.cookie` was empty and there was no
  `require`, `process` or IPC. `window.hub.remoteHosts.list()` was refused by the host
  ("only works in the app on the host"). The guide was skipped and the **Valheim page**
  opened.
- **The window's limits.** `location.href = 'file:///...'` was blocked, and `window.open` of
  it returned null.
- **Revoke.** `--revoke all` on the host: the window closed by itself within the event
  stream's re-check. The app showed "needs pairing again" with "Open Settings", and the host
  read "Pair again". "Pair again" with a new code brought it back online in place.
- **Certificate change** (https). The host was restarted with its `tls` folder deleted, so it
  had a new certificate. The check reported `cert-changed` with the new fingerprint, the pin
  was unchanged, and opening was refused with the warning. "Check and pair again" showed the
  old fingerprint struck through next to the new one, the tick box, and a new code. After
  that it was online with the new pin, and the host listed only the new device (the old one
  was revoked).
- **Remove.** `{ toldHost: true }`. The host's `--list-devices` was empty, and the sidebar
  entry was gone.
- **Renderer errors** in the client's log: none.

Not tested: a host on another machine over the real LAN (`--lan` on 0.0.0.0, the Windows
firewall prompt), Linux as the client, and `npm run dev` with the vite dev server. The test
used the built renderer so the client could have its own data folder.

## 7. Review

A pass over the finished branch as an attacker on the LAN, as a malicious web page, and as a
compromised paired browser. Findings and what was done:

| # | Finding | Severity | Status |
|---|---|---|---|
| H1 | **Unclassified channels.** New channels from other branches would be callable from a browser if the default were allow. | high | Fixed by design: fail closed; the test fails on unclassified channels, so a merge that adds channels breaks the build until they are classified. |
| H2 | **Body size before pairing.** `/api/pair` read up to the 8 MB API limit from anyone on the network. | medium | Fixed: 4 KB before pairing (test). |
| H3 | **Pairing code in the journal.** Under systemd the banner printed the code into the journal, readable by members of `adm`/`systemd-journal` on many distributions; codes made from a browser were also logged. | medium | Fixed: printed only to a terminal; otherwise only the file's path. The log says a code was made, not the code. |
| H4 | **A repeated SIGTERM skipped the world save.** When the user manager stops (shutdown, logout without linger), systemd signals the service and then Chromium's own scope; the second signal, 1 ms later, hit "quit now". Found in WSL. | medium (data loss) | Fixed: only a second Ctrl+C forces (unit test). Re-run in WSL: the log shows `SIGTERM again: still stopping the servers` and Valheim's `World save (5/5) done`. |
| H5 | **Paths from a browser.** PZ's settings/profile/SteamCMD channels take paths; a browser could point them anywhere (write configs into `~/.ssh`, run SteamCMD from a chosen folder). | high | Fixed: those are guards; paths must be inside folders the app already knows for that game; path-setting settings keys are refused; the SteamCMD folder is not settable from a browser at all. |
| H6 | **Secrets.** Could a browser get a password? | info | The window never gets secrets in the app either (masked values, redacted command lines); the one channel that puts one on a clipboard is denied. `fs:readFile` is confined to config folders as in the app. |
| H7 | **Device names in the page.** The name is user input and is injected into `index.html`. | low | HTML-attribute escaped; length- and character-limited at pairing. |
| H8 | **Static files.** Path traversal via `/../`, encoded dots, backslashes, NUL. | low | Paths are normalised and must stay inside `dist/`; tests for each form. |
| H9 | **Event streams after revoke.** | low | Revoke closes that device's streams at once; others re-check every 20 s. |
| H10 | **Timing on code compare / token lookup.** | low | Codes are compared with `timingSafeEqual`; tokens are looked up by hash. |
| H11 | **Slowloris / many streams.** | low | Header timeout 15 s, request timeout 60 s, at most 32 event streams. |
| H12 | **The app quit when the user's D-Bus stopped.** When the user manager goes down (shutdown, logout without linger), systemd stopped the user's message bus (`dbus.service`) at the same moment as the app, and Electron quits on the spot when its bus goes away: in WSL the app was gone 13 ms after the bus, a few ms into its graceful stop, so the servers got systemd's SIGTERM instead of the app's stop (Valheim happened to save on it). It was there before roles and server scopes (the 09:37 run behind H4 shows it too); found while testing O3. | medium (data loss) | Fixed by ordering: both unit files have `After=dbus.socket dbus.service`, so systemd stops the app first and the bus only after it. Re-run in WSL (one `systemctl --user stop` of the service, Chromium's scope, `dbus.service` and the server's scope, the order a user-manager shutdown uses): the app stopped Valheim its own way (`World save (5/5) done`), the server's scope ended empty, then the service, then the bus. If the bus still goes away some other way (it crashes, or a unit file without that line), the app quits at once as before: the servers keep running in their own scopes and the service's restart adopts them, as after any crash (section 5, Servers across restarts). |
| O1 | **Paired = trusted.** A paired browser can start/stop servers, install mods, edit configs and run console commands on game servers. | fixed (roles) | Devices are full access or view only (section 3, Roles). A view-only device can only call channels that look, enforced in the dispatcher; every rule says read or act and a test fails when one doesn't; secrets are cut out of events for everyone and out of answers for viewers. Full access is still "what a person at the app can do": pair only your own devices with it. |
| O2 | **Self-signed certificate.** The first visit shows a warning; a user who clicks through without comparing the fingerprint can be MITM'd on that first visit. | accepted | Printed fingerprint on every start and in `--pair`. Behind Tailscale, `--bind` to the Tailscale address (WireGuard already encrypts). |
| O3 | **Chromium's systemd scope.** Under a systemd *user* manager Chromium sometimes moves itself into an `app-kestrels-nest-<pid>.scope` (2 of 4 starts in WSL); game servers started then were in that scope too. `systemctl --user stop/restart` was unaffected (only the app is signalled, servers saved: tested). But when the whole user manager goes down (shutdown, logout without linger), systemd also sent SIGTERM straight to everything in the scope, game servers included, next to the app's own graceful stop. | fixed | Each server starts in a scope of its own through `systemd-run --user --scope`, ordered after the app's units (section 5, systemd), so the app's graceful stop comes first and nothing else signals the servers. Moving the app back into the service's cgroup was the other option: it races Chromium's own move and has to move every Chromium helper process, so it wasn't taken. Falls back to the old start where systemd-run or a user manager isn't there (the system unit has no user bus, so no Chromium scope either). Tested in WSL, section 8 (and H12, found on the way). The desktop app on Linux does the same since branch `desktop-scopes` (section 5, systemd, "The desktop app on Linux"): its servers are ordered after the scope or service the desktop started it in (GNOME, KDE) and after D-Bus, a SIGTERM or SIGHUP stops its servers without the quit question, and it also falls back in a Flatpak, a Snap and Steam's Game Mode. |
| O4 | **Secrets without a keyring.** On a headless Linux box `safeStorage` has no keyring, so secrets are in a 0600 file. | accepted | The same fallback as the desktop app without a keyring; the box's disk encryption covers it. |

## 8. Tests and checks

- Unit: wire format, rate limiter, Host/Origin guards, device store (codes, burning, expiry,
  hashing, revoke, idle expiry, file modes, lock, roles: a code's role, devices from before
  roles are full, set-role), certificate (parses, SANs, fingerprint, reuse and renewal),
  option parsing (`--view-only`, `--set-role`), stop signals (`units.test.ts`); redaction
  (`redact.test.ts`).
- Server: pairing, cookie flags, 401/403/415/421/429 paths, traversal, revoke closing streams,
  targeted replies, body limits; a view-only device reads (without secrets) and is refused
  every act, code, revoke of others and role change; secrets cut from every event and password
  fields from a viewer's (`server.test.ts`); the IPC tap and dispatcher (`bridge.test.ts`);
  every channel classified, every rule says read or act, no changing channel counts as read,
  view-only decisions (`channels.test.ts`); the browser transport, the view-only refusal as a
  plain sentence and one toast, reload on a role change, hub shape
  (`core/ui/remote/install.test.ts`); which buttons a viewer gets greyed out
  (`core/ui/remote/viewOnly.test.ts`).
- Server scopes (`core/main/process/systemdScope.test.ts`): finding systemd-run and the user
  manager, the app's units from its cgroup (v1 and v2, service, Chromium's scope, a login
  session), unit names, the command line (the server's arguments untouched after `--`), the
  fallbacks (not Linux, no systemd-run, no user manager, a failed or timed-out test start,
  turned off), and real child processes through a stand-in systemd-run that execs the server
  like the real one: same PID, stdin stop, a server made of several processes (each part in
  its own scope), and the plain start when the launcher says no. PZ's start through it
  (`games/pz/main/platform/linux.test.ts`).
- Server scopes in WSL (Ubuntu, systemd 259, a test copy of the user unit, a real Valheim
  server started from a browser, not public). The server ran in
  `kestrels-nest-valheim-<id>-<time>.scope` with the app as its parent (pipes) and its own
  process group and session; the scope was ordered `Before=` the service and, when Chromium had
  moved the app (the second start, both times), `Before=` the `app-kestrels\x2dnest-<pid>.scope` too (that
  name needed its backslash doubled for systemd-run, found here). A user-manager shutdown,
  without shutting one down: one `systemctl --user stop` of the service, Chromium's scope,
  `dbus.service` and the server's scope, twice (with and without Chromium's scope). Each time
  the app's SIGINT stopped Valheim (`OnApplicationQuit`, `World save (5/5) done`), the server's
  scope ended empty without a signal from systemd, then the app said bye, then the service, then
  the bus stopped. Before the D-Bus ordering a real user-manager stop (no linger, the last WSL
  session ended) killed the app 30 ms into its stop (H12). Not tested: a real shutdown of the
  box, a distribution without systemd, the system unit (both fall back to the old start: unit
  tests), Project Zomboid (never started in tests).
- Desktop server scopes, unit tests (branch `desktop-scopes`): the desktop app's unit from its
  cgroup (GNOME `app-gnome-kestrels\x2dnest-1234.scope`, KDE `app-kestrels\x2dnest@<id>.service`
  escaped and plain, a login session, cgroup v1+v2 hybrid), `Before=` with the backslash doubled
  for both the desktop's and Chromium's scope, `After=` D-Bus, the Flatpak / Snap / Game Mode
  fallbacks (no test start, said once), a detachable server through the stand-in systemd-run:
  its run record names the server's own program and PID, "Keep running" leaves it, the next
  supervisor adopts and stops it (`systemdScope.test.ts`); the signal stop: hides, stops every
  server without asking, one server's error doesn't block the rest, a repeated signal is ignored,
  quits once, gives up waiting after a while (`core/main/quitPlan.test.ts`).
- Desktop server scopes in WSL (2026-12-04, Ubuntu, systemd 259, WSLg display, no linger, a WSL
  session kept open). The desktop app (unpacked build of the branch, with its window) was started
  inside `systemd-run --user --scope --unit=app-test-kestrels\x2dnest-<n>.scope`, standing in for
  a desktop launcher; Valheim (port 2456, `-public 0`) started over CDP. (a) Valheim ran in
  `kestrels-nest-valheim-s-<id>-<time>.scope`, the Electron main process its parent, its own
  session; the scope had `Before="app-test-kestrels\\x2dnest-<n>.scope"` (and Chromium's
  `app-kestrels\\x2dnest-<pid>.scope` too in the runs where Chromium moved the main process, 7
  of 9 starts) and `After=dbus.socket dbus.service`. (b) One `systemctl --user stop` of the
  app's scope(s) and the server's scope: in the first run Chromium died 10 ms in ("GPU process
  isn't usable", see above); Valheim saved anyway thanks to the app's SIGINT, then got systemd's
  SIGTERM 30 ms later. With the fix, three runs (one with `dbus.service` in the same
  transaction): the app logged `SIGTERM: stopping 1 server(s)`, Valheim saved (`World save (5/5)
  done`) and exited, its scope ended empty with no "Stopping" from systemd, the bus stopped only
  after that, then the app's scope; nothing left over, about 3 s. (c) SIGKILL to everything in
  the app's scopes (a crash): Valheim kept running in its own scope (before, in the app's scope,
  it would have been killed with it). The next start (in a new scope) showed it `running` (adopted
  from its run record); stopping it from the app saved the world, and in another run stopping
  only the app's scope made the app stop the adopted server (`World save (5/5) done`) before it
  quit. Not tested: the "Keep running in background" button itself (a native dialog; the unit
  test covers release and adoption), a real GNOME/KDE logout or shutdown.
- Found on the way, not changed here: a game server started by the app inherits some of
  Chromium's open files (seen in WSL: the dev debug port's listening socket, a
  `/dev/shm/.org.chromium.*` file), with or without scopes, because Electron's main process
  leaves them open across exec. The packaged app has no debug port; the rest is harmless but
  could be closed.
- View-only role end to end (Windows, `npx electron . --headless` with a test data folder,
  headless Chrome over CDP, one full and one view-only browser, 22 checks): the badge, greyed-out
  buttons with the tip (and nothing greyed for the full browser), tabs still usable, a greyed
  button shows the toast and asks the host nothing, the host refuses an act in plain words with
  the toast, reads work, no password in a viewer's answers or page, the viewer can't make codes
  or change roles, no act call refused that nobody pressed, a role change reloads the viewer's
  page, no renderer errors.
- End to end (headless Chrome over CDP, from Windows): pairing page, pairing, the app renders
  with "Remote: ...", cookie flags, `document.cookie` empty, games listed, Valheim page and
  Server tab open, denied channels refused, unknown channel 403, foreign Origin 403, missing
  Origin 403, foreign Host 421, a cross-site page blocked, wrong codes then 429, no renderer
  errors. On Windows (127.0.0.1, HTTP) and against WSL Ubuntu with no display (LAN address,
  HTTPS, fingerprint checked). A real Valheim server in WSL was installed (SteamCMD, 67 s of
  progress lines streamed to the browser), started, kept across a headless restart and adopted,
  and stopped, all from the browser.
