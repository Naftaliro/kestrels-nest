# Vision (working codename: gamehub)

One desktop app for every game you play with friends: **servers, mods and configs**, in the spirit of Wand (formerly WeMod) but with no cheats.

- Pick a game from the library. The app finds your install and shows what it can do for that game:
  **Play** (launch with a mod profile), **Server** (host a dedicated server), **Mods** (install, enable, order, update), **Configs** (friendly editors instead of ini files), **Saves/Worlds** (snapshots, rollback).
- **Join my exact setup:** one share code gives a friend the same mods, versions, client configs and server address, for any supported game. This generalizes Knox's server packs and is the main hook.
- Our own mods for supported games come later, installed and configured through the app.

## Ground rules
- No cheats or trainers, and no games with kernel or online anti-cheat (no CS2 VAC-protected matchmaking mods, BO6, THE FINALS, Arena Breakout, AION 2, Valorant). Hosting a community server is fine where the game allows it.
- Mods come from their official sources (Steam Workshop, Thunderstore, Nexus API, mod.io, CurseForge, the author's releases). We never rehost other people's mods.
- Windows and Linux are both first-class (the user runs it on Windows and on CachyOS). Builds: Windows installer, Linux AppImage + .deb (+ pacman if clean). macOS skipped for now. When a game or feature doesn't work on your OS, show a friendly, slightly funny "not supported on your OS" screen that says what's missing and any workaround. Catppuccin Mocha, dark only.
- No AI attribution anywhere (commits, docs, site, releases).
- Name is undecided: everything brand-related goes through `shared/brand.ts` so the rename before shipping is a one-file change plus repo/appId. See NAMING.md.

## Sources
- Knox Launcher (Project Zomboid), `C:\Users\root\dev\pz-server-manager`, branch `linux-support` (has the platform layer). Frozen: Knox itself gets no updates unless something changes; the hub copies its code.
- WorldBox Studio, `C:\Users\root\dev\worldbox-suite\app`. Still under active development in another session; port it after the PZ module proves the module interface, then re-sync before shipping.
