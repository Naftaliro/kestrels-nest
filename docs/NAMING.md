# Naming

The product is **Kestrel's Nest** (picked 2026-12-04). Kestrels don't build nests of their own:
they move into ones other birds built and make them home. That's this app with other people's
games. Tagline idea: "There's no place like 127.0.0.1."

Other ideas that were on the table: Nest / The Nest (taken in search by Google Nest, an iOS
launcher called "Nest: App Launcher", and Pterodactyl's "nests"), Eyrie, Roost, Localhost
Lodge, Hostel, 3hz Refresh, Kestrel Kombine.

## Names in use
| Where | Value |
|---|---|
| What people see | Kestrel's Nest (`BRAND.name`, `BRAND.shortName`) |
| appId / Windows AppUserModelID | `dev.3hz.kestrelsnest` |
| Program file | `kestrels-nest.exe`, `/usr/bin/kestrels-nest` |
| Settings folder | `%APPDATA%\kestrels-nest`, `~/.config/kestrels-nest` |
| Join links | `kestrelsnest://join/<code>` |
| Share codes | `KN1.<data>.<check>` |
| Files left next to a game's own | `*.kestrels-nest-backup`, `kestrels-nest-mods.json`, `*.disabled-by-kestrels-nest-*`, `kestrels-nest-install.json` |
| Tools folder on Windows | `C:\KestrelsNest` |
| User-Agent | `KestrelsNest/<version> (+<project url>)` |
| Linux package name | `kestrels-nest` (installs to `/opt/kestrels-nest`, see scripts/build.mjs) |

The code folder and repo are still called `gamehub` (the old codename); rename them when the
repo goes on GitHub.

## Changing the name later
Everything lives in `shared/brand.ts`, plus `productName`, `appId`, `executableName`,
`desktopName`, `build.linux.desktop.entry.Name` and the artifact names in package.json, the
scheme in `build/installer.nsh`, and `LINUX_PRODUCT_NAME` in scripts/build.mjs.
`shared/brand.test.ts` and `shared/links.test.ts` fail if those drift apart.

- **The name people see** (`name`, `shortName`, `productName`, the desktop entry Name, the
  artifact names): change any time. Nothing breaks.
- **Identity values** (appId, data folder, protocol, program name, file tag, share-code
  prefix, tools folder): free to change until the first public release. After that, keep them
  even under a new display name (like Knox Launcher still living in `pz-server-manager`), or
  write a migration: otherwise people's settings stay in the old folder, old join links and
  share codes stop working, and Windows keeps the old Start-menu pin.

## Before the first public release
Search Steam, GitHub, the Microsoft Store, winget and trademarks for "Kestrel's Nest", and check
that the web address (3hz.dev/kestrels-nest or similar) is free.
