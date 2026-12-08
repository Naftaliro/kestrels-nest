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
import type { ConfigCodec } from '../config/formats'
import type { ModSide, ModSource, ShareBundle } from '../share/shareCode'
import type { ModProfilesAdapter } from '../mods/types'
import type { AlertInput } from '../notify/events'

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

export interface RecommendedServer {
  // [a-z0-9-]: also the key of its pictures in games/recommendedArt.ts
  id: string
  name: string
  // what players type to join (host, or host:port)
  address: string
  // one or two sentences, in the server's own words
  blurb: string
  // https links only
  website?: string
  discord?: string
  // the server's brand colour (#rrggbb), for the card's edge and badge
  color?: string
}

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
  // never opened to the outside: the firewall and UPnP helpers refuse it and screens never
  // say "forward this" (an admin API on plain http, like Palworld's REST port 8212)
  localOnly?: boolean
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
  // 'stopped': the game rewrites this file while its server runs (Palworld writes
  // PalWorldSettings.ini back at shutdown), so the core refuses to save it while the scope's
  // server is starting, running or stopping, with a plain message instead of losing the edit
  writeWhen?: 'stopped'
  // the game's main side gives this file's reader/writer (ConfigProvider.codec), so the form
  // works for a format the core has no codec of its own for (7 Days to Die's serverconfig.xml)
  gameCodec?: boolean
  // for files a game lists per mod (ConfigProvider.files): the heading the file goes under in
  // a picker (the mod's name), and a word or two about it ("Client-side", "Mod off")
  group?: string
  tags?: string[]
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

// Something about a game that doesn't work, or needs care, said plainly: anti-cheat and mods,
// crossplay, a version that has to match, a step the game makes you do. Shown on the game's
// Overview (grouped by OS) and on the website's compatibility page, from this one list.
// Only what the game's doc (docs/<GAME>.md) says or what was seen on a real setup; never guessed.
// What the OS support levels already say (no Linux build, "planned") isn't repeated here.
export interface KnownLimit {
  // [a-z0-9-], unique within the game
  id: string
  // the OSes it's true on: every OS the game is on for something about the game itself
  platforms: HostPlatform[]
  // one or two plain sentences: what doesn't work or what to watch out for
  text: string
  // when the app works around it by itself: what it does, shown with the "Our fix" label
  ourFix?: string
  // when one of the game's opt-in fixes (compatFixes) works around it: its id. Shown with that
  // fix's badge and title, and the tab where it's turned on
  fixId?: string
}

// Who can find a server: the question every new server asks (core/ui/game/ServerListing.tsx).
//   friends   not in the game's public server list; friends still join with the share code,
//             the join link, the address (and the password if there is one)
//   everyone  in the game's public server list
export type ServerVisibility = 'friends' | 'everyone'

// What "public" means for one game's servers, so the core asks the question the same way for
// every game (and the game only maps the answer to its own setting):
//   choice  the game has a public list and a way to stay off it: the app asks, "Just friends" first
//   always  the game lists every online server and has no way to hide one: no question, said plainly
//   none    the game has no public server list: no question, one line says why
export interface ServerListing {
  kind: 'choice' | 'always' | 'none'
  // the game's own setting the answer is written to, for docs and diagnostics ("-public 0 / 1")
  setting?: string
  // plain words: how friends get in when the server isn't listed (or at all, for always/none)
  friendsJoin: string
  // choice: the line under "Everyone" (a password is a good idea)
  everyone?: string
  // choice: anything that still shows a "Just friends" server somewhere, said honestly
  caveat?: string
  // always / none: the line shown instead of the question
  why?: string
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
  // listing: whether and how a server can be kept out of the game's public server list
  // (required for a ready game with a server; see ServerListing)
  server?: { defaultPorts: PortSpec[]; listing?: ServerListing }
  mods?: { sources: ModSource[]; loader?: { id: string; name: string } }
  configs?: { files: ConfigFileDescriptor[] }
  // a line for each capability that isn't there yet ("coming soon" tabs say this)
  roadmap?: Partial<Record<Capability, string>>
  // workarounds we offer (see CompatFix)
  compatFixes?: CompatFix[]
  // what doesn't work or needs care, per OS (see KnownLimit)
  knownLimits?: KnownLimit[]
  // the game's page on Wand (formerly WeMod): single-player trainers, Windows only, where Wand
  // supports the game. The app only links to it; it never runs or downloads cheats itself
  wand?: string
  // where to get a game that isn't on Steam (the Overview's "Get it" button)
  getGame?: { url: string; label: string }
  // community servers the app's maker plays on and recommends, shown on the Overview with the
  // label "Recommended by the admin". Not ads: nothing is paid for. Their pictures live in
  // games/recommendedArt.ts (window only), keyed by id
  recommendedServers?: RecommendedServer[]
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
  // secrets the app makes and keeps for the game (admin passwords): stored with the OS's
  // protection where there is one, never in share codes or diagnostics, copied to the
  // clipboard by the main side only (hub.secrets.copy). See core/main/security/secrets.ts
  secrets?: GameSecrets
  // server alerts (shared/notify/events.ts): tell the user, their tray and their Discord what
  // happened. The core fills in the game id. Supervised servers get started/ready/stopped/
  // crashed, players and saves without calling this; custom servers, backups, update checks
  // and mod checks publish their own
  notify?(alert: AlertInput): void
}

export interface GameSecrets {
  // the value, made (random, letters and digits) and stored the first time
  getOrCreate(key: string, length?: number): string
  // undefined: there's none; throws when one is stored but can't be decrypted right now (a
  // locked keyring): never make a new one in its place without the user asking
  get(key: string): string | undefined
  // 'unreadable': stored, but it can't be decrypted right now
  status?(key: string): 'missing' | 'ok' | 'unreadable'
  set(key: string, value: string): void
  remove(key: string): void
  // keys under a prefix ("server/s-123/")
  keys(prefix?: string): string[]
  // true when the OS protects them (Windows DPAPI, the Linux keyring); false: plain file
  protectedByOs(): boolean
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
  // only the dedicated server was found, not the game itself (a headless box, or a PC that
  // hosts for friends without the game on it): dir is the server's folder then
  serverOnly?: boolean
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
  // what the game knows besides (level, ping), for the player list
  info?: Record<string, string | number>
}

// How a server wants to be asked to stop (it saves first). The supervisor tries this, then
// kills the process tree after stopTimeoutMs:
//   stdin   write `command` to its console (most Java/Unity servers: "save", "quit")
//   sigint  Linux: SIGINT. Windows: same as ctrl-c
//   ctrl-c  Windows: a Ctrl+C to its own console (Valheim saves on it). Needs needsOwnConsole
//   rcon    the game's own RCON (the game's stop() does it)
//   admin-api  the game's HTTP admin API (SupervisedServer.adminApi): save, then shut down
//           with an in-game countdown; the result says whether the save was confirmed
export type StopMethod =
  | { method: 'stdin'; command: string }
  | { method: 'sigint' }
  | { method: 'ctrl-c' }
  | { method: 'rcon' }
  | { method: 'admin-api' }

export interface LaunchSpec {
  exe: string
  args: string[]
  cwd: string
  env?: Record<string, string>
  // how it's stopped gracefully (from docs/VALHEIM.md section 9). None: the game's stop()
  stop?: StopMethod
  // Windows: give it a hidden console of its own (Ctrl+C reaches only that console), never
  // DETACHED_PROCESS, and don't pass on an inherited "ignore Ctrl+C"
  needsOwnConsole?: boolean
  // it may keep running after the app closes (the user's choice when quitting). The
  // supervisor then follows it by PID, reads its output from files only (logFiles, plus a
  // file it sends stdout to), and picks it up again on the next start. A server that needs
  // its own console on Windows is always started this way there
  detachable?: boolean
  // how its console reads what's typed (stdin commands): most servers read plain UTF-8 lines;
  // some .NET servers set their console to UTF-16 (tModLoader on Windows), and then only
  // UTF-16 lines with CRLF reach them. Default 'utf8'
  stdinEncoding?: 'utf8' | 'utf16le'
}

// What one log line meant, from the game's parseLine. 'ready' = loaded; 'joinable' = players
// can actually connect (registered with Steam/PlayFab, which can come a while later)
export type ServerEvent =
  | { kind: 'ready' }
  | { kind: 'joinable'; joinCode?: string }
  | { kind: 'player-joined'; name: string; id?: string }
  | { kind: 'player-left'; name: string; id?: string }
  | { kind: 'saved' }
  | { kind: 'problem'; message: string; fatal?: boolean }

// A running server as the supervisor knows it
export interface ServerHandle {
  profileId: string
  pid: number
  // write a line to the server's stdin (console command); false when it has none
  write(line: string): boolean
  // a server made of several processes (SupervisedServer.processes): which one this is
  part?: string
}

// One process of a server that is several processes started and stopped together (Don't
// Starve Together: a surface shard and a caves shard, each its own program). The core
// supervises each on its own: the server is 'running' once every process is ready, 'crashed'
// when one of them closes on its own (the others are then saved and stopped), and a stop
// asks all of them at once. They're never left running when the app quits (no adoption)
export interface ServerProcessSpec {
  // [a-z0-9-], unique within the server ("master", "caves")
  id: string
  // what people call it ("Caves"), in log lines and messages
  label: string
  launch: LaunchSpec
  // its own ready line (default: the provider's readyPattern)
  readyPattern?: RegExp
  // files to tail besides its stdout
  logFiles?: string[]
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
  // a server that is several processes (see ServerProcessSpec): when given, the core starts
  // these instead of buildLaunch's one (buildLaunch then only describes the first, for
  // screens that show a command line)
  processes?(profile: P, ctx: CoreContext): ServerProcessSpec[]
  // the log line that means it's loaded (use parseLine for more than that)
  readyPattern: RegExp
  // lines that mean it died even if the process lingers
  crashPatterns?: RegExp[]
  // every log line, for the game to turn into events (players, join codes, saves). A game
  // can keep its own log-fed state tracker behind this; players() can read from it
  // part: which process printed it, for a server made of several (ServerProcessSpec.id)
  parseLine?(line: string, profile: P, part?: string): ServerEvent | ServerEvent[] | null
  // undoes the server's own output glitches before the console, parseLine and the ready and
  // crash checks see a line (Palworld prints one line as ASCII read as UTF-16): the lines it
  // really was. Must return [line] for anything it doesn't recognize
  cleanLine?(line: string): string[]
  // files to tail besides stdout (games that log to a file)
  logFiles?(profile: P, ctx: CoreContext): string[]
  // graceful stop (save then quit). The supervisor kills the tree after stopTimeoutMs
  stop?(handle: ServerHandle, ctx: CoreContext): Promise<void>
  stopTimeoutMs?: number
  // what a backup of this server must include (worlds, configs, admin lists)
  dataPaths(profile: P, ctx: CoreContext): string[]
  players?(handle: ServerHandle, ctx: CoreContext): Promise<PlayerInfo[]>
  // runs before every start; a message instead of undefined stops the start with that reason
  beforeStart?(profile: P, ctx: CoreContext): Promise<string | void>
  // every state change of one of its servers (snapshots on stop, timers while running)
  onState?(profile: P, state: ServerState, ctx: CoreContext, detail?: string): void
  // the game's admin API for a running server (null: none for this profile). With it the core
  // stops a server whose LaunchSpec.stop is 'admin-api' through gracefulStop, and polls
  // players() while it runs: joins and leaves become 'player-joined'/'player-left' events
  adminApi?(profile: P, ctx: CoreContext): AdminApiProvider | null
  // how often players() is asked while the server runs (default 10 s)
  playerPollMs?: number
  // checks before every start, each with an optional one-click fix the game can undo. A
  // problem with level 'error' stops the start (the window shows it with its fix)
  preStart?: PreStartProvider<P>
}

// An HTTP (or similar) admin API the core drives for a server: how it stops, who is on, and
// the admin buttons. Transport: shared/net/adminApi.ts (createJsonAdminClient)
export interface AdminApiProvider {
  // resolves when the API answers (rejects after its own timeout)
  waitUntilUp?(signal?: AbortSignal): Promise<void>
  // save, then shut down after an in-game countdown. saved: the save request was confirmed
  gracefulStop(o?: { waitSeconds?: number; message?: string }): Promise<{ saved: boolean; shutdownAccepted: boolean; message?: string }>
  save?(): Promise<void>
  announce?(message: string): Promise<void>
  players?(): Promise<PlayerInfo[]>
  kick?(playerId: string, message?: string): Promise<void>
  ban?(playerId: string, message?: string): Promise<void>
  unban?(playerId: string): Promise<void>
}

// Something to sort out before a server starts (a file that overrides its settings), in
// plain words, with what the one-click fix does
export interface PreStartProblem {
  // [a-z0-9-], unique per check run
  id: string
  level: 'error' | 'warning'
  title: string
  message: string
  // more lines (what it overrides), shown under the message
  details?: string[]
  // a command the person runs in a terminal to fix it (installing a package takes root, so the
  // app never runs it itself); shown with a Copy button
  command?: string
  fix?: { label: string; explain: string; undoExplain: string }
}

// What a fix left behind so it can be undone (the core keeps these per server)
export interface PreStartUndo {
  id: string
  problemId: string
  label: string
  at: string
  // the game's own data for undoing it (a file name)
  data?: Record<string, string>
}

export interface PreStartProvider<P extends ServerProfileBase = ServerProfileBase> {
  check(profile: P, ctx: CoreContext): Promise<PreStartProblem[]>
  // runs the fix (the server is stopped: the core checks). Returns what undo needs
  fix(profile: P, problemId: string, ctx: CoreContext): Promise<{ success: boolean; message?: string; undo?: Omit<PreStartUndo, 'id' | 'at'> }>
  undo(profile: P, undo: PreStartUndo, ctx: CoreContext): Promise<{ success: boolean; message?: string }>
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
  // problems: the pre-start checks that stopped it (each may have a fix)
  start(profileId: string): Promise<{ success: boolean; message?: string; problems?: PreStartProblem[] }>
  // saved: the game confirmed a save before stopping (admin-api stops); killed: it didn't stop
  // in time and was closed by force
  stop(profileId: string): Promise<{ success: boolean; message?: string; saved?: boolean; killed?: boolean }>
  players?(profileId: string): Promise<PlayerInfo[]>
  // the pre-start checks without starting, their fixes and the fixes' undo points
  preStartChecks?(profileId: string): Promise<PreStartProblem[]>
  fixPreStart?(profileId: string, problemId: string): Promise<{ success: boolean; message?: string; undo?: PreStartUndo }>
  undoPreStartFix?(profileId: string, undoId: string): Promise<{ success: boolean; message?: string }>
  preStartUndos?(profileId: string): Promise<PreStartUndo[]>
  // type a line into a running server's console (servers started with a stdin pipe); false
  // when it isn't running or has no console the app can type into. part: one process of a
  // server made of several (default: the first)
  command?(profileId: string, line: string, part?: string): Promise<boolean>
}

// Where mods go. Mods are per server profile on the server side (PZ keeps a list per server)
// and per install on the client side
export type ModTarget = { side: 'client'; profileId?: string } | { side: 'server'; profileId: string }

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

// a mod's side with why, so the window can explain "unknown"
export interface ModSideInfo {
  side: ModSide
  reason: string
  confidence: 'sure' | 'likely' | 'guess'
}

// Paths are absolute or relative to the plan's target dir; every one must be inside the
// folders the core allows for the plan (checked before anything is touched). ifMissing: leave
// a file that's already there alone (a mod's default config next to the user's own)
export type ModFileOp =
  | { op: 'mkdir'; path: string }
  | { op: 'write'; path: string; bytesBase64: string; ifMissing?: boolean }
  | { op: 'writeBytes'; path: string; bytes: Uint8Array; ifMissing?: boolean }
  | { op: 'copy'; from: string; to: string; ifMissing?: boolean }
  | { op: 'rename'; from: string; to: string }
  | { op: 'delete'; path: string }
  | { op: 'chmod'; path: string; mode: number }

export interface ModInstallPlan {
  // where it lands: the game folder itself, or a mod profile folder (r2modman style) that
  // leaves the game as it was
  target: { kind: 'game' | 'profile'; dir: string }
  ops: ModFileOp[]
  // what the user should know (a manual Steam launch option, a mod that needs another)
  notes?: string[]
}

export interface ModProvider {
  loader?: { install(ctx: CoreContext): Promise<void>; isInstalled(ctx: CoreContext): Promise<boolean> } // BepInEx, NML, tModLoader...
  search?(query: string, page: number, ctx: CoreContext): Promise<ModListing[]>
  list(target: ModTarget, ctx: CoreContext): Promise<InstalledMod[]>
  // resolves dependencies
  // resolves dependencies. A game may return a plan of file operations instead of doing them
  // itself; the core runs the plan through its allowed-path checks
  install(ref: ModRef, target: ModTarget, ctx: CoreContext): Promise<ModInstallPlan | void>
  uninstall(id: string, target: ModTarget, ctx: CoreContext): Promise<void>
  setEnabled(id: string, enabled: boolean, target: ModTarget, ctx: CoreContext): Promise<void>
  order?: { get(target: ModTarget, ctx: CoreContext): Promise<string[]>; set(ids: string[], target: ModTarget, ctx: CoreContext): Promise<void> }
  side(mod: ModRef, listing?: ModListing): ModSideInfo
}

// The main side of configs: where each file is. The core reads, parses with the format's
// codec, renders the schema form, checks what was typed and writes only the changed keys
export interface ConfigProvider {
  // the file's full path for this scope (server: a profile id), null when there's none yet
  resolve(fileId: string, scopeId: string | null, ctx: CoreContext): Promise<string | null>
  // what a server scope can be (server profiles), for the Configs tab's picker
  scopes?(ctx: CoreContext): Promise<Array<{ id: string; label: string }>>
  // config files that come and go (one per installed mod: BepInEx .cfg files), next to the
  // descriptor's fixed list. Their schema can be read from the file itself
  files?(scopeId: string | null, ctx: CoreContext): Promise<ConfigFileDescriptor[]>
  // the file's own reader/writer instead of the format's (a format with quirks the generic
  // codec would lose, like BepInEx .cfg comments and mixed line endings)
  codec?(fileId: string, scopeId: string | null): ConfigCodec | null
  // the game's own checks on top of the schema's (rules between fields: a password that's
  // part of the server name). Problems by key; empty when it's fine
  check?(fileId: string, scopeId: string | null, values: ConfigValues, ctx: CoreContext): Promise<Record<string, string>>
  // runs after a save (PZ: keeps the profile's copy of the settings in step)
  afterWrite?(fileId: string, scopeId: string | null, values: Record<string, string>, ctx: CoreContext): Promise<void>
  // why the file can't be saved right now, in plain words (null: it can). For files a game
  // reads at start and writes back at exit (WorldBox's mods while the game runs)
  locked?(fileId: string, scopeId: string | null, ctx: CoreContext): Promise<string | null>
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
  // operations that need the server stopped first (the window says so and offers to stop it)
  requiresStopped?: Partial<Record<'snapshot' | 'restore' | 'import', boolean>>
  list(ctx: CoreContext): Promise<SaveInfo[]>
  snapshots(saveId: string, ctx: CoreContext): Promise<SnapshotInfo[]>
  snapshot(saveId: string, ctx: CoreContext): Promise<{ success: boolean; message?: string }>
  // always makes an undo snapshot first
  restore(saveId: string, snapshotId: string, ctx: CoreContext): Promise<{ success: boolean; message?: string }>
  // bring in a world from a file or folder the user picked
  import?(source: string, ctx: CoreContext, saveId?: string): Promise<{ success: boolean; message?: string }>
}

// Admin, ban and allow lists, which many servers have
export type PlayerListKind = 'admin' | 'ban' | 'allow'

export interface PlayerListsProvider {
  kinds: PlayerListKind[]
  // how an entry looks ("Steam_<SteamID64>" for Valheim), for the input hint and checks
  idFormat: string
  get(profileId: string, kind: PlayerListKind, ctx: CoreContext): Promise<string[]>
  set(profileId: string, kind: PlayerListKind, ids: string[], ctx: CoreContext): Promise<{ success: boolean; message?: string }>
}

// Starting the game itself (the Play tab)
export interface ClientLaunch {
  via: 'steam' | 'exe'
  // steam://run/<appid>//<args> or the program
  url?: string
  exe?: string
  args: string[]
  // Linux: a launch option the user has to put in Steam once (the app shows it, never edits
  // Steam's files)
  launchOptionsRequired?: string
  warnings: string[]
}

export interface ShareProvider {
  // the host's setup as a bundle (configs already reduced to the client-safe subset)
  exportBundle(opts: { profileId?: string; address?: string; includePassword?: boolean }, ctx: CoreContext): Promise<ShareBundle>
  // what using a bundle would do, before doing it
  previewImport?(bundle: ShareBundle, ctx: CoreContext): Promise<string[]>
  // the Join dialog's button for this bundle ("Add it" without one): a code that isn't a setup
  // to add (a WorldBox co-op invite) says what it does instead
  importLabel?(bundle: ShareBundle): string | undefined
  // the Join dialog's line under its title for this bundle ("the same mods and their server's
  // address" without one): what this kind of code gives the person
  importDescription?(bundle: ShareBundle): string | undefined
  // `title`: the toast's title after it worked ("Added" without one)
  importBundle(bundle: ShareBundle, ctx: CoreContext): Promise<{ success: boolean; message?: string; title?: string }>
}

// The IPC a game registers: channel names are namespaced to game:<id>:<channel> by the core
export interface GameIpcMain {
  handle(channel: string, fn: (event: unknown, ...args: any[]) => unknown): void
  on(channel: string, fn: (event: unknown, ...args: any[]) => void): void
  // send an event to the app window
  send(channel: string, ...args: unknown[]): void
}

// What the core runs for a game, for the game's own IPC
export interface GameCoreHooks {
  // the controller for the game's servers (made on first use); null without a server provider
  server(): ServerController | null
}

export interface GameMain {
  id: string
  detect(ctx: CoreContext): Promise<GameInstall | null>
  server?: ServerProvider
  mods?: ModProvider
  configs?: ConfigProvider
  saves?: SaveProvider
  share?: ShareProvider
  playerLists?: PlayerListsProvider
  // how to start the game (with a mod profile, joining a server)
  launch?(opts: { profileId?: string; join?: { address: string; port?: number; password?: string } }, ctx: CoreContext): Promise<ClientLaunch>
  // the game's own IPC (custom panels talk to it). `core` hands it what the core runs for
  // the game (the server controller the core made around its SupervisedServer)
  registerIpc?(ipc: GameIpcMain, ctx: CoreContext, core: GameCoreHooks): void
  // folders whose config files the window may read and write (allowed paths), and folders
  // "Open folder" buttons may open
  allowedFolders?(ctx: CoreContext): { config: string[]; open: string[] }
  // the firewall rules the game's servers need (program + UDP ports)
  // ports: UDP; tcpPorts: TCP (shared/net/ports.ts entryFromPorts builds one from PortSpecs)
  firewallEntries?(ctx: CoreContext): Array<{ program: string; ports: number[]; tcpPorts?: number[] }>
  // a section for the diagnostics report, and the values to scrub out of the whole report
  // (passwords, webhook links) before it's copied
  diagnostics?(ctx: CoreContext): Promise<{ lines: string[]; secrets: string[] }>
  // secret values the game keeps outside its secret store (passwords in its own server
  // profiles): browsers on a headless host never get them (core/main/remote/redact.ts).
  // Cheap: called every few seconds while browsers are connected
  secretValues?(ctx: CoreContext): string[]
  // after the window is up (background checks)
  onReady?(ctx: CoreContext): void
  // mod profiles (Vanilla + named sets, switch, share codes), update warnings with the last
  // working setup, and "find the broken mod" (shared/mods/types.ts; the core's
  // core/main/mods drives them)
  profiles?: ModProfilesAdapter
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
  // why it can't be saved right now, in plain words (a writeWhen 'stopped' file while its
  // server runs); the editor shows it and saves are refused until it's gone
  lockedReason?: string
  // what clears the lock, when there's a one-click way (the core's editor shows it as the
  // banner's button): 'stop-server' stops the scope's server
  lockedAction?: { kind: 'stop-server'; label: string }
  // the file is there but its codec can't read it (JSON that doesn't parse): shown as text,
  // never written (ConfigCodec.check)
  readOnly?: boolean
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
