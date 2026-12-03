// The GameModule contract: what a game tells the app about itself, and what it implements so
// the core can drive it. docs/ARCHITECTURE.md explains the why; this file is the source of
// truth for the shapes.
//
// A game has three faces, because Electron runs code in three places:
//
//   GameDescriptor  (games/<id>/module.ts)    pure data, imported everywhere: the library,
//                                             the tabs, config schemas, ports, detection hints
//   GameMain        (games/<id>/main/index.ts) Electron main: detection, the providers,
//                                             the game's own IPC under game:<id>:*
//   GameUi          (games/<id>/ui/index.ts)   React: custom panels for capabilities that
//                                             need more than the core's generic ones
//
// Games never import from other games. Core imports games only through the registries in
// games/index.ts (descriptors), games/main.ts, games/ui.ts and games/preload.ts.
//
// No Node, Electron or DOM in this file.

import type { ConfigFormat, ConfigSchema, ConfigValues } from '../config/schema'
import type { ModSide, ModSource, ShareBundle } from '../share/shareCode'

export type { ModSide, ModSource } from '../share/shareCode'

// ── Descriptor ──────────────────────────────────────────────────────────────

export type Capability = 'launch' | 'server' | 'mods' | 'configs' | 'saves' | 'share'

export type HostPlatform = 'win32' | 'linux' | 'darwin'

// How well one part of a game works on one OS:
//   native       runs as it is (a Linux build, or Windows on Windows)
//   proton       the Windows build through Steam's Proton (the core finds its Wine prefix)
//   via-wine     a Windows-only program (most often a dedicated server) through Wine/Proton,
//                driven by the app. Not built yet for any game: treated like 'planned'
//   planned      not on this OS yet, but meant to be (the screen says so)
//   unsupported  won't work here
export type SupportLevel = 'native' | 'proton' | 'via-wine' | 'planned' | 'unsupported'

// The parts that can differ: playing (and the client's mods/configs) vs hosting
export type SupportArea = 'client' | 'server' | 'mods'

export interface OsSupport {
  client: SupportLevel
  server: SupportLevel
  // client mods (server mods go with 'server')
  mods: SupportLevel
  // shown on the "not on your OS" screen: a workaround, or what's planned
  note?: string
}

// 'ready': implemented. 'coming-soon': registered so it shows in the library, its tabs say
// what's coming (the Valheim stub while its logic is being written)
export type GameStatus = 'ready' | 'coming-soon'

export interface PortSpec {
  port: number
  protocol: 'udp' | 'tcp'
  purpose: string
  // only players connecting from outside need it (it's what the firewall and UPnP open)
  public?: boolean
}

// What the library shows before there's art for a game: a tile in one Catppuccin colour
// with initials. `accent` is a Catppuccin Mocha colour name
export interface GameArt {
  accent: 'mauve' | 'red' | 'peach' | 'yellow' | 'green' | 'teal' | 'blue' | 'pink' | 'lavender' | 'sky'
  initials: string
  tagline?: string
}

// How to find the game without running any of its code. The core's Steam scanner uses this
// for every game, so a game with only a descriptor is still detected
export interface DetectHints {
  // the folder under steamapps/common (Steam's appmanifest says it too; this is the fallback)
  steamFolder?: string
  // files that prove the install is the game, per OS. Any one of them is enough
  markers?: Partial<Record<HostPlatform, string[]>>
  // the same for the dedicated server's install
  serverMarkers?: Partial<Record<HostPlatform, string[]>>
}

// A config file the game has. The path is resolved by the main side (it depends on the
// install, the server profile, the OS); the window only knows the id
export interface ConfigFileDescriptor {
  id: string
  label: string
  format: ConfigFormat
  // client: the player's own settings; server: one per server profile
  scope: 'client' | 'server'
  // a schema means the core's form editor can show it; without one it opens in the raw editor
  schema?: ConfigSchema
  help?: string
}

// A workaround WE provide for something that normally doesn't work on an OS or setup (a
// Windows-only server through Wine/Proton on Linux, copying mods to a server that can't
// download them). Always labeled as our fix, always opt-in, honest about how tested it is,
// and undoable. The descriptor lists them (pure data, the screens show them); the game's
// main side applies and undoes them (GameMain.compatFixes).
export interface CompatFix {
  // [a-z0-9-], unique within the game
  id: string
  // the tab it makes work (or work better)
  capability: Capability
  // the OSes it's for
  platforms: HostPlatform[]
  title: string
  // plain words: what's normally broken and what the fix does about it
  explanation: string
  // 'experimental': we think it works; 'tested': checked on real setups
  status: 'experimental' | 'tested'
  // what it changes on the PC, one line each (shown before it's turned on)
  changes: string[]
  // how it's undone (the app does it, this says what that means)
  undo: string
  // the support level the capability has while the fix is on (default 'native')
  gives?: SupportLevel
}

export interface GameDescriptor {
  // [a-z0-9-], also the IPC namespace (game:<id>:*) and the data folder name
  id: string
  name: string
  shortName?: string
  status: GameStatus
  art: GameArt
  // client app id, used for detection + Steam launch
  steamAppId?: number
  // SteamCMD dedicated server app id
  serverSteamAppId?: number
  // SteamCMD anonymous login works for the server
  serverAnonymous?: boolean
  // per OS, what works. An OS that isn't listed: nothing does (the game page says so)
  platforms: Partial<Record<HostPlatform, OsSupport>>
  // which tabs the game page gets, in this order: launch=Play, server=Server, mods=Mods,
  // configs=Configs, saves=Saves. 'share' is the "Share my setup" button, not a tab
  capabilities: Capability[]
  detect?: DetectHints
  server?: { defaultPorts: PortSpec[] }
  mods?: { sources: ModSource[]; loader?: { id: string; name: string } }
  configs?: { files: ConfigFileDescriptor[] }
  // a line for each capability that isn't there yet ("coming soon" tabs say this)
  roadmap?: Partial<Record<Capability, string>>
  // workarounds we offer (see CompatFix)
  compatFixes?: CompatFix[]
}

// ── What the core hands a game (main side) ─────────────────────────────────

export interface CoreLog {
  info(msg: string): void
  warn(msg: string): void
  error(msg: string, err?: unknown): void
}

export interface CoreContext {
  os: HostPlatform
  // <userData>/games/<id>: the game's own settings and state
  dataDir: string
  // the app's settings that games read (SteamCMD folder, the Steam Web API key)
  steamcmdDir: string
  steamApiKey?: string
  log: CoreLog
}

export interface GameInstall {
  // the game's folder
  dir: string
  // the Steam library it's in, when it came from Steam
  library?: string
  // Steam's build id from the appmanifest, when known
  buildId?: string
  version?: string
  // the dedicated server's folder, when one was found
  serverDir?: string
  // Linux: the Windows build runs through Proton; the game's Windows home folder (users/steamuser) is in userDir
  proton?: { prefix: string; userDir: string }
}

// ── Providers (main side) ──────────────────────────────────────────────────

// A server profile as the core sees it. Games keep their own fields next to these
export interface ServerProfileBase {
  id: string
  name: string
  installDir: string
  ports?: PortSpec[]
}

export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'

export interface PlayerInfo {
  name: string
  id?: string
}

export interface LaunchSpec {
  exe: string
  args: string[]
  cwd: string
  env?: Record<string, string>
}

// A running server as the supervisor knows it
export interface ServerHandle {
  profileId: string
  pid: number
  // write a line to the server's stdin (console command); false when it has none
  write(line: string): boolean
}

// Two ways to run servers. Most games fit 'supervised': the game builds the command line,
// the core's process supervisor (core/main/process/supervisor.ts) starts it, tails its log,
// spots the ready line and crashes, and stops it gracefully then by force. Games whose
// server can't be a child of the app (Project Zomboid on Windows runs in its own console
// window so it survives the app closing; it's stopped over RCON) implement 'custom' and
// drive their own lifecycle behind the same controller interface.
export interface SupervisedServer<P extends ServerProfileBase = ServerProfileBase> {
  kind: 'supervised'
  // the game's server profiles (it stores them, the core runs them)
  profiles(ctx: CoreContext): Promise<P[]>
  buildLaunch(profile: P, ctx: CoreContext): LaunchSpec
  // the log line that means players can join
  readyPattern: RegExp
  // lines that mean it died even if the process lingers
  crashPatterns?: RegExp[]
  // files to tail besides stdout (games that log to a file)
  logFiles?(profile: P, ctx: CoreContext): string[]
  // graceful stop (save then quit). The supervisor kills the tree after stopTimeoutMs
  stop?(handle: ServerHandle, ctx: CoreContext): Promise<void>
  stopTimeoutMs?: number
  // what a backup of this server must include (worlds, configs, admin lists)
  dataPaths(profile: P, ctx: CoreContext): string[]
  players?(handle: ServerHandle, ctx: CoreContext): Promise<PlayerInfo[]>
}

export interface CustomServer {
  kind: 'custom'
  controller: ServerController
}

export type ServerProvider<P extends ServerProfileBase = ServerProfileBase> = SupervisedServer<P> | CustomServer

// What the window (and anything generic) drives a server through, whichever kind it is
export interface ServerController {
  profiles(): Promise<ServerProfileBase[]>
  state(profileId: string): Promise<ServerState>
  start(profileId: string): Promise<{ success: boolean; message?: string }>
  stop(profileId: string): Promise<{ success: boolean; message?: string }>
  players?(profileId: string): Promise<PlayerInfo[]>
}

// Where mods go. Mods are per server profile on the server side (PZ keeps a list per server)
// and per install on the client side
export type ModTarget = { side: 'client' } | { side: 'server'; profileId: string }

export interface ModRef {
  source: ModSource
  id: string
  version?: string
}

export interface ModListing extends ModRef {
  name: string
  summary?: string
  author?: string
  thumbnailUrl?: string
  downloads?: number
  updatedAt?: string
}

export interface InstalledMod extends ModRef {
  name: string
  enabled: boolean
  side: ModSide
  // ids of the mods it needs, same source
  requires?: string[]
}

export interface ModProvider {
  loader?: { install(ctx: CoreContext): Promise<void>; isInstalled(ctx: CoreContext): Promise<boolean> } // BepInEx, NML, tModLoader...
  search?(query: string, page: number, ctx: CoreContext): Promise<ModListing[]>
  list(target: ModTarget, ctx: CoreContext): Promise<InstalledMod[]>
  // resolves dependencies
  install(ref: ModRef, target: ModTarget, ctx: CoreContext): Promise<void>
  uninstall(id: string, target: ModTarget, ctx: CoreContext): Promise<void>
  setEnabled(id: string, enabled: boolean, target: ModTarget, ctx: CoreContext): Promise<void>
  order?: { get(target: ModTarget, ctx: CoreContext): Promise<string[]>; set(ids: string[], target: ModTarget, ctx: CoreContext): Promise<void> }
  side(mod: ModRef): ModSide
}

// The main side of configs: where each file is. The core reads, parses with the format's
// codec, renders the schema form, checks what was typed and writes only the changed keys
export interface ConfigProvider {
  // the file's full path for this scope (server: a profile id), null when there's none yet
  resolve(fileId: string, scopeId: string | null, ctx: CoreContext): Promise<string | null>
  // what a server scope can be (server profiles), for the Configs tab's picker
  scopes?(ctx: CoreContext): Promise<Array<{ id: string; label: string }>>
  // runs after a save (PZ: keeps the profile's copy of the settings in step)
  afterWrite?(fileId: string, scopeId: string | null, values: Record<string, string>, ctx: CoreContext): Promise<void>
}

export interface SaveInfo {
  id: string
  name: string
  // the server profile it belongs to, for games where worlds are per server
  profileId?: string
  sizeBytes?: number
  modifiedAt?: string
}

export interface SnapshotInfo {
  id: string
  saveId: string
  createdAt: string
  label?: string
  sizeBytes?: number
  // made automatically before a restore, so the restore can be undone
  undo?: boolean
}

export interface SaveProvider {
  list(ctx: CoreContext): Promise<SaveInfo[]>
  snapshots(saveId: string, ctx: CoreContext): Promise<SnapshotInfo[]>
  snapshot(saveId: string, ctx: CoreContext): Promise<{ success: boolean; message?: string }>
  // always makes an undo snapshot first
  restore(saveId: string, snapshotId: string, ctx: CoreContext): Promise<{ success: boolean; message?: string }>
}

export interface ShareProvider {
  // the host's setup as a bundle (configs already reduced to the client-safe subset)
  exportBundle(opts: { profileId?: string; address?: string; includePassword?: boolean }, ctx: CoreContext): Promise<ShareBundle>
  // what using a bundle would do, before doing it
  previewImport?(bundle: ShareBundle, ctx: CoreContext): Promise<string[]>
  importBundle(bundle: ShareBundle, ctx: CoreContext): Promise<{ success: boolean; message?: string }>
}

// The IPC a game registers: channel names are namespaced to game:<id>:<channel> by the core
export interface GameIpcMain {
  handle(channel: string, fn: (event: unknown, ...args: any[]) => unknown): void
  on(channel: string, fn: (event: unknown, ...args: any[]) => void): void
  // send an event to the app window
  send(channel: string, ...args: unknown[]): void
}

export interface GameMain {
  id: string
  detect(ctx: CoreContext): Promise<GameInstall | null>
  server?: ServerProvider
  mods?: ModProvider
  configs?: ConfigProvider
  saves?: SaveProvider
  share?: ShareProvider
  // the game's own IPC (custom panels talk to it)
  registerIpc?(ipc: GameIpcMain, ctx: CoreContext): void
  // folders whose config files the window may read and write (allowed paths), and folders
  // "Open folder" buttons may open
  allowedFolders?(ctx: CoreContext): { config: string[]; open: string[] }
  // the firewall rules the game's servers need (program + UDP ports)
  firewallEntries?(ctx: CoreContext): Array<{ program: string; ports: number[] }>
  // a section for the diagnostics report, and the values to scrub out of the whole report
  // (passwords, webhook links) before it's copied
  diagnostics?(ctx: CoreContext): Promise<{ lines: string[]; secrets: string[] }>
  // after the window is up (background checks)
  onReady?(ctx: CoreContext): void
  // applies and undoes the descriptor's CompatFixes. The core remembers which are on
  // (<game data>/fixes.json) and only calls these when the user asked
  compatFixes?: {
    apply(fixId: string, ctx: CoreContext): Promise<{ success: boolean; message?: string }>
    undo(fixId: string, ctx: CoreContext): Promise<{ success: boolean; message?: string }>
  }
}

// ── What the window gets back from the core about each game ─────────────────

export interface GameSummary {
  id: string
  installed: boolean
  install?: GameInstall
  // the detection itself failed (not the same as "not installed")
  error?: string
}

export interface ConfigDocument {
  fileId: string
  scopeId: string | null
  path: string | null
  exists: boolean
  // raw text, for the raw editor
  text: string
  // every key's raw string, for the form (null: the format has no form codec)
  values: Record<string, string> | null
}

export interface ConfigSaveResult {
  success: boolean
  message?: string
  // problems by key when the values didn't pass the schema
  problems?: Record<string, string>
  // the keys written
  written?: string[]
}

export type { ConfigValues, ShareBundle }

// ── Preload ─────────────────────────────────────────────────────────────────

// What a game's preload gets: ipcRenderer with every channel already on game:<id>:*, so the
// game's API can't reach the core's channels or another game's
export interface GameIpcRenderer {
  invoke(channel: string, ...args: unknown[]): Promise<any>
  send(channel: string, ...args: unknown[]): void
  on(channel: string, listener: (event: unknown, ...args: any[]) => void): void
  removeListener(channel: string, listener: (event: unknown, ...args: any[]) => void): void
  removeAllListeners(channel: string): void
}
