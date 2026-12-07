# Kestrel's Nest

One desktop app for the games you play with friends: **host the server, set up the mods, change
the settings, and share it all with one code.** Like a game launcher, but for servers, mods and
configs. No cheats, ever.

Windows and Linux. Free and open source.

![The library: every game, installed or not](docs/screenshots/library.png)

| Make a server | Mods and mod profiles |
|---|---|
| ![A new Valheim server: name, who can find it, world, password, crossplay](docs/screenshots/server.png) | ![WorldBox's Mods tab: mod profiles, NeoModLoader and the suite](docs/screenshots/mods.png) |

## What it does

- **Servers.** Make a dedicated server in a minute. The app downloads it (through Steam's own
  SteamCMD, or the game maker's download), starts and stops it, backs up the world, tells you
  when friends can join, and asks up front who should be able to find it.
- **Mods.** Search, install, update and turn mods on and off from where they're published
  (Steam Workshop, Thunderstore, ficsit.app and so on). Mod profiles, and "find the broken mod"
  when something stops working.
- **Configs.** Settings as plain forms instead of ini and xml files. Every edit is kept, so you
  can go back.
- **Saves.** Snapshots of your worlds, and a way back when something goes wrong.
- **Share.** One code or link gives a friend your exact setup: the same mods, versions,
  settings and the address to join.
- **Headless.** It can also run on a box without a screen and be managed from a browser or from
  the app on another computer ([docs/HEADLESS.md](docs/HEADLESS.md)).

## Games

| Game | Server | Mods from | Configs | Saves |
|---|---|---|---|---|
| Project Zomboid | yes | Steam Workshop | yes | yes |
| Valheim | yes | Thunderstore (BepInEx) | yes | yes |
| Palworld | yes | Steam Workshop (Windows server) | yes | yes |
| Lethal Company | hosted in the game | Thunderstore (BepInEx) | mod settings | yes |
| R.E.P.O. | hosted in the game | Thunderstore (BepInEx) | mod settings | yes |
| Terraria (and tModLoader) | yes | Steam Workshop (tModLoader) | yes | yes |
| WorldBox | co-op, no server | NeoModLoader and the WorldBox Suite mods | yes | yes |
| 7 Days to Die | yes | modlets you download (zip or folder) | yes | yes |
| Satisfactory | yes | ficsit.app | yes | yes |
| Don't Starve Together | yes | Steam Workshop | yes | yes |

You need your own copy of each game. The app finds games installed through Steam (normal,
Flatpak and Snap Steam on Linux, and Windows games run through Proton). Each game's page says
what works on your system and what doesn't yet.

## No cheats

Kestrel's Nest does not run trainers, cheats or anything that touches a game's anti-cheat, and it
doesn't support games with kernel or online anti-cheat. Mods come from where their authors
publish them; the app never rehosts other people's mods.

For playing on your own, a game's page links to its trainer on [Wand](https://www.wemod.com)
(Windows) where there is one. That's only a link: Wand is a separate app, and its own rules keep
it out of multiplayer.

## Install

Downloads are on the [Releases](../../releases) page.

**Windows 10 and 11:** download `KestrelsNest-Setup-<version>.exe` and run it. No admin rights
needed. It keeps itself up to date (it only installs updates signed by us). The
`-win.zip` is a portable copy.

**Linux (x64):**
- `KestrelsNest-<version>-x86_64.AppImage`: runs on most distros. Make it executable and start
  it. It can update itself.
- `kestrels-nest_<version>_amd64.deb`: Debian, Ubuntu, Mint, Pop!_OS.
  `sudo apt install ./kestrels-nest_<version>_amd64.deb`
- `kestrels-nest-<version>-x86_64.pacman`: Arch, CachyOS, SteamOS desktop mode.
  `sudo pacman -U kestrels-nest-<version>-x86_64.pacman`

The .deb and pacman packages don't update themselves: the app tells you when there's a new
version and opens the release page. `SHA256SUMS.txt` on each
release lists every file's checksum.

macOS is not supported.

## Build from source

You need Node.js 22 and git. On Linux, building the pacman package also needs `bsdtar`
(`libarchive-tools` on Debian and Ubuntu).

```
git clone <this repo>
cd kestrels-nest
npm ci
node node_modules/electron/install.js   # once: npm ci doesn't run install scripts (.npmrc)
npm run dev            # run it from source
npx tsc --noEmit       # typecheck
npx vitest run         # tests
npm run build:win      # Windows installer and zip, in release/
npm run build:linux    # AppImage, .deb and pacman, in release/
```

Builds you make yourself are unsigned. On Windows that means SmartScreen warns about them and
they can't update themselves; that's expected.

Start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the code is laid out, and
[CONTRIBUTING.md](CONTRIBUTING.md) before sending a change.

## Where your data lives

| What | Windows | Linux |
|---|---|---|
| Settings, servers, profiles, backups the app makes | `%APPDATA%\kestrels-nest` | `~/.config/kestrels-nest` |
| SteamCMD (downloaded on first use) | `C:\KestrelsNest\steamcmd` | `~/.local/share/kestrels-nest/steamcmd` |
| The program | `%LOCALAPPDATA%\Programs\kestrels-nest` | `/opt/kestrels-nest` (.deb, pacman) or wherever you keep the AppImage |

Your games' own saves and configs stay where each game keeps them. When the app changes one of
a game's files it keeps a copy first (named `*.kestrels-nest-backup`).

Passwords and tokens the app keeps (server passwords, admin passwords, Discord webhook links)
are encrypted with your system's protection (Windows: DPAPI; Linux: your keyring, like GNOME
Keyring or KWallet). On a Linux system with no keyring they're kept in a plain file, and the app
tells you so.

Uninstalling leaves your data folder alone. Delete it by hand if you want everything gone.

## Privacy: what the app talks to

No accounts, no ads, no analytics, no telemetry. The app only goes online to do what you asked,
and only to these places:

- **Steam** (steampowered.com, steamcommunity.com, Steam's download servers): SteamCMD and
  dedicated server downloads, Workshop mod details and pictures, the Workshop page in the mod
  browser.
- **Thunderstore** (thunderstore.io): the mod list, mod downloads and icons for Valheim, Lethal
  Company and R.E.P.O.
- **GitHub** (api.github.com, github.com): checking for and downloading app updates, and
  downloads published there (tModLoader, NeoModLoader, the WorldBox Suite mods).
- **Game-specific downloads**, only for the game you're using: ficsit.app (Satisfactory mods),
  terraria.org (the Terraria server), Microsoft's .NET download (tModLoader needs it).
- **api.ipify.org**: Project Zomboid's "invite friends" box asks it for your public address.
- **Things you set up yourself:** Discord (only the webhook links you add, for server alerts),
  playit.gg (only if you install their app), your router (UPnP port opening, only when you ask).

Game servers you host are reached by your friends directly, the same as if you'd started them
by hand. "Report a problem" never sends anything by itself (see below).

## Reporting a problem

In the app: **Settings > Help > Report a problem** (also on error screens). It builds a report
of what happened with your passwords, home folder, computer name, Steam names and addresses
taken out, and shows it to you first. You copy it, save it, or open a pre-filled GitHub issue
in your browser. Nothing is sent without you.

Or open an [issue](../../issues) directly. Say which game, Windows or Linux (and which distro),
and what you did.

Found a security problem? Please don't open a public issue: see [SECURITY.md](SECURITY.md).

## Not affiliated

Kestrel's Nest is a fan-made tool and isn't affiliated with or endorsed by any of the game
studios or services above. Game names are trademarks of their owners. Game art shown in the
library comes from your own Steam install, not from this app.

## License

MIT: see [LICENSE](LICENSE). Third-party software used by the app: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
