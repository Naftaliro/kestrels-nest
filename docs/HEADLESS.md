# Headless server mode (branch `headless`, roadmap #8)

Run Kestrel's Nest on a box without a screen (a Linux server in the closet, a VM, a PC you
reach over SSH), keep the game servers running there, and manage it from a browser on another
computer with the same screens as the app.

```
kestrels-nest --headless            # serve the app on http://127.0.0.1:7979 (this computer only)
kestrels-nest --headless --lan      # https://<this box>:7979 for the local network
kestrels-nest --pair                # a pairing code for one more browser
kestrels-nest --list-devices        # who is paired, last seen when and from where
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
| **A paired browser is compromised** | It can do what a person at the app can do, *minus* the host-only actions in section 4: no file pickers, no opening folders or programs on the host, no secrets onto the host's clipboard, no installs/updates of the app, no firewall changes. Paths it sends are only accepted inside folders the app already knows. |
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
| Channel | Remote | Why |
|---|---|---|
| `app:startupProblem` | allow | reads app or game state, no side effects outside the app |
| `app:startWithWindows` | deny | changes how the host's desktop starts the app; headless runs from systemd (docs/HEADLESS.md) |
| `diagnostics:copy` | allow | the scrubbed diagnostics report comes back as text (a copy also lands on the host's clipboard) |
| `diagnostics:reportError` | allow | the window's own errors, for the diagnostics report (length-limited) |
| `dialog:openFile` | deny | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `dialog:openFolder` | deny | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `dialog:saveFile` | deny | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `discord:test` | allow | posts a test message to a Discord webhook link (strict Discord URL parser) |
| `fs:readFile` | allow | only config files inside the games' config folders (allowedFile); files picked in a dialog never exist remotely |
| `fs:writeFile` | allow | only config files inside the games' config folders (allowedFile); files picked in a dialog never exist remotely |
| `game:dst:mods:add` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:dst:mods:download` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:dst:mods:options` | allow | a mod's options, checked against the choices its modinfo.lua offers |
| `game:dst:mods:remove` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:dst:mods:state` | allow | reads app or game state, no side effects outside the app |
| `game:dst:mods:toggle` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:dst:play:copyFriendPassword` | allow | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:dst:play:info` | allow | reads app or game state, no side effects outside the app |
| `game:dst:play:openWorkshop` | deny | opens a program or web page on the host's screen: desktop only |
| `game:dst:saves:delete` | allow | snapshots inside the app's own folders, named by id |
| `game:dst:saves:list` | allow | reads app or game state, no side effects outside the app |
| `game:dst:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:dst:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:dst:saves:snapshotSettings` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:dst:servers:checks` | allow | reads app or game state, no side effects outside the app |
| `game:dst:servers:commandLine` | allow | the start command (the token is never on it) |
| `game:dst:servers:console` | allow | save, an announcement or a rollback (1-10 saves) typed into a running server's console; no free-form commands |
| `game:dst:servers:create` | allow | name, who can join, caves, world style and players only; every folder comes from the app |
| `game:dst:servers:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:dst:servers:install` | allow | SteamCMD into the app's one DST server folder next to SteamCMD |
| `game:dst:servers:list` | allow | reads app or game state, no side effects outside the app |
| `game:dst:servers:live` | allow | reads app or game state, no side effects outside the app |
| `game:dst:servers:log` | allow | reads app or game state, no side effects outside the app |
| `game:dst:servers:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:dst:servers:openTokenPage` | deny | opens a program or web page on the host's screen: desktop only |
| `game:dst:servers:restart` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:dst:servers:start` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:dst:servers:stop` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:dst:servers:update` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:dst:token:remove` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:dst:token:set` | allow | stores a server's Klei token in the host's secrets (never sent back) |
| `game:dst:world:new` | allow | a new world for a stopped server named by id, after a snapshot of the old one |
| `game:lethalcompany:mods:createProfile` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:lethalcompany:mods:deleteProfile` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:lethalcompany:mods:indexStatus` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:install` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:loader` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:loadIndex` | allow | downloads the Thunderstore package list |
| `game:lethalcompany:mods:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:lethalcompany:mods:package` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:r2Export` | allow | uploads the profile's mod list to Thunderstore, only with confirmUpload |
| `game:lethalcompany:mods:r2Import` | allow | downloads an r2modman profile code's mods from Thunderstore |
| `game:lethalcompany:mods:remove` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:search` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:set` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:setActive` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:lethalcompany:mods:sets` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:toggle` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:undo` | allow | undoes the newest mod change only, under the mod lock |
| `game:lethalcompany:mods:undoList` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:mods:update` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:lethalcompany:mods:updates` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:play:info` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:play:launch` | deny | starts the game client on the host: desktop only |
| `game:lethalcompany:play:setClientDir` | deny | sets a game client folder from a path the browser typed |
| `game:lethalcompany:saves:delete` | allow | snapshots inside the app's own folders, named by id |
| `game:lethalcompany:saves:list` | allow | reads app or game state, no side effects outside the app |
| `game:lethalcompany:saves:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:lethalcompany:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:lethalcompany:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:palworld:admin:announce` | allow | a message to the players through the server's admin API |
| `game:palworld:admin:ban` | allow | bans a player through the server's admin API |
| `game:palworld:admin:bans` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:admin:kick` | allow | kicks a player through the server's admin API |
| `game:palworld:admin:unban` | allow | unbans a player |
| `game:palworld:coop:import` | deny | takes a co-op world folder from the browser; bring co-op worlds over in the app on the host |
| `game:palworld:coop:list` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:coop:plan` | deny | takes a co-op world folder from the browser; bring co-op worlds over in the app on the host |
| `game:palworld:mods:add` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:palworld:mods:all` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:palworld:mods:remove` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:palworld:mods:startWithout` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:palworld:mods:state` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:mods:toggle` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:palworld:mods:workshop` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:play:copyFriendPassword` | allow | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:palworld:play:info` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:saves:delete` | allow | snapshots inside the app's own folders, named by id |
| `game:palworld:saves:list` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:palworld:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:palworld:servers:checks` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:servers:commandLine` | allow | the start command with passwords redacted |
| `game:palworld:servers:create` | allow | installDir is only the default, an existing server's, inside the servers folder or a picked folder (checkedInstallDir) |
| `game:palworld:servers:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:palworld:servers:fixAdminPassword` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:palworld:servers:install` | allow | SteamCMD into the server's own folder |
| `game:palworld:servers:list` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:servers:live` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:servers:log` | allow | reads app or game state, no side effects outside the app |
| `game:palworld:servers:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:palworld:servers:restart` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:palworld:servers:start` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:palworld:servers:stop` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:palworld:servers:update` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:backups:check` | allow | reads app or game state, no side effects outside the app |
| `game:pz:backups:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:backups:rollback` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:backups:summary` | allow | reads app or game state, no side effects outside the app |
| `game:pz:backups:undoRollback` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:backups:updateGame` | guard | updates a server install the app knows (SteamCMD, with backups first) |
| `game:pz:busy:dismiss` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:busy:list` | allow | reads app or game state, no side effects outside the app |
| `game:pz:client:exportPack` | allow | makes a server pack code from a server profile (no secrets unless asked) |
| `game:pz:client:installFixes` | deny | writes into the game client on the host: desktop only |
| `game:pz:client:installPackFixes` | deny | takes a file path from the browser |
| `game:pz:client:launch` | deny | starts the game client on the host: desktop only |
| `game:pz:client:listServers` | allow | reads app or game state, no side effects outside the app |
| `game:pz:client:openPack` | deny | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `game:pz:client:openPackForHost` | deny | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `game:pz:client:removeServer` | deny | the game client's server list on the host: desktop only |
| `game:pz:client:searchDrives` | deny | searches the host's drives for the game client: desktop only |
| `game:pz:client:setAccount` | deny | the game client's saved account on the host: desktop only |
| `game:pz:client:state` | allow | reads app or game state, no side effects outside the app |
| `game:pz:client:useGameDir` | deny | sets a game client folder from a path the browser typed |
| `game:pz:clientMods:installed` | allow | reads app or game state, no side effects outside the app |
| `game:pz:clientMods:profile` | allow | reads app or game state, no side effects outside the app |
| `game:pz:clientMods:setList` | deny | changes the game client's mod list on the host: desktop only |
| `game:pz:config:presets` | guard | reads the game's presets from a server install the app knows |
| `game:pz:config:sources` | allow | reads app or game state, no side effects outside the app |
| `game:pz:config:writeIni` | guard | writes the server's .ini into one of its known data folders |
| `game:pz:config:writeSandbox` | guard | writes the server's sandbox settings into one of its known data folders |
| `game:pz:fs:findServerBat` | deny | probes a folder the browser typed |
| `game:pz:knox:dismiss` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:knox:import` | allow | imports the host's own Knox Launcher setup (no paths from the browser) |
| `game:pz:knox:scan` | allow | reads app or game state, no side effects outside the app |
| `game:pz:knox:undo` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:localMods:install` | guard | copies the app's bundled mods into a known data folder |
| `game:pz:modBackups:backupNow` | guard | backs up Workshop mods from known server installs |
| `game:pz:modBackups:configure` | guard | turns mod backups on or off, but not where they go |
| `game:pz:modBackups:status` | allow | reads app or game state, no side effects outside the app |
| `game:pz:modBackups:use` | guard | puts a backed-up mod into a known data folder |
| `game:pz:mods:getCollection` | allow | reads app or game state, no side effects outside the app |
| `game:pz:mods:getDetails` | allow | reads app or game state, no side effects outside the app |
| `game:pz:mods:resolvePack` | allow | reads app or game state, no side effects outside the app |
| `game:pz:mods:scanInstalled` | guard | reads which mods a known server install has |
| `game:pz:network:addFirewallRule` | deny | needs an admin prompt (UAC) on the host's screen |
| `game:pz:network:checkUpnp` | allow | asks the host's router about one port number |
| `game:pz:network:firewallStatus` | allow | reads app or game state, no side effects outside the app |
| `game:pz:network:removeFirewallRule` | deny | needs an admin prompt (UAC) on the host's screen |
| `game:pz:presets:serverBuild` | guard | reads which build a known server install is |
| `game:pz:profiles:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:profiles:duplicate` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:profiles:get` | allow | reads app or game state, no side effects outside the app |
| `game:pz:profiles:list` | allow | reads app or game state, no side effects outside the app |
| `game:pz:profiles:save` | guard | a server profile, but its install and data folders must be ones the app knows (or empty: the defaults) |
| `game:pz:server:backupNow` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:server:dataFolder` | allow | reads app or game state, no side effects outside the app |
| `game:pz:server:getAllStatuses` | allow | reads app or game state, no side effects outside the app |
| `game:pz:server:getPlayers` | allow | reads app or game state, no side effects outside the app |
| `game:pz:server:getStatus` | allow | reads app or game state, no side effects outside the app |
| `game:pz:server:knownPlayers` | allow | reads app or game state, no side effects outside the app |
| `game:pz:server:listBackups` | allow | reads app or game state, no side effects outside the app |
| `game:pz:server:networkInfo` | allow | reads app or game state, no side effects outside the app |
| `game:pz:server:openBackups` | deny | opens a folder in the host's file manager: desktop only |
| `game:pz:server:playerAction` | allow | kick/ban/etc. of a player through the server console |
| `game:pz:server:preflight` | allow | reads app or game state, no side effects outside the app |
| `game:pz:server:restart` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:pz:server:restartWithWarning` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:pz:server:restoreBackup` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:server:sendCommand` | allow | a line for the PZ server's own admin console (RCON-style), not a shell |
| `game:pz:server:start` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:pz:server:stop` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:pz:server:useOwnDataFolder` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:settings:get` | allow | reads app or game state, no side effects outside the app |
| `game:pz:settings:set` | guard | PZ app settings, but not its folders |
| `game:pz:steamcmd:branches` | allow | reads app or game state, no side effects outside the app |
| `game:pz:steamcmd:checkInstalled` | guard | checks a known server install |
| `game:pz:steamcmd:checkUpdate` | guard | checks a known server install for updates |
| `game:pz:steamcmd:chooseBranch` | allow | picks a Steam branch for a known install (knownInstall) |
| `game:pz:steamcmd:download` | deny | downloads SteamCMD into a folder the browser names |
| `game:pz:steamcmd:downloadMods` | allow | Workshop ids (digits only) into a known install (knownInstall) |
| `game:pz:steamcmd:findSteamInstall` | allow | reads app or game state, no side effects outside the app |
| `game:pz:steamcmd:installServer` | guard | SteamCMD from the app's own folder into a known server install |
| `game:pz:steamcmd:updateServer` | guard | SteamCMD from the app's own folder into a known server install |
| `game:pz:workshop:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:pz:workshop:prepare` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:workshop:status` | allow | reads app or game state, no side effects outside the app |
| `game:pz:workshop:useWorkshopCopy` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:pz:world:getSize` | guard | size of a known data folder's world |
| `game:pz:world:wipe` | guard | wipes a world in one of the servers' known data folders |
| `game:repo:mods:createProfile` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:repo:mods:deleteProfile` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:repo:mods:indexStatus` | allow | reads app or game state, no side effects outside the app |
| `game:repo:mods:install` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:loader` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:loadIndex` | allow | downloads the Thunderstore package list |
| `game:repo:mods:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:repo:mods:package` | allow | reads app or game state, no side effects outside the app |
| `game:repo:mods:r2Export` | allow | uploads the profile's mod list to Thunderstore, only with confirmUpload |
| `game:repo:mods:r2Import` | allow | downloads an r2modman profile code's mods from Thunderstore |
| `game:repo:mods:remove` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:search` | allow | reads app or game state, no side effects outside the app |
| `game:repo:mods:set` | allow | reads app or game state, no side effects outside the app |
| `game:repo:mods:setActive` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:repo:mods:sets` | allow | reads app or game state, no side effects outside the app |
| `game:repo:mods:toggle` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:undo` | allow | undoes the newest mod change only, under the mod lock |
| `game:repo:mods:undoList` | allow | reads app or game state, no side effects outside the app |
| `game:repo:mods:update` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:repo:mods:updates` | allow | reads app or game state, no side effects outside the app |
| `game:repo:play:info` | allow | reads app or game state, no side effects outside the app |
| `game:repo:play:launch` | deny | starts the game client on the host: desktop only |
| `game:repo:play:setClientDir` | deny | sets a game client folder from a path the browser typed |
| `game:repo:saves:delete` | allow | snapshots inside the app's own folders, named by id |
| `game:repo:saves:list` | allow | reads app or game state, no side effects outside the app |
| `game:repo:saves:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:repo:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:repo:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:satisfactory:mods:add` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:satisfactory:mods:info` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:mods:remove` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:satisfactory:mods:search` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:mods:state` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:mods:undo` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:satisfactory:mods:update` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:satisfactory:play:copyFriendPassword` | allow | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:satisfactory:play:info` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:saves:delete` | allow | snapshots inside the app's own folders, named by id |
| `game:satisfactory:saves:download` | deny | asks where to save the file with the host's file picker: desktop only |
| `game:satisfactory:saves:list` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:satisfactory:saves:saveNow` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:satisfactory:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:satisfactory:saves:upload` | deny | takes a save file from the host's file picker: desktop only |
| `game:satisfactory:servers:checks` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:servers:commandLine` | allow | the start command with passwords redacted |
| `game:satisfactory:servers:create` | allow | installDir is only the default, an existing server's, inside the servers folder or a picked folder (checkedInstallDir); a browser can't pick |
| `game:satisfactory:servers:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:satisfactory:servers:install` | allow | SteamCMD into the server's own folder |
| `game:satisfactory:servers:list` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:servers:live` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:servers:log` | allow | reads app or game state, no side effects outside the app |
| `game:satisfactory:servers:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:satisfactory:servers:restart` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:satisfactory:servers:retrySignIn` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:satisfactory:servers:setAdminPassword` | allow | sets a server's admin password (kept in the host's secrets, never sent back) |
| `game:satisfactory:servers:setJoinPassword` | allow | sets a server's join password (kept in the host's secrets, never sent back) |
| `game:satisfactory:servers:start` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:satisfactory:servers:stop` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:satisfactory:servers:trustCertificate` | allow | trusts the new certificate of a running server the app set up, named by id |
| `game:satisfactory:servers:update` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:satisfactory:settings:apply` | allow | config files the game declares, named by id; secrets stay masked |
| `game:satisfactory:settings:get` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:admin:ban` | allow | bans a player through the server's admin console |
| `game:sevendays:admin:kick` | allow | kicks a player through the server's admin console |
| `game:sevendays:admin:save` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:sevendays:admin:say` | allow | a message to the players through the server's admin console |
| `game:sevendays:mods:install` | deny | installs a mod picked with the host's file picker (mods:pick, desktop only) |
| `game:sevendays:mods:list` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:mods:openClientFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:sevendays:mods:pick` | deny | file picker on the host's screen: desktop only, and a browser must never name its own paths |
| `game:sevendays:mods:remove` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:sevendays:mods:setEac` | allow | turns the server's anti-cheat setting on or off, named by id |
| `game:sevendays:mods:toggle` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:sevendays:mods:undo` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:sevendays:play:copyFriendPassword` | allow | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:sevendays:play:info` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:sandbox:read` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:saves:delete` | allow | snapshots inside the app's own folders, named by id |
| `game:sevendays:saves:list` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:sevendays:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:sevendays:servers:checks` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:servers:commandLine` | allow | the start command with passwords redacted |
| `game:sevendays:servers:create` | allow | installDir and dataDir are only the defaults, an existing server's, inside the servers folder or a picked folder (checkedDir); a browser can't pick |
| `game:sevendays:servers:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:sevendays:servers:install` | allow | SteamCMD into the server's own folder |
| `game:sevendays:servers:list` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:servers:live` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:servers:log` | allow | reads app or game state, no side effects outside the app |
| `game:sevendays:servers:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:sevendays:servers:restart` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:sevendays:servers:setGame` | allow | game settings (world, difficulty, name) for a server named by id, checked like the form |
| `game:sevendays:servers:start` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:sevendays:servers:stop` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:sevendays:servers:update` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:terraria:mods:add` | allow | Workshop ids (digits only) downloaded with SteamCMD |
| `game:terraria:mods:client` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:mods:clientRestore` | allow | puts the host's tModLoader client mods back from the app's backup |
| `game:terraria:mods:matchClient` | allow | matches the host's own tModLoader client to a server, with a backup |
| `game:terraria:mods:remove` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:terraria:mods:state` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:mods:toggle` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:terraria:mods:update` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:terraria:play:copyFriendPassword` | allow | only says which stored key holds a friend's password (copying it is hub:secrets:copy, denied) |
| `game:terraria:play:info` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:play:launch` | deny | starts the game client on the host: desktop only |
| `game:terraria:saves:delete` | allow | snapshots inside the app's own folders, named by id |
| `game:terraria:saves:list` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:terraria:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:terraria:servers:checks` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:servers:command` | allow | one of the console commands the app knows (SAFE_COMMANDS), never a raw line |
| `game:terraria:servers:commandLine` | allow | the start command with passwords redacted |
| `game:terraria:servers:create` | allow | installDir is only the default, an existing server's, inside the servers folder or a picked folder (checkedInstallDir) |
| `game:terraria:servers:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:terraria:servers:install` | allow | downloads the official server into the server's own folder |
| `game:terraria:servers:list` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:servers:live` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:servers:log` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:servers:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:terraria:servers:restart` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:terraria:servers:start` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:terraria:servers:stop` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:terraria:servers:update` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:terraria:worlds:import` | allow | a world from one of the folders the app finds itself, by index |
| `game:terraria:worlds:new` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:terraria:worlds:sources` | allow | reads app or game state, no side effects outside the app |
| `game:terraria:worlds:use` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:lists:get` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:lists:set` | allow | admin/ban/allow lists of a server (id lists, checked) |
| `game:valheim:mods:compare` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:mods:createProfile` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:deleteProfile` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:indexStatus` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:mods:install` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:loader` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:loadIndex` | allow | downloads the Thunderstore package list |
| `game:valheim:mods:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:valheim:mods:package` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:mods:r2Export` | allow | uploads the set's mod list to Thunderstore, only with confirmUpload |
| `game:valheim:mods:r2Import` | allow | downloads an r2modman profile code's mods from Thunderstore |
| `game:valheim:mods:remove` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:renameProfile` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:search` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:mods:serverModded` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:set` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:mods:setActive` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:mods:sets` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:mods:toggle` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:undo` | allow | undoes the newest mod change only, under the mod lock |
| `game:valheim:mods:undoList` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:mods:update` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:valheim:mods:updates` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:play:info` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:play:launch` | deny | starts the game client on the host: desktop only |
| `game:valheim:play:setClientDir` | deny | sets a game client folder from a path the browser typed |
| `game:valheim:saves:clientWorlds` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:saves:delete` | allow | snapshots inside the app's own folders, named by id |
| `game:valheim:saves:list` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:valheim:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:valheim:saves:upload` | allow | copies a world from one of the folders the app finds itself (the source must be on its list) |
| `game:valheim:servers:commandLine` | allow | the start command with passwords redacted |
| `game:valheim:servers:create` | allow | installDir is only the default, an existing server's or a picked folder (checkedInstallDir); a browser can't pick |
| `game:valheim:servers:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:valheim:servers:get` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:servers:install` | allow | SteamCMD into the default or an existing server folder (checkedInstallDir) |
| `game:valheim:servers:list` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:servers:log` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:servers:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:valheim:servers:restart` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:valheim:servers:start` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:valheim:servers:state` | allow | reads app or game state, no side effects outside the app |
| `game:valheim:servers:stop` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `game:valheim:servers:update` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:coop:guest:act` | deny | plays in a friend's world from the desktop window's live map |
| `game:worldbox:coop:guest:chat` | deny | plays in a friend's world from the desktop window's live map |
| `game:worldbox:coop:guest:cursor` | deny | plays in a friend's world from the desktop window's live map |
| `game:worldbox:coop:guest:join` | deny | connects the host PC to the addresses in a code: desktop only |
| `game:worldbox:coop:guest:leave` | allow | leaves a friend's world; only closes a connection |
| `game:worldbox:coop:guest:pause` | deny | plays in a friend's world from the desktop window's live map |
| `game:worldbox:coop:host:chat` | allow | a chat line to the guests, cleaned and cut to 300 characters |
| `game:worldbox:coop:host:kick` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:coop:host:newCode` | allow | makes a new invite secret so the old code stops working |
| `game:worldbox:coop:host:setDefaultLevel` | allow | what new guests may do: one of three fixed values |
| `game:worldbox:coop:host:setLevel` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:coop:host:start` | deny | opens a network listener on the host (and maybe a port on its router): only from the app on that PC |
| `game:worldbox:coop:host:stop` | allow | closes the co-op listener and the router port; only ever makes the host less reachable |
| `game:worldbox:coop:pending:clear` | allow | forgets an invite that came through the Join dialog; no arguments |
| `game:worldbox:coop:settings` | deny | co-op choices include where the listener listens (every network adapter) and asking the router: desktop only |
| `game:worldbox:coop:view` | allow | reads the co-op state (the invite code the host is already sharing, guests, choices); no side effects |
| `game:worldbox:coop:watch` | deny | streams the live world map into the desktop window and follows the game on that PC: desktop only |
| `game:worldbox:coop:world` | deny | the live world map for the desktop window (megabytes of pixels): desktop only |
| `game:worldbox:manager:set` | allow | picks who updates the suite mods: one of two fixed values |
| `game:worldbox:manager:view` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:mods:autoUpdate` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:worldbox:mods:getSuite` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:worldbox:mods:install` | allow | installs suite mods by folder name (checked against a strict pattern) from the suite pack |
| `game:worldbox:mods:nmlInstall` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:worldbox:mods:nmlUndo` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:mods:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:worldbox:mods:setEnabled` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:mods:uninstall` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:mods:update` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `game:worldbox:mods:view` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:overview` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:perf:get` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:play:launch` | deny | starts the game client on the host: desktop only |
| `game:worldbox:presets:apply` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:presets:list` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:presets:preview` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:presets:undo` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:saves:check` | allow | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:deleteSnapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:openFolder` | deny | opens a folder in the host's file manager: desktop only |
| `game:worldbox:saves:preview` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:saves:repair` | allow | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:restore` | allow | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:restoreAutosave` | allow | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:snapshot` | allow | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:verify` | allow | snapshots inside the app's own folders, named by id |
| `game:worldbox:saves:view` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:settings:get` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:settings:set` | allow | keeps snapshots to keep; paths can only be reset to the detected ones (null), never set |
| `game:worldbox:studio:dismiss` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `game:worldbox:studio:import` | allow | imports WorldBox Studio data from its own known folders on the host |
| `game:worldbox:studio:scan` | allow | reads app or game state, no side effects outside the app |
| `game:worldbox:studio:undo` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:configs:files` | allow | config files the game declares, named by id; secrets stay masked |
| `hub:configs:history` | allow | config files the game declares, named by id; secrets stay masked |
| `hub:configs:read` | allow | config files the game declares, named by id; secrets stay masked |
| `hub:configs:scopes` | allow | config files the game declares, named by id; secrets stay masked |
| `hub:configs:undo` | allow | config files the game declares, named by id; secrets stay masked |
| `hub:configs:writeRaw` | allow | config files the game declares, named by id; secrets stay masked |
| `hub:configs:writeValues` | allow | config files the game declares, named by id; secrets stay masked |
| `hub:diagnose:answer` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:diagnose:back` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:diagnose:launch` | deny | starts the game client on the host: desktop only |
| `hub:diagnose:restore` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:diagnose:start` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:diagnose:suspects` | allow | reads app or game state, no side effects outside the app |
| `hub:diagnose:view` | allow | reads app or game state, no side effects outside the app |
| `hub:firewall:allow` | deny | needs an admin prompt (UAC) on the host's screen |
| `hub:firewall:remove` | deny | needs an admin prompt (UAC) on the host's screen |
| `hub:firewall:status` | allow | reads app or game state, no side effects outside the app |
| `hub:fixes:set` | allow | turns one of our registry fixes on or off, by id |
| `hub:fixes:state` | allow | reads app or game state, no side effects outside the app |
| `hub:games:art` | allow | Steam's pictures of a registry game, as data: URLs |
| `hub:games:cached` | allow | reads app or game state, no side effects outside the app |
| `hub:games:detect` | allow | reads app or game state, no side effects outside the app |
| `hub:link:take` | allow | a join link that reached the host (none in headless mode) |
| `hub:notify:clear` | allow | clears the bell's history |
| `hub:notify:example` | allow | shows an example alert |
| `hub:notify:get` | allow | reads app or game state, no side effects outside the app |
| `hub:notify:history` | allow | reads app or game state, no side effects outside the app |
| `hub:notify:read` | allow | reads app or game state, no side effects outside the app |
| `hub:notify:set` | allow | alert settings (checked patch) |
| `hub:notify:webhook:add` | allow | stores a Discord webhook (strict parser, encrypted at rest, only masked links come back) |
| `hub:notify:webhook:remove` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:notify:webhook:replace` | allow | replaces a stored Discord webhook link (strict parser) |
| `hub:notify:webhook:test` | allow | posts a test message to a stored or given Discord webhook (strict parser) |
| `hub:notify:webhook:update` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:create` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:delete` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:duplicate` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:export` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:games` | allow | reads app or game state, no side effects outside the app |
| `hub:profiles:import` | allow | mods from their official sources into the app's own mod sets (same checks as the desktop app) |
| `hub:profiles:list` | allow | reads app or game state, no side effects outside the app |
| `hub:profiles:preview` | allow | decodes a profile code and lists every mod in it |
| `hub:profiles:rename` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:switch` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:turnOff` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:profiles:turnOn` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:saves:list` | allow | reads app or game state, no side effects outside the app |
| `hub:saves:snapshots` | allow | reads app or game state, no side effects outside the app |
| `hub:secrets:copy` | deny | puts a password on the host's clipboard; the window never gets a secret |
| `hub:secrets:status` | allow | reads app or game state, no side effects outside the app |
| `hub:servers:checks` | allow | reads app or game state, no side effects outside the app |
| `hub:servers:fix` | allow | a pre-start check's own one-click fix, by id, with an undo point |
| `hub:servers:list` | allow | reads app or game state, no side effects outside the app |
| `hub:servers:start` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `hub:servers:stop` | allow | runs/stops servers the app set up (programs and folders come from the app, not the browser) |
| `hub:servers:undoFix` | allow | puts a pre-start fix back, by id |
| `hub:settings:get` | allow | reads app or game state, no side effects outside the app |
| `hub:settings:set` | guard | app settings, but not the SteamCMD folder (a folder on the host the app runs a program from) |
| `hub:share:export` | allow | makes a share code; secrets the app keeps are refused in it |
| `hub:share:import` | allow | same import as the desktop app: official mod sources only, after the preview |
| `hub:share:preview` | allow | decodes a share code and lists every mod and setting it would change |
| `hub:steam:open` | deny | opens a program or web page on the host's screen: desktop only |
| `hub:updates:ack` | guard | "play anyway" is fine; "and launch the game" would start the client on the host |
| `hub:updates:check` | allow | reads app or game state, no side effects outside the app |
| `hub:updates:rollback` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `hub:updates:status` | allow | reads app or game state, no side effects outside the app |
| `hub:updates:undoRollback` | allow | acts on things the app already has, named by id; the handler checks every argument |
| `network:checkUpnp` | allow | asks the host's router about one port number (checked) |
| `playit:install` | deny | runs an installer (winget) on the host with its own prompt |
| `playit:openDashboard` | deny | opens a program or web page on the host's screen: desktop only |
| `playit:setup` | deny | opens playit's interactive setup console on the host's screen |
| `playit:start` | allow | starts the playit agent the host already has (found by the app, not named by the browser) |
| `playit:state` | allow | reads app or game state, no side effects outside the app |
| `remote:hosts:check` | deny | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `remote:hosts:inspect` | deny | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `remote:hosts:list` | deny | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `remote:hosts:open` | deny | opens a paired host in a window on this PC's screen: desktop only |
| `remote:hosts:pair` | deny | pairs this PC with another host and keeps that host's key here: desktop only |
| `remote:hosts:remove` | deny | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `remote:hosts:rename` | deny | the desktop app's own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one |
| `shell:openAppData` | deny | opens a folder in the host's file manager: desktop only |
| `shell:openExternal` | deny | opens a program or web page on the host's screen: desktop only |
| `shell:openPath` | deny | opens a folder in the host's file manager: desktop only |
| `system:info` | allow | reads app or game state, no side effects outside the app |
| `updater:check` | allow | reads app or game state, no side effects outside the app |
| `updater:getVersion` | allow | reads app or game state, no side effects outside the app |
| `updater:install` | deny | downloads and runs an installer from a URL the window sends |
| `updater:openReleasePage` | deny | opens a program or web page on the host's screen: desktop only |
| `window:close` | deny | controls the desktop window, which a headless host doesn't have |
| `window:maximize` | deny | controls the desktop window, which a headless host doesn't have |
| `window:minimize` | deny | controls the desktop window, which a headless host doesn't have |
<!-- channel-table:end -->

## 5. Running it

### Command line

```
kestrels-nest --headless [--port 7979] [--lan | --bind <address>] [--allow-host <name>]... [--keep-servers-on-exit]
kestrels-nest --pair | --list-devices | --revoke <id|name|all>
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
| O1 | **Paired = trusted.** A paired browser can start/stop servers, install mods, edit configs and run console commands on game servers. There are no roles. | accepted | That is the feature. Pair only your own devices; revoke lost ones. Roles ("viewer") would be a follow-up. |
| O2 | **Self-signed certificate.** The first visit shows a warning; a user who clicks through without comparing the fingerprint can be MITM'd on that first visit. | accepted | Printed fingerprint on every start and in `--pair`. Behind Tailscale, `--bind` to the Tailscale address (WireGuard already encrypts). |
| O3 | **Chromium's systemd scope.** Under a systemd *user* manager Chromium sometimes moves itself into an `app-kestrels-nest-<pid>.scope` (2 of 4 starts in WSL); game servers started then are in that scope too. `systemctl --user stop/restart` is unaffected (only the app is signalled, servers saved: tested). But when the whole user manager goes down (shutdown, logout without linger), systemd also sends SIGTERM straight to everything in the scope, game servers included, next to the app's own graceful stop. Valheim still saved; a game whose server doesn't save on SIGTERM could lose the last minutes. | watch | Use linger (the docs say so) and stop the service before shutting the box down. A fix would start servers in a scope of their own (`systemd-run --user --scope`) or move the app back into the service's cgroup. The system unit has no user bus, so no scope. |
| O4 | **Secrets without a keyring.** On a headless Linux box `safeStorage` has no keyring, so secrets are in a 0600 file. | accepted | The same fallback as the desktop app without a keyring; the box's disk encryption covers it. |

## 8. Tests and checks

- Unit: wire format, rate limiter, Host/Origin guards, device store (codes, burning, expiry,
  hashing, revoke, idle expiry, file modes, lock), certificate (parses, SANs, fingerprint,
  reuse and renewal), option parsing, stop signals (`units.test.ts`).
- Server: pairing, cookie flags, 401/403/415/421/429 paths, traversal, revoke closing streams,
  targeted replies, body limits (`server.test.ts`); the IPC tap and dispatcher
  (`bridge.test.ts`); every channel classified (`channels.test.ts`); the browser transport and
  hub shape (`core/ui/remote/install.test.ts`).
- End to end (headless Chrome over CDP, from Windows): pairing page, pairing, the app renders
  with "Remote: ...", cookie flags, `document.cookie` empty, games listed, Valheim page and
  Server tab open, denied channels refused, unknown channel 403, foreign Origin 403, missing
  Origin 403, foreign Host 421, a cross-site page blocked, wrong codes then 429, no renderer
  errors. On Windows (127.0.0.1, HTTP) and against WSL Ubuntu with no display (LAN address,
  HTTPS, fingerprint checked). A real Valheim server in WSL was installed (SteamCMD, 67 s of
  progress lines streamed to the browser), started, kept across a headless restart and adopted,
  and stopped, all from the browser.
