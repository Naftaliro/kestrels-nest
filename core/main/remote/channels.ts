// Which IPC channels a browser on a headless Kestrel's Nest may use (docs/HEADLESS.md, "Remote
// channels"). Every channel the main process registers is listed here, allowed or denied, with
// the reason; channelRules.test.ts fails when a new one isn't, and the bridge refuses anything
// not listed (fail closed). The desktop app never reads this file.
//
// Denied: what only makes sense in front of the host's screen (window buttons, file pickers,
// Explorer, the browser, admin prompts, launching the game client), what puts secrets on the
// host's clipboard, and what would let the browser name a program or a folder the app doesn't
// already know (installers from a URL, SteamCMD from a path, a folder typed in). Guarded: the
// channel is fine, but some arguments aren't (a path that isn't one the app already knows).
//
// Every rule also says whether the channel only looks or acts (`access`): a view-only device
// (devices.ts roles) may call only the ones that look, which means no side effects at all and
// nothing secret in the answer. channels.test.ts fails on a rule that doesn't say.
//
// No Electron in here: the rules are plain data plus small pure checks.

export type Verdict = 'allow' | 'deny' | 'guard'

// read: no side effects and nothing secret in the answer (view-only devices may call it);
// act: everything else
export type Access = 'read' | 'act'

// what a paired device may do: everything a person at the app can (full), or only look (view)
export type DeviceRole = 'full' | 'view'

export interface GuardContext {
  // folders the app already knows for a game (its servers' installs and data folders, the
  // SteamCMD folder): the only ones a browser may name
  knownFolders(gameId: string): string[]
  // same folder (case-insensitive on Windows), and inside a folder
  samePath(a: string, b: string): boolean
  inside(p: string, root: string): boolean
}

export interface ChannelRule {
  verdict: Verdict
  // deny rules are 'act': nobody may call them anyway
  access: Access
  why: string
  // guard: null when these arguments are fine, else the reason they're refused
  check?: (args: unknown[], g: GuardContext) => string | null
}

// allowed, and only looks (view-only devices too)
const look = (why: string): ChannelRule => ({ verdict: 'allow', access: 'read', why })
// allowed, and changes something (full devices only)
const act = (why: string): ChannelRule => ({ verdict: 'allow', access: 'act', why })
const deny = (why: string): ChannelRule => ({ verdict: 'deny', access: 'act', why })
const guard = (access: Access, why: string, check: NonNullable<ChannelRule['check']>): ChannelRule => ({ verdict: 'guard', access, why, check })

// ── reasons used many times ─────────────────────────────────────────────────

const READ = look('reads app or game state, no side effects outside the app')
const BY_ID = act('acts on things the app already has, named by id; the handler checks every argument')
const SERVERS = act('runs/stops servers the app set up (programs and folders come from the app, not the browser)')
const MODS = act('mods from their official sources into the app\'s own mod sets (same checks as the desktop app)')
const SAVES = act('snapshots inside the app\'s own folders, named by id')
const CONFIGS = act('config files the game declares, named by id; secrets stay masked')
const CONFIGS_READ = look('config files the game declares, named by id; secrets stay masked')
const COMMAND_LINE = look('the start command with passwords redacted')
const FRIEND_PASSWORD = look('only says which stored key holds a friend\'s password (copying it is hub:secrets:copy, denied)')
const OPEN_FOLDER = deny('opens a folder in the host\'s file manager: desktop only')
const SHELL = deny('opens a program or web page on the host\'s screen: desktop only')
const DIALOG = deny('file picker on the host\'s screen: desktop only, and a browser must never name its own paths')
const WINDOW = deny('controls the desktop window, which a headless host doesn\'t have')
const LAUNCH = deny('starts the game client on the host: desktop only')
const CLIPBOARD = deny('puts a password on the host\'s clipboard; the window never gets a secret')
const ADMIN_PROMPT = deny('needs an admin prompt (UAC) on the host\'s screen')
const CLIENT_DIR = deny('sets a game client folder from a path the browser typed')
const REMOTE_HOSTS = deny('the desktop app\'s own list of remote hosts it is paired with: desktop only, and a browser never reaches another host through this one')

// ── checks for guarded channels ─────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

// a path argument: empty (the app's default), or exactly a folder the app already knows
function knownOrEmpty(gameId: string, p: unknown, g: GuardContext, what: string): string | null {
  if (p === undefined || p === null || p === '') return null
  if (typeof p !== 'string') return `${what} isn't a folder.`
  if (g.knownFolders(gameId).some(k => g.samePath(k, p.trim()))) return null
  return `${what} has to be one the app already knows. Pick new folders in the app on the host.`
}

const knownArg = (gameId: string, index: number, what: string) => (args: unknown[], g: GuardContext) => knownOrEmpty(gameId, args[index], g, what)

const noKeys = (keys: string[], index = 0) => (args: unknown[]) => {
  const p = args[index]
  if (!isObj(p)) return null
  const hit = keys.find(k => k in p)
  return hit ? `"${hit}" can only be changed in the app on the host (it's a folder on that PC).` : null
}

// ── the core's channels (core/main/*.ts) ────────────────────────────────────

export const CORE_RULES: Record<string, ChannelRule> = {
  'diagnostics:reportError': act('the window\'s own errors, for the diagnostics report (length-limited)'),
  'diagnostics:startup': deny("the desktop window's startup timing (one log line); a browser's clock isn't the host's"),
  'diagnostics:copy': deny('puts the diagnostics on the host\'s clipboard; a browser gets the same facts through hub:report:build (Report a problem)'),

  'hub:report:build': act('the scrubbed problem report; it quotes recent app and server logs, so a view-only device never gets it'),
  'hub:report:copy': deny('puts the report on the host\'s clipboard; a browser copies it to its own clipboard instead'),
  'hub:report:save': deny('a save dialog on the host\'s screen; a browser downloads the report itself'),

  'hub:games:detect': READ,
  'hub:games:cached': READ,
  'hub:games:art': look('Steam\'s pictures of a registry game, as data: URLs'),

  'hub:configs:scopes': CONFIGS_READ,
  'hub:configs:read': CONFIGS_READ,
  'hub:configs:writeValues': CONFIGS,
  'hub:configs:writeRaw': CONFIGS,
  'hub:configs:undo': CONFIGS,
  'hub:configs:history': CONFIGS_READ,
  'hub:configs:files': CONFIGS_READ,

  'hub:share:export': act('makes a share code; secrets the app keeps are refused in it, but it can carry the join password when asked'),
  'hub:share:preview': look('decodes a share code and lists every mod and setting it would change'),
  'hub:share:import': act('same import as the desktop app: official mod sources only, after the preview'),

  'hub:fixes:state': READ,
  'hub:fixes:set': act('turns one of our registry fixes on or off, by id'),

  'hub:servers:list': READ,
  'hub:servers:start': SERVERS,
  'hub:servers:stop': SERVERS,
  'hub:servers:checks': READ,
  'hub:servers:fix': act('a pre-start check\'s own one-click fix, by id, with an undo point'),
  'hub:servers:undoFix': act('puts a pre-start fix back, by id'),

  'hub:secrets:copy': CLIPBOARD,
  'hub:secrets:status': READ,
  'hub:saves:list': READ,
  'hub:saves:snapshots': READ,

  'hub:link:take': look('a join link that reached the host (none in headless mode, so always nothing)'),
  'network:checkUpnp': look('asks the host\'s router about one port number (checked)'),

  'window:minimize': WINDOW,
  'window:maximize': WINDOW,
  'window:close': WINDOW,

  'app:startWithWindows': deny('changes how the host\'s desktop starts the app; headless runs from systemd (docs/HEADLESS.md)'),
  'app:startupProblem': READ,
  'shell:openExternal': SHELL,
  'hub:steam:open': SHELL,
  'hub:deck:info': deny("whether the desktop window runs in Steam's Game Mode: about the host's own screen, not a browser's"),
  'hub:deck:keyboard': SHELL,
  'system:info': READ,
  'shell:openPath': OPEN_FOLDER,
  'shell:openAppData': OPEN_FOLDER,
  'dialog:openFolder': DIALOG,
  'dialog:openFile': DIALOG,
  'dialog:saveFile': DIALOG,
  'fs:readFile': act('only config files inside the games\' config folders (allowedFile); files picked in a dialog never exist remotely. The raw file can hold passwords: not for view-only devices'),
  'fs:writeFile': act('only config files inside the games\' config folders (allowedFile); files picked in a dialog never exist remotely'),

  'hub:profiles:games': READ,
  'hub:profiles:list': READ,
  'hub:profiles:create': BY_ID,
  'hub:profiles:rename': BY_ID,
  'hub:profiles:duplicate': BY_ID,
  'hub:profiles:delete': BY_ID,
  'hub:profiles:switch': BY_ID,
  'hub:profiles:turnOff': BY_ID,
  'hub:profiles:turnOn': BY_ID,
  'hub:profiles:export': look('a mod profile as a code: mod names and versions, nothing secret'),
  'hub:profiles:preview': look('decodes a profile code and lists every mod in it'),
  'hub:profiles:import': MODS,

  'hub:updates:status': READ,
  'hub:updates:check': READ,
  'hub:updates:ack': guard('act', '"play anyway" is fine; "and launch the game" would start the client on the host', args => (isObj(args[2]) && args[2].launch === true ? 'Launching the game only works in the app on the host.' : null)),
  'hub:updates:rollback': BY_ID,
  'hub:updates:undoRollback': BY_ID,

  'hub:diagnose:view': READ,
  'hub:diagnose:suspects': READ,
  'hub:diagnose:start': BY_ID,
  'hub:diagnose:answer': BY_ID,
  'hub:diagnose:back': BY_ID,
  'hub:diagnose:launch': LAUNCH,
  'hub:diagnose:restore': BY_ID,

  'discord:test': act('posts a test message to a Discord webhook link (strict Discord URL parser)'),
  'hub:firewall:status': READ,
  'hub:routerPorts:state': READ,
  'hub:joinAddress:get': READ,
  'hub:joinAddress:set': act('saves the address friends join a server of the app at (checked to be an address)'),
  'hub:firewall:allow': ADMIN_PROMPT,
  'hub:firewall:remove': ADMIN_PROMPT,

  'playit:openDashboard': SHELL,
  'playit:state': READ,
  'playit:install': deny('runs an installer (winget) on the host with its own prompt'),
  'playit:setup': deny('opens playit\'s interactive setup console on the host\'s screen'),
  'playit:start': act('starts the playit agent the host already has (found by the app, not named by the browser)'),

  'hub:notify:get': READ,
  'hub:notify:set': act('alert settings (checked patch)'),
  'hub:notify:history': READ,
  'hub:notify:read': act('marks the bell\'s alerts as seen, for every device'),
  'hub:notify:clear': act('clears the bell\'s history'),
  'hub:notify:example': act('shows an example alert'),
  'hub:notify:webhook:add': act('stores a Discord webhook (strict parser, encrypted at rest, only masked links come back)'),
  'hub:notify:webhook:update': BY_ID,
  'hub:notify:webhook:replace': act('replaces a stored Discord webhook link (strict parser)'),
  'hub:notify:webhook:remove': BY_ID,
  'hub:notify:webhook:test': act('posts a test message to a stored or given Discord webhook (strict parser)'),

  'hub:settings:get': READ,
  'hub:settings:set': guard('act', 'app settings, but not the SteamCMD folder (a folder on the host the app runs a program from)', noKeys(['steamcmdDir'])),

  'updater:check': READ,
  'updater:install': deny('downloads and runs an installer from a URL the window sends'),
  'updater:openReleasePage': SHELL,
  'updater:getVersion': READ,

  // the desktop app as a client of other headless hosts (docs/HEADLESS.md section 6): this
  // PC's own list of hosts, their keys and windows. Not registered in headless mode at all
  'remote:hosts:list': REMOTE_HOSTS,
  'remote:hosts:check': REMOTE_HOSTS,
  'remote:hosts:inspect': REMOTE_HOSTS,
  'remote:hosts:pair': deny('pairs this PC with another host and keeps that host\'s key here: desktop only'),
  'remote:hosts:rename': REMOTE_HOSTS,
  'remote:hosts:remove': REMOTE_HOSTS,
  'remote:hosts:open': deny('opens a paired host in a window on this PC\'s screen: desktop only'),
}

// ── each game's own channels (game:<id>:<channel>) ──────────────────────────

// Thunderstore client games (core/main/mods/thunderstore/clientGame.ts: Lethal Company, R.E.P.O.)
const THUNDERSTORE_CLIENT: Record<string, ChannelRule> = {
  'mods:indexStatus': READ,
  'mods:loadIndex': look('downloads the Thunderstore package list (a cache refresh, nothing else changes)'),
  'mods:search': READ,
  'mods:package': READ,
  'mods:sets': READ,
  'mods:set': READ,
  'mods:createProfile': BY_ID,
  'mods:deleteProfile': BY_ID,
  'mods:setActive': BY_ID,
  'mods:install': MODS,
  'mods:remove': MODS,
  'mods:toggle': MODS,
  'mods:updates': READ,
  'mods:update': MODS,
  'mods:loader': MODS,
  'mods:undoList': READ,
  'mods:undo': act('undoes the newest mod change only, under the mod lock'),
  'mods:openFolder': OPEN_FOLDER,
  'mods:r2Import': act('downloads an r2modman profile code\'s mods from Thunderstore'),
  'mods:r2Export': act('uploads the profile\'s mod list to Thunderstore, only with confirmUpload'),
  'play:info': READ,
  'play:setClientDir': CLIENT_DIR,
  'play:launch': LAUNCH,
  'saves:list': READ,
  'saves:snapshot': SAVES,
  'saves:restore': SAVES,
  'saves:delete': SAVES,
  'saves:openFolder': OPEN_FOLDER,
}

const VALHEIM: Record<string, ChannelRule> = {
  'servers:list': READ,
  'servers:get': READ,
  'servers:create': act('installDir is only the default, an existing server\'s or a picked folder (checkedInstallDir); a browser can\'t pick'),
  'servers:update': BY_ID,
  'servers:delete': BY_ID,
  'servers:install': act('SteamCMD into the default or an existing server folder (checkedInstallDir)'),
  'servers:start': SERVERS,
  'servers:stop': SERVERS,
  'servers:restart': SERVERS,
  'servers:state': READ,
  'servers:log': READ,
  'servers:commandLine': COMMAND_LINE,
  'servers:openFolder': OPEN_FOLDER,
  'lists:get': READ,
  'lists:set': act('admin/ban/allow lists of a server (id lists, checked)'),
  'mods:indexStatus': READ,
  'mods:loadIndex': look('downloads the Thunderstore package list (a cache refresh, nothing else changes)'),
  'mods:search': READ,
  'mods:package': READ,
  'mods:sets': READ,
  'mods:set': READ,
  'mods:createProfile': BY_ID,
  'mods:renameProfile': BY_ID,
  'mods:deleteProfile': BY_ID,
  'mods:setActive': BY_ID,
  'mods:serverModded': BY_ID,
  'mods:install': MODS,
  'mods:remove': MODS,
  'mods:toggle': MODS,
  'mods:updates': READ,
  'mods:update': MODS,
  'mods:loader': MODS,
  'mods:undoList': READ,
  'mods:undo': act('undoes the newest mod change only, under the mod lock'),
  'mods:openFolder': OPEN_FOLDER,
  'mods:r2Import': act('downloads an r2modman profile code\'s mods from Thunderstore'),
  'mods:r2Export': act('uploads the set\'s mod list to Thunderstore, only with confirmUpload'),
  'mods:compare': READ,
  'play:info': READ,
  'play:setClientDir': CLIENT_DIR,
  'play:launch': LAUNCH,
  'saves:list': READ,
  'saves:snapshot': SAVES,
  'saves:restore': SAVES,
  'saves:delete': SAVES,
  'saves:clientWorlds': READ,
  'saves:upload': act('copies a world from one of the folders the app finds itself (the source must be on its list)'),
}

const PALWORLD: Record<string, ChannelRule> = {
  'servers:list': READ,
  'servers:create': act('installDir is only the default, an existing server\'s, inside the servers folder or a picked folder (checkedInstallDir)'),
  'servers:update': BY_ID,
  'servers:delete': BY_ID,
  'servers:fixAdminPassword': BY_ID,
  'servers:install': act('SteamCMD into the server\'s own folder'),
  'servers:start': SERVERS,
  'servers:stop': SERVERS,
  'servers:restart': SERVERS,
  'servers:live': READ,
  'servers:checks': READ,
  'servers:log': READ,
  'servers:commandLine': COMMAND_LINE,
  'servers:openFolder': OPEN_FOLDER,
  'admin:announce': act('a message to the players through the server\'s admin API'),
  'admin:kick': act('kicks a player through the server\'s admin API'),
  'admin:ban': act('bans a player through the server\'s admin API'),
  'admin:unban': act('unbans a player'),
  'admin:bans': READ,
  'saves:list': READ,
  'saves:snapshot': SAVES,
  'saves:restore': SAVES,
  'saves:delete': SAVES,
  'coop:list': READ,
  'coop:plan': deny('takes a co-op world folder from the browser; bring co-op worlds over in the app on the host'),
  'coop:import': deny('takes a co-op world folder from the browser; bring co-op worlds over in the app on the host'),
  'mods:state': READ,
  'mods:toggle': MODS,
  'mods:all': MODS,
  'mods:workshop': READ,
  'mods:add': MODS,
  'mods:remove': MODS,
  'mods:startWithout': SERVERS,
  'play:info': READ,
  'play:copyFriendPassword': FRIEND_PASSWORD,
}

const TERRARIA: Record<string, ChannelRule> = {
  'servers:list': READ,
  'servers:create': act('installDir is only the default, an existing server\'s, inside the servers folder or a picked folder (checkedInstallDir)'),
  'servers:update': BY_ID,
  'servers:delete': BY_ID,
  'servers:install': act('downloads the official server into the server\'s own folder'),
  'servers:start': SERVERS,
  'servers:stop': SERVERS,
  'servers:restart': SERVERS,
  'servers:live': READ,
  'servers:checks': READ,
  'servers:log': READ,
  'servers:commandLine': COMMAND_LINE,
  'servers:command': act('one of the console commands the app knows (SAFE_COMMANDS), never a raw line'),
  'servers:openFolder': OPEN_FOLDER,
  'worlds:sources': READ,
  'worlds:import': act('a world from one of the folders the app finds itself, by index'),
  'worlds:use': BY_ID,
  'worlds:new': BY_ID,
  'saves:list': READ,
  'saves:snapshot': SAVES,
  'saves:restore': SAVES,
  'saves:delete': SAVES,
  'mods:state': READ,
  'mods:add': act('Workshop ids (digits only) downloaded with SteamCMD'),
  'mods:update': MODS,
  'mods:toggle': MODS,
  'mods:remove': MODS,
  'mods:client': READ,
  'mods:matchClient': act('matches the host\'s own tModLoader client to a server, with a backup'),
  'mods:clientRestore': act('puts the host\'s tModLoader client mods back from the app\'s backup'),
  'modconfigs:fromClient': READ,
  'modconfigs:copyFromClient': act("copies mod settings files from the host's own tModLoader into a server, the replaced ones kept in config history"),
  'play:info': READ,
  'play:launch': LAUNCH,
  'play:copyFriendPassword': FRIEND_PASSWORD,
}

// Project Zomboid: Knox Launcher's code, which passes folders around more than the newer
// games do. Folders must be ones the app already knows (the servers' installs and data
// folders, the SteamCMD folder); picking new ones happens in the app on the host
const PZ_PATH_KEYS = ['steamcmdDir', 'serverInstallPath', 'gameDir', 'clientDataDir', 'modBackupDir']
const PZ: Record<string, ChannelRule> = {
  'settings:get': READ,
  'settings:set': guard('act', 'PZ app settings, but not its folders', noKeys(PZ_PATH_KEYS)),
  'busy:list': READ,
  'busy:dismiss': BY_ID,
  'server:listBackups': READ,
  'backups:summary': READ,
  'server:backupNow': BY_ID,
  'backups:check': READ,
  'backups:rollback': BY_ID,
  'backups:undoRollback': BY_ID,
  'server:restoreBackup': BY_ID,
  'backups:delete': BY_ID,
  'server:openBackups': OPEN_FOLDER,
  'backups:updateGame': guard('act', 'updates a server install the app knows (SteamCMD, with backups first)', knownArg('pz', 0, 'The server folder')),
  'client:state': READ,
  'client:searchDrives': deny('searches the host\'s drives for the game client: desktop only'),
  'client:useGameDir': CLIENT_DIR,
  'client:listServers': READ,
  'client:openPack': DIALOG,
  'client:setAccount': deny('the game client\'s saved account on the host: desktop only'),
  'client:removeServer': deny('the game client\'s server list on the host: desktop only'),
  'client:installFixes': deny('writes into the game client on the host: desktop only'),
  'client:launch': LAUNCH,
  'client:openPackForHost': DIALOG,
  'client:installPackFixes': deny('takes a file path from the browser'),
  'client:exportPack': act('makes a server pack code from a server profile (no secrets unless asked)'),
  'server:dataFolder': READ,
  'server:useOwnDataFolder': BY_ID,
  'config:sources': READ,
  'config:presets': guard('read', 'reads the game\'s presets from a server install the app knows', knownArg('pz', 0, 'The server folder')),
  'config:writeIni': guard('act', 'writes the server\'s .ini into one of its known data folders', knownArg('pz', 1, 'The data folder')),
  'config:writeSandbox': guard('act', 'writes the server\'s sandbox settings into one of its known data folders', knownArg('pz', 1, 'The data folder')),
  'clientMods:installed': READ,
  'clientMods:profile': READ,
  'clientMods:setList': deny('changes the game client\'s mod list on the host: desktop only'),
  'knox:scan': READ,
  'knox:import': act('imports the host\'s own Knox Launcher setup (no paths from the browser)'),
  'knox:undo': BY_ID,
  'knox:dismiss': BY_ID,
  'fs:findServerBat': deny('probes a folder the browser typed'),
  'presets:serverBuild': guard('read', 'reads which build a known server install is', knownArg('pz', 0, 'The server folder')),
  'localMods:install': guard('act', 'copies the app\'s bundled mods into a known data folder', knownArg('pz', 1, 'The data folder')),
  'modBackups:status': READ,
  'modBackups:configure': guard('act', 'turns mod backups on or off, but not where they go', noKeys(['dir'])),
  'modBackups:backupNow': guard('act', 'backs up Workshop mods from known server installs', (args, g) => {
    if (!Array.isArray(args[0])) return null
    for (const it of args[0]) { const why = isObj(it) ? knownOrEmpty('pz', it.installDir, g, 'The server folder') : null; if (why) return why }
    return null
  }),
  'modBackups:use': guard('act', 'puts a backed-up mod into a known data folder', knownArg('pz', 1, 'The data folder')),
  'mods:getDetails': READ,
  'mods:getCollection': READ,
  'mods:resolvePack': READ,
  'mods:scanInstalled': guard('read', 'reads which mods a known server install has', knownArg('pz', 0, 'The server folder')),
  'network:checkUpnp': look('asks the host\'s router about one port number'),
  'network:firewallStatus': READ,
  'network:addFirewallRule': ADMIN_PROMPT,
  'network:removeFirewallRule': ADMIN_PROMPT,
  'profiles:list': READ,
  'profiles:get': READ,
  'profiles:save': guard('act', 'a server profile, but its install and data folders must be ones the app knows (or empty: the defaults)', (args, g) => {
    const p = args[0]
    if (!isObj(p)) return null
    return knownOrEmpty('pz', p.serverInstallPath, g, 'The server folder') || knownOrEmpty('pz', p.worldSavePath, g, 'The data folder')
  }),
  'profiles:delete': BY_ID,
  'profiles:duplicate': BY_ID,
  'server:start': SERVERS,
  'server:stop': SERVERS,
  'server:restart': SERVERS,
  'server:getStatus': READ,
  'server:getAllStatuses': READ,
  'server:getPlayers': READ,
  'server:sendCommand': act('a line for the PZ server\'s own admin console (RCON-style), not a shell'),
  'server:preflight': READ,
  'server:knownPlayers': READ,
  'server:playerAction': act('kick/ban/etc. of a player through the server console'),
  'server:restartWithWarning': SERVERS,
  'server:networkInfo': READ,
  'steamcmd:checkInstalled': guard('read', 'checks a known server install', knownArg('pz', 0, 'The server folder')),
  'steamcmd:checkUpdate': guard('read', 'checks a known server install for updates', knownArg('pz', 0, 'The server folder')),
  'steamcmd:findSteamInstall': READ,
  'steamcmd:download': deny('downloads SteamCMD into a folder the browser names'),
  'steamcmd:installServer': guard('act', 'SteamCMD from the app\'s own folder into a known server install', (args, g) => steamcmdArgs(args, g)),
  'steamcmd:updateServer': guard('act', 'SteamCMD from the app\'s own folder into a known server install', (args, g) => steamcmdArgs(args, g)),
  'steamcmd:chooseBranch': act('picks a Steam branch for a known install (knownInstall)'),
  'steamcmd:branches': READ,
  'steamcmd:downloadMods': act('Workshop ids (digits only) into a known install (knownInstall)'),
  'workshop:prepare': BY_ID,
  'workshop:status': READ,
  'workshop:useWorkshopCopy': BY_ID,
  'workshop:openFolder': OPEN_FOLDER,
  'world:getSize': guard('read', 'size of a known data folder\'s world', knownArg('pz', 1, 'The data folder')),
  'world:wipe': guard('act', 'wipes a world in one of the servers\' known data folders', knownArg('pz', 1, 'The data folder')),
}

function steamcmdArgs(args: unknown[], g: GuardContext): string | null {
  const o = isObj(args[0]) ? args[0] : {}
  const dirWhy = knownOrEmpty('pz', o.installDir, g, 'The server folder') || (str(o.installDir) ? null : 'Pick a server folder first.')
  if (dirWhy) return dirWhy
  const exe = str(o.steamcmdPath)
  if (!exe || !g.knownFolders('pz').some(k => g.inside(exe, k))) return 'SteamCMD has to be the one in the app\'s own folder.'
  return null
}

// ── WorldBox (games/worldbox/main/index.ts, branch worldbox) ────────────────
// A client-only game (no server); its channels take ids, slots and choices, never paths
const WORLDBOX: Record<string, ChannelRule> = {
  'overview': READ,
  'settings:get': READ,
  'settings:set': act('keeps snapshots to keep; paths can only be reset to the detected ones (null), never set'),
  'manager:view': READ,
  'manager:set': act('picks who updates the suite mods: one of two fixed values'),
  'studio:scan': READ,
  'studio:import': act('imports WorldBox Studio data from its own known folders on the host'),
  'studio:undo': BY_ID,
  'studio:dismiss': BY_ID,
  'legacy:view': READ,
  'legacy:cleanup': deny('removes a Windows scheduled task and old program files on the host after a confirmation in front of its screen: desktop only'),
  'legacy:openBackup': OPEN_FOLDER,
  'mods:view': READ,
  'mods:setEnabled': BY_ID,
  'mods:install': act('installs suite mods by folder name (checked against a strict pattern) from the suite pack'),
  'mods:update': MODS,
  'mods:uninstall': BY_ID,
  'mods:getSuite': MODS,
  'mods:autoUpdate': MODS,
  'mods:nmlInstall': MODS,
  'mods:nmlUndo': BY_ID,
  'mods:openFolder': OPEN_FOLDER,
  'perf:get': READ,
  'presets:list': READ,
  'presets:preview': look('what a preset would change, without changing it'),
  'presets:apply': BY_ID,
  'presets:undo': BY_ID,
  'saves:view': READ,
  'saves:preview': READ,
  'saves:snapshot': SAVES,
  'saves:restore': SAVES,
  'saves:restoreAutosave': SAVES,
  'saves:deleteSnapshot': SAVES,
  'saves:verify': look('checks a snapshot\'s files, changes nothing'),
  'saves:check': look('checks the save slots, changes nothing'),
  'saves:repair': SAVES,
  'saves:openFolder': OPEN_FOLDER,
  'play:launch': LAUNCH,
  // co-op (games/worldbox/main/coop): the host and guest live in the desktop window, next to
  // the game on the same PC. Reading the state and the host's own controls over guests already
  // in are fine; opening a listener and joining someone else's world are not done from a browser
  // act, not look: the answer holds the live invite code, which is the key to the world
  'coop:view': act('reads the co-op state (the invite code the host is already sharing, guests, choices); no side effects, but the invite code is a secret a view-only device must not get'),
  'coop:watch': deny('streams the live world map into the desktop window and follows the game on that PC: desktop only'),
  'coop:world': deny('the live world map for the desktop window (megabytes of pixels): desktop only'),
  'coop:settings': deny('co-op choices include where the listener listens (every network adapter) and asking the router: desktop only'),
  'coop:host:start': deny('opens a network listener on the host (and maybe a port on its router): only from the app on that PC'),
  'coop:host:stop': act('closes the co-op listener and the router port; only ever makes the host less reachable'),
  'coop:host:newCode': act('makes a new invite secret so the old code stops working'),
  'coop:host:setLevel': BY_ID,
  'coop:host:setDefaultLevel': act('what new guests may do: one of three fixed values'),
  'coop:host:kick': BY_ID,
  'coop:host:chat': act('a chat line to the guests, cleaned and cut to 300 characters'),
  'coop:guest:join': deny('connects the host PC to the addresses in a code: desktop only'),
  'coop:guest:leave': act("leaves a friend's world; only closes a connection"),
  'coop:guest:act': deny("plays in a friend's world from the desktop window's live map"),
  'coop:guest:cursor': deny("plays in a friend's world from the desktop window's live map"),
  'coop:guest:pause': deny("plays in a friend's world from the desktop window's live map"),
  'coop:guest:chat': deny("plays in a friend's world from the desktop window's live map"),
  'coop:pending:clear': act('forgets an invite that came through the Join dialog; no arguments'),
}

const SEVENDAYS: Record<string, ChannelRule> = {
  'servers:list': READ,
  'servers:create': act('installDir and dataDir are only the defaults, an existing server\'s, inside the servers folder or a picked folder (checkedDir); a browser can\'t pick'),
  'servers:update': BY_ID,
  'servers:setGame': act('game settings (world, difficulty, name) for a server named by id, checked like the form'),
  'servers:delete': BY_ID,
  'servers:install': act('SteamCMD into the server\'s own folder'),
  'servers:start': SERVERS,
  'servers:stop': SERVERS,
  'servers:restart': SERVERS,
  'servers:live': READ,
  'servers:checks': READ,
  'servers:log': READ,
  'servers:commandLine': COMMAND_LINE,
  'servers:openFolder': OPEN_FOLDER,
  'admin:say': act('a message to the players through the server\'s admin console'),
  'admin:kick': act('kicks a player through the server\'s admin console'),
  'admin:ban': act('bans a player through the server\'s admin console'),
  'admin:save': SERVERS,
  'sandbox:read': READ,
  'saves:list': READ,
  'saves:snapshot': SAVES,
  'saves:restore': SAVES,
  'saves:delete': SAVES,
  'mods:list': READ,
  'mods:pick': DIALOG,
  'mods:install': deny('installs a mod picked with the host\'s file picker (mods:pick, desktop only)'),
  'mods:toggle': MODS,
  'mods:remove': MODS,
  'mods:undo': MODS,
  'mods:setEac': act('turns the server\'s anti-cheat setting on or off, named by id'),
  'mods:openClientFolder': OPEN_FOLDER,
  'play:info': READ,
  'play:copyFriendPassword': FRIEND_PASSWORD,
}

const SATISFACTORY: Record<string, ChannelRule> = {
  'servers:list': READ,
  'servers:create': act('installDir is only the default, an existing server\'s, inside the servers folder or a picked folder (checkedInstallDir); a browser can\'t pick'),
  'servers:update': BY_ID,
  'servers:delete': BY_ID,
  'servers:setJoinPassword': act('sets a server\'s join password (kept in the host\'s secrets, never sent back)'),
  'servers:setAdminPassword': act('sets a server\'s admin password (kept in the host\'s secrets, never sent back)'),
  'servers:trustCertificate': act('trusts the new certificate of a running server the app set up, named by id'),
  'servers:retrySignIn': BY_ID,
  'servers:install': act('SteamCMD into the server\'s own folder'),
  'servers:start': SERVERS,
  'servers:stop': SERVERS,
  'servers:restart': SERVERS,
  'servers:live': READ,
  'servers:checks': READ,
  'servers:log': READ,
  'servers:commandLine': COMMAND_LINE,
  'servers:openFolder': OPEN_FOLDER,
  'settings:get': READ,
  'settings:apply': CONFIGS,
  'saves:list': READ,
  'saves:snapshot': SAVES,
  'saves:restore': SAVES,
  'saves:delete': SAVES,
  'saves:saveNow': SERVERS,
  'saves:download': deny('asks where to save the file with the host\'s file picker: desktop only'),
  'saves:upload': deny('takes a save file from the host\'s file picker: desktop only'),
  'mods:state': READ,
  'mods:search': READ,
  'mods:info': READ,
  'mods:add': MODS,
  'mods:remove': MODS,
  'mods:update': MODS,
  'mods:undo': MODS,
  'play:info': READ,
  'play:copyFriendPassword': FRIEND_PASSWORD,
}

// Don't Starve Together: no channel takes a path (one shared install next to SteamCMD, each
// cluster inside the app's data folder), so nothing needs a guard
const DST: Record<string, ChannelRule> = {
  'servers:list': READ,
  'servers:create': act('name, who can join, caves, world style and players only; every folder comes from the app'),
  'servers:update': BY_ID,
  'servers:delete': BY_ID,
  'servers:install': act('SteamCMD into the app\'s one DST server folder next to SteamCMD'),
  'servers:start': SERVERS,
  'servers:stop': SERVERS,
  'servers:restart': SERVERS,
  'servers:live': READ,
  'servers:checks': READ,
  'servers:log': READ,
  'servers:commandLine': look('the start command (the token is never on it)'),
  'servers:openFolder': OPEN_FOLDER,
  'servers:openTokenPage': SHELL,
  'servers:console': act('save, an announcement or a rollback (1-10 saves) typed into a running server\'s console; no free-form commands'),
  'token:set': act('stores a server\'s Klei token in the host\'s secrets (never sent back)'),
  'token:remove': BY_ID,
  'world:new': act('a new world for a stopped server named by id, after a snapshot of the old one'),
  'mods:state': READ,
  'mods:add': MODS,
  'mods:remove': MODS,
  'mods:toggle': MODS,
  'mods:options': act('a mod\'s options, checked against the choices its modinfo.lua offers'),
  'mods:download': MODS,
  'saves:list': READ,
  'saves:snapshot': SAVES,
  'saves:restore': SAVES,
  'saves:delete': SAVES,
  'saves:snapshotSettings': BY_ID,
  'play:info': READ,
  'play:copyFriendPassword': FRIEND_PASSWORD,
  'play:openWorkshop': SHELL,
}

export const GAME_RULES: Record<string, Record<string, ChannelRule>> = {
  pz: PZ,
  valheim: VALHEIM,
  palworld: PALWORLD,
  lethalcompany: THUNDERSTORE_CLIENT,
  repo: THUNDERSTORE_CLIENT,
  terraria: TERRARIA,
  worldbox: WORLDBOX,
  sevendays: SEVENDAYS,
  satisfactory: SATISFACTORY,
  dst: DST,
}

// The rule for a full channel name (core, or game:<id>:<channel>); undefined: not classified
export function ruleFor(channel: string): ChannelRule | undefined {
  const m = /^game:([a-z0-9][a-z0-9-]{0,31}):(.+)$/.exec(channel)
  if (m) return Object.prototype.hasOwnProperty.call(GAME_RULES, m[1]) && Object.prototype.hasOwnProperty.call(GAME_RULES[m[1]], m[2]) ? GAME_RULES[m[1]][m[2]] : undefined
  return Object.prototype.hasOwnProperty.call(CORE_RULES, channel) ? CORE_RULES[channel] : undefined
}

// viewOnly: refused only because the device can only look (the window says so kindly)
export type RemoteDecision = { ok: true } | { ok: false; status: 403; why: string; viewOnly?: true }

export const VIEW_ONLY_WHY = 'This device can only look. Changes need a device with full access.'

// May a browser call this channel with these arguments? Unknown channels are refused, and a
// view-only device may only call the ones that look
export function remoteDecision(channel: string, args: unknown[], g: GuardContext, role: DeviceRole = 'full'): RemoteDecision {
  const rule = ruleFor(channel)
  if (!rule) return { ok: false, status: 403, why: 'That isn\'t available from a browser.' }
  if (rule.verdict === 'deny') return { ok: false, status: 403, why: `That only works in the app on the host (${rule.why}).` }
  if (role !== 'full' && rule.access !== 'read') return { ok: false, status: 403, why: VIEW_ONLY_WHY, viewOnly: true }
  if (rule.verdict === 'guard') {
    let why: string | null
    try { why = rule.check ? rule.check(args, g) : 'No check for this channel.' } catch { why = 'Those arguments can\'t be checked.' }
    if (why) return { ok: false, status: 403, why }
  }
  return { ok: true }
}

// Every classified channel with its full name, for the docs table and the tests
export function allRules(): Array<{ channel: string; rule: ChannelRule }> {
  const out = Object.entries(CORE_RULES).map(([channel, rule]) => ({ channel, rule }))
  for (const [id, rules] of Object.entries(GAME_RULES)) for (const [c, rule] of Object.entries(rules)) out.push({ channel: `game:${id}:${c}`, rule })
  return out
}
