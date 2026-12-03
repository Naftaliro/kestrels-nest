# Architecture (draft v0, the core agent owns this file and may refine it)

Stack: same as Knox and WorldBox Studio. Electron 44, React 18, TypeScript, Vite 8, Tailwind 3 (Catppuccin Mocha tokens), Zustand, Vitest, electron-builder. Cross-platform via Knox's platform layer (`linux-support` branch).

## Layout
```
shared/            pure TS used by main + renderer (no Electron, no DOM)
  brand.ts         product name, appId, data folder, protocol: the ONLY place the name lives
  games/types.ts   the GameModule contract below
core/main/         Electron-main services shared by every game
  steam/           Steam library + appmanifest detection, SteamCMD install/update/progress, Workshop downloads
  process/         server process supervisor (start/stop/restart, log tail, readiness regex, crash detect)
  backups/         snapshot store (zip/dir), retention, restore, undo (from Knox backupStore)
  net/             https-only fetch with size limits + sha256 checks, playit.gg, UPnP, firewall rules, port checks
  updater/         app self-update (from Knox), signed-build rules
  platform/        Windows / Linux / macOS differences (from Knox linux-support)
  share/           share codes: "join my exact setup" bundles (generalized Knox server packs)
core/ui/           shell: title bar, game library sidebar, game page with capability tabs, settings, update banner
games/<id>/
  shared/          pure logic for this game (arg builders, config schemas, file formats); unit tested
  main/            Electron-main side: implements the providers below, registers IPC under `game:<id>:*`
  ui/              React pages/panels for capabilities that need custom UI
  module.ts        exports the GameModule
```
Games never import from other games. Core never imports from games except through the registry (`games/index.ts`).

## GameModule contract (draft)
```ts
export type Capability = 'launch' | 'server' | 'mods' | 'configs' | 'saves' | 'share';

export interface GameModule {
  id: string;                 // 'pz' | 'worldbox' | 'valheim' ...
  name: string;
  steamAppId?: number;        // client app id, used for detection + Steam launch
  serverSteamAppId?: number;  // SteamCMD dedicated server app id
  serverAnonymous?: boolean;  // SteamCMD anonymous login works
  platforms: Array<'win32' | 'linux' | 'darwin'>;
  capabilities: Capability[];
  detect(ctx: CoreContext): Promise<GameInstall | null>;
  server?: ServerProvider;
  mods?: ModProvider;
  configs?: ConfigProvider;
  saves?: SaveProvider;
}

export interface ServerProvider {
  defaultPorts: Array<{ port: number; protocol: 'udp' | 'tcp'; purpose: string }>;
  buildLaunch(profile: ServerProfile, ctx): { exe: string; args: string[]; cwd: string; env?: Record<string, string> };
  readyPattern: RegExp;            // log line that means "joinable"
  logFiles?(profile): string[];
  stop(handle, ctx): Promise<void>; // graceful (rcon / stdin "save then quit") with timeout, then kill
  dataPaths(profile): string[];     // what a backup must include (worlds, configs, admin lists)
  players?(handle): Promise<PlayerInfo[]>;
}

export interface ModProvider {
  sources: Array<'workshop' | 'thunderstore' | 'nexus' | 'modio' | 'curseforge' | 'local' | 'custom'>;
  loader?: { id: string; name: string; install(ctx): Promise<void>; isInstalled(ctx): Promise<boolean> }; // BepInEx, NML, tModLoader...
  search?(query, page): Promise<ModListing[]>;
  list(target: 'client' | 'server', ctx): Promise<InstalledMod[]>;
  install(ref: ModRef, target, ctx): Promise<void>;       // resolves dependencies
  uninstall(id, target, ctx): Promise<void>;
  setEnabled(id, enabled, target, ctx): Promise<void>;
  order?: { get(ctx): Promise<string[]>; set(ids: string[], ctx): Promise<void> };
  side(mod): 'client' | 'server' | 'both' | 'unknown';   // which side needs it
}

export interface ConfigProvider {
  files(ctx): ConfigFileDescriptor[]; // path, format: 'ini'|'json'|'xml'|'lua'|'kv'|'args'|'yaml'
  schema: ConfigSchema;               // fields: key, label, help, type, range/options, default, side, category
  // one shared, schema-driven editor in core renders this; raw-file editor as escape hatch
}

export interface SaveProvider {
  list(ctx): Promise<SaveInfo[]>;
  snapshot(id, ctx): Promise<void>;
  restore(snapshotId, ctx): Promise<void>; // always makes an undo snapshot first
}
```
Share code bundle (core/share): `{ game, gameVersion?, mods: [{source, id, version, side}], configs: {clientSafe subset}, server?: {address, password?} }`, signed with a checksum, never containing secrets the host did not choose to share.

## Rules
- All network: https only, size limits, sha256 where a hash exists. All paths written by the app go through an allowed-paths check (from Knox).
- Every destructive action (restore, uninstall, world delete) makes an undo snapshot first.
- Every game's pure logic has unit tests; real-game checks happen in disposable test folders (`C:\GHTest\...`), never in the user's real saves.
