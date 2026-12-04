// serverconfig.xml as a form for the core's config editor, every property of the V3.4.0
// server's own file (the one SteamCMD installs), in plain words. Since V3.0 the game rules
// (difficulty, day length, loot, XP, blood moons) are one SandboxCode; the old separate
// properties are ignored by the game, so they aren't offered. The ports, admin console, web
// dashboard and data folder are the app's: shown, but changed on the Server tab (the app puts
// them back before every start). Pure.

import type { ConfigField, ConfigSchema } from '../../../shared/config/schema'
import { BUILTIN_WORLDS } from './constants'
import { DIFFICULTY_PRESETS } from './sandbox'

const yes = (key: string, label: string, def: boolean, category: string, help: string, extra: Partial<ConfigField> = {}): ConfigField =>
  ({ key, label, type: 'bool', default: def, category, help, side: 'server', ...extra })
const num = (key: string, label: string, def: number, min: number, max: number, category: string, help: string, extra: Partial<ConfigField> = {}): ConfigField =>
  ({ key, label, type: 'int', default: def, min, max, category, help, side: 'server', ...extra })

const REGIONS = ['NorthAmericaEast', 'NorthAmericaWest', 'CentralAmerica', 'SouthAmerica', 'Europe', 'Russia', 'Asia', 'MiddleEast', 'Africa', 'Oceania']

export const CATEGORIES = ['Server', 'Joining', 'World', 'Game rules', 'Players', 'Land claims', 'Performance', 'Admin and the app', 'Technical']

const F: ConfigField[] = [
  // Server
  { key: 'ServerName', label: 'Server name', type: 'string', default: 'My Game Host', category: 'Server', side: 'both', help: 'What people see in the server list.' },
  { key: 'ServerDescription', label: 'Description', type: 'string', default: 'A 7 Days to Die server', category: 'Server', side: 'both', help: 'Shown in the server browser.' },
  { key: 'ServerWebsiteURL', label: 'Website', type: 'string', default: '', category: 'Server', side: 'both', advanced: true, help: 'A link shown in the server browser.' },
  { key: 'ServerLoginConfirmationText', label: 'Rules players must accept', type: 'string', default: '', category: 'Server', side: 'both', help: 'If set, players see this while joining and have to confirm it.' },
  { key: 'Region', label: 'Region', type: 'enum', default: 'NorthAmericaEast', category: 'Server', side: 'server', options: REGIONS.map(r => ({ value: r, label: r.replace(/([a-z])([A-Z])/g, '$1 $2') })), help: 'Where the server is, for the server browser.' },
  { key: 'Language', label: 'Language', type: 'string', default: 'English', category: 'Server', side: 'server', advanced: true, help: 'The main language on the server, in English ("German", not "Deutsch").' },

  // Joining
  { key: 'ServerPassword', label: 'Join password', type: 'password', default: '', secret: true, category: 'Joining', side: 'server', help: 'What friends type to join. Empty: anyone who finds the server can join.' },
  { key: 'ServerVisibility', label: 'Who can find it', type: 'enum', default: '2', category: 'Joining', side: 'server', options: [
    { value: '2', label: 'Everyone (public server list)' }, { value: '1', label: 'Steam friends of players on it' }, { value: '0', label: 'Just friends (not listed: join by address)' },
  ], help: 'New servers from the app start on "Just friends". "Steam friends of players on it" only works once the first player has joined by address: a dedicated server has no Steam friends of its own.' },
  num('ServerMaxPlayerCount', 'Max players', 8, 1, 64, 'Joining', 'How many can play at once. Eight is what the game is made for; more needs a strong PC.'),
  yes('ServerAllowCrossplay', 'Let console players join (crossplay)', false, 'Joining', 'Xbox and PlayStation players can join. Needs the anti-cheat on, no mods, and at most 8 players.'),
  num('ServerReservedSlots', 'Reserved slots', 0, 0, 64, 'Joining', 'Of the max players, this many are kept for players with a set permission level.', { advanced: true }),
  num('ServerReservedSlotsPermission', 'Permission level for reserved slots', 100, 0, 1000, 'Joining', 'Lower numbers are more powerful (0 is the top admin).', { advanced: true }),
  num('ServerAdminSlots', 'Extra admin slots', 0, 0, 64, 'Joining', 'This many admins can still join when the server is full.', { advanced: true }),
  num('ServerAdminSlotsPermission', 'Permission level for admin slots', 0, 0, 1000, 'Joining', 'Lower numbers are more powerful (0 is the top admin).', { advanced: true }),
  yes('IgnoreEOSSanctions', 'Ignore the online service\'s bans', false, 'Joining', 'Lets in players the game\'s online service (EOS) has sanctioned. Crossplay servers can\'t do this.', { advanced: true }),

  // World
  { key: 'GameWorld', label: 'World', type: 'enum', default: 'Navezgane', category: 'World', side: 'both', options: [
    ...BUILTIN_WORLDS.map(w => ({ value: w, label: w === 'Navezgane' ? 'Navezgane (the hand-made map)' : `${w.replace(/^Pregen(\d\d)k(\d\d)$/, 'Ready-made $1 km map no. $2')}` })),
    { value: 'RWG', label: 'A new random world (made from the seed below)' },
  ], help: 'Changing it starts a different world: the old one stays on disk. A new random world takes several minutes to make the first time.' },
  { key: 'WorldGenSeed', label: 'Random world seed', type: 'string', default: 'MyGame', category: 'World', side: 'both', help: 'Only for a new random world: the same seed and size always make the same map.' },
  { key: 'WorldGenSize', label: 'Random world size', type: 'enum', default: '6144', category: 'World', side: 'both', options: [
    { value: '6144', label: '6 km (quickest to make)' }, { value: '8192', label: '8 km' }, { value: '10240', label: '10 km (biggest officially supported)' },
  ], help: 'Only for a new random world. Bigger worlds take longer to make and more memory to run.' },
  { key: 'GameName', label: 'Save name', type: 'string', default: 'MyGame', category: 'World', side: 'server', help: 'The name of this save in the world. A new name starts a fresh game on the same map. Letters, digits, spaces and _ - . only.' },
  { key: 'GameMode', label: 'Game mode', type: 'enum', default: 'GameModeSurvival', category: 'World', side: 'server', options: [{ value: 'GameModeSurvival', label: 'Survival' }], advanced: true, help: 'The only mode the server has.' },

  // Game rules
  { key: 'SandboxCode', label: 'Game rules code (difficulty and more)', type: 'string', default: 'AAAJABJACJADJARFBNC', category: 'Game rules', side: 'both',
    help: `Since V3.0 difficulty, day length, loot, XP and blood moons are one code. Difficulties: ${DIFFICULTY_PRESETS.map(p => `${p.name} ${p.code}`).join(', ')}. For anything else: in the game, New Game, Sandbox Options, Copy code, and paste it here. Takes effect at the next start, also for an existing world.` },
  yes('BuildCreate', 'Creative mode (cheats)', false, 'Game rules', 'Everyone gets the creative menu and can fly. For building, not for a normal game.'),
  num('PlayerKillingMode', 'Player vs player', 3, 0, 3, 'Game rules', '', {
    type: 'enum', default: '3', options: [{ value: '0', label: 'No killing other players' }, { value: '1', label: 'Only allies' }, { value: '2', label: 'Only strangers' }, { value: '3', label: 'Everyone' }],
    help: 'Who players can hurt. "Everyone" is the game\'s default.',
  }),
  num('PlayerSafeZoneLevel', 'Spawn safe zone up to level', 5, 0, 300, 'Game rules', 'Players at or below this level get an enemy-free zone where they spawn.'),
  num('PlayerSafeZoneHours', 'Safe zone lasts (game hours)', 5, 0, 168, 'Game rules', 'How long that zone stays, in game time.'),
  num('BedrollDeadZoneSize', 'No-spawn area around bedrolls', 15, 0, 100, 'Game rules', 'Zombies don\'t spawn this many blocks around a bedroll.'),
  num('BedrollExpiryTime', 'Bedrolls expire after (days offline)', 45, 0, 365, 'Game rules', 'Real days a bedroll keeps working after its owner was last online.'),
  num('AllowSpawnNearFriend', 'New players can spawn near a friend', 2, 0, 2, 'Game rules', '', {
    type: 'enum', default: '2', options: [{ value: '0', label: 'No' }, { value: '1', label: 'Always' }, { value: '2', label: 'Only in the forest' }],
    help: 'Players joining for the first time can pick to start next to a friend who is playing.',
  }),
  num('CameraRestrictionMode', 'Camera', 0, 0, 2, 'Game rules', '', {
    type: 'enum', default: '0', options: [{ value: '0', label: 'First and third person' }, { value: '1', label: 'First person only' }, { value: '2', label: 'Third person only' }],
    help: 'Which views players may use.',
  }),
  num('PartySharedKillRange', 'Party shared kill range', 100, 0, 1000, 'Players', 'Party members within this many meters share kill XP and quest kills.'),
  yes('PersistentPlayerProfiles', 'Keep each player\'s character look', false, 'Players', 'On: players always join with the character they used last time here.', { advanced: true }),
  num('MaxUncoveredMapChunksPerPlayer', 'Map each player can uncover', 131072, 1, 10_000_000, 'Players', 'In map tiles of 256 m². The default (131072) is 32 km².', { advanced: true }),

  // Land claims
  num('LandClaimCount', 'Land claims per player', 5, 0, 100, 'Land claims', 'How many land claim blocks each player can place.'),
  num('LandClaimSize', 'Land claim size (blocks)', 41, 1, 200, 'Land claims', 'The protected area around a land claim block.'),
  num('LandClaimDeadZone', 'Space between claims (blocks)', 30, 0, 200, 'Land claims', 'How far apart claims of players who aren\'t friends must be.'),
  num('LandClaimExpiryTime', 'Claims expire after (days offline)', 7, 0, 365, 'Land claims', 'Real days a player can be offline before their claims stop protecting.'),
  num('LandClaimDecayMode', 'How offline claims weaken', 0, 0, 2, 'Land claims', '', {
    type: 'enum', default: '0', options: [{ value: '0', label: 'Slowly' }, { value: '1', label: 'Quickly' }, { value: '2', label: 'Not at all until they expire' }],
    help: 'How protection fades while the owner is offline.',
  }),
  num('LandClaimOnlineDurabilityModifier', 'Block strength while the owner is online', 4, 0, 100, 'Land claims', 'Blocks in a claim are this many times harder to break. 0: unbreakable.'),
  num('LandClaimOfflineDurabilityModifier', 'Block strength while the owner is offline', 4, 0, 100, 'Land claims', 'Blocks in a claim are this many times harder to break. 0: unbreakable.'),
  num('LandClaimOfflineDelay', 'Minutes before "offline" counts', 0, 0, 1440, 'Land claims', 'After logging out, how long a claim keeps its online strength.'),

  // Performance
  num('MaxSpawnedZombies', 'Zombies in the whole world at once', 64, 1, 500, 'Performance', 'Has a big effect on how hard the server works. Blood moons and sleepers go above it by themselves.'),
  num('MaxSpawnedAnimals', 'Animals in the whole world at once', 50, 1, 500, 'Performance', 'Raise it for many players spread out. Animals cost less than zombies.'),
  num('ServerMaxAllowedViewDistance', 'Furthest view distance players may use', 12, 6, 12, 'Performance', 'Lower uses much less memory on the server.'),
  num('ServerMaxWorldTransferSpeedKiBs', 'World download speed to new players (KiB/s)', 512, 1, 1300, 'Performance', 'Players download the world the first time they join. About 1300 is the most the game uses.', { advanced: true }),
  num('MaxQueuedMeshLayers', 'Queued mesh layers', 1000, 1, 100_000, 'Performance', 'Lower saves memory, chunks may appear slower.', { advanced: true }),
  num('MaxChunkAge', 'Unvisited areas reset after (game days)', -1, -1, 100_000, 'Performance', 'Areas nobody has visited, claimed or slept near go back to how they were. -1: never.', { advanced: true }),
  num('SaveDataLimit', 'Save size limit (MB)', -1, -1, 1_000_000, 'Performance', 'When reached, the game resets old areas to make room. -1: no limit.', { advanced: true }),
  yes('DynamicMeshEnabled', 'Distant buildings (dynamic mesh)', true, 'Performance', 'Shows far-away player buildings.', { advanced: true }),
  yes('DynamicMeshLandClaimOnly', 'Distant buildings only for land claims', true, 'Performance', 'Only inside land claims.', { advanced: true }),
  num('DynamicMeshLandClaimBuffer', 'Distant buildings range around claims (chunks)', 3, 0, 20, 'Performance', '', { advanced: true }),
  num('DynamicMeshMaxItemCache', 'Distant buildings worked on at once', 3, 1, 50, 'Performance', 'Higher uses more memory.', { advanced: true }),

  // Admin and the app (the app manages these)
  yes('EACEnabled', 'Anti-cheat (EasyAntiCheat)', true, 'Admin and the app', 'Keep it on unless you use mods with program code: those only load with it off (the Mods tab tells you). Console players and crossplay need it on.'),
  num('HideCommandExecutionLog', 'Hide admin commands from the log', 0, 0, 3, 'Admin and the app', '', {
    type: 'enum', default: '0', options: [{ value: '0', label: 'Show everything' }, { value: '1', label: 'Hide from the console and dashboard' }, { value: '2', label: 'Also hide from players' }, { value: '3', label: 'Hide everything' }],
    help: 'Which commands are written to the log.', advanced: true,
  }),
  num('TwitchServerPermission', 'Permission level for Twitch', 90, 0, 1000, 'Admin and the app', 'Who may use the Twitch integration on this server.', { advanced: true }),
  yes('TwitchBloodMoonAllowed', 'Twitch actions during blood moons', false, 'Admin and the app', 'Can cause lag with extra zombies.', { advanced: true }),
  yes('EnableMapRendering', 'Draw the map for the web dashboard', false, 'Admin and the app', 'Needed for the dashboard\'s map. Uses some extra CPU and disk.', { advanced: true }),
  { key: 'WebDashboardUrl', label: 'Web dashboard public address', type: 'string', default: '', category: 'Admin and the app', side: 'server', advanced: true, help: 'Only if the dashboard is reached through another address (a reverse proxy).' },
  num('TelnetFailedLoginLimit', 'Wrong admin console passwords before a block', 10, 1, 100, 'Admin and the app', 'Only matters when admin from other PCs is on.', { advanced: true }),
  num('TelnetFailedLoginsBlocktime', 'Block lasts (seconds)', 10, 1, 86_400, 'Admin and the app', '', { advanced: true }),

  // Managed by the app: shown, changed on the Server tab
  num('ServerPort', 'Game port', 26900, 1024, 65530, 'Technical', 'Set on the Server tab (Advanced). Friends need it and the next three.', { readOnly: true }),
  yes('TelnetEnabled', 'Admin console', true, 'Technical', 'The app needs it to save and stop the server safely.', { readOnly: true }),
  num('TelnetPort', 'Admin console port', 8081, 1024, 65535, 'Technical', 'Set on the Server tab (Advanced).', { readOnly: true }),
  { key: 'TelnetPassword', label: 'Admin console password', type: 'password', default: '', secret: true, readOnly: true, category: 'Technical', side: 'server', help: 'Empty means the console only listens on this PC. The app makes and keeps one only when you turn on admin from other PCs.' },
  yes('WebDashboardEnabled', 'Web dashboard', false, 'Technical', 'Turned on and off on the Server tab.', { readOnly: true }),
  num('WebDashboardPort', 'Web dashboard port', 8080, 1024, 65535, 'Technical', 'Set on the Server tab (Advanced).', { readOnly: true }),
  { key: 'UserDataFolder', label: 'Data folder', type: 'string', category: 'Technical', side: 'server', readOnly: true, advanced: true, help: 'Where this server keeps its worlds and mods. The app sets it.' },
  { key: 'AdminFileName', label: 'Admin list file', type: 'string', default: 'serveradmin.xml', category: 'Technical', side: 'server', readOnly: true, advanced: true, help: 'Inside the data folder\'s Saves folder.' },
  yes('TerminalWindowEnabled', 'Extra console window (Windows)', false, 'Technical', 'Off: the app shows the log itself.', { readOnly: true, advanced: true }),
  { key: 'ServerDisabledNetworkProtocols', label: 'Network ways turned off', type: 'string', default: 'SteamNetworking', category: 'Technical', side: 'server', advanced: true, help: 'The game\'s default turns off Steam\'s relay (SteamNetworking): players connect directly, which needs the ports forwarded. Empty it if friends can\'t reach you and you can\'t forward ports (slower).' },
]

export const SERVERCONFIG_SCHEMA: ConfigSchema = { fields: F, categories: CATEGORIES }

/** Keys the app writes before every start (from the stored server): never from a share code or the form. */
export const MANAGED_KEYS = ['ServerPort', 'TelnetEnabled', 'TelnetPort', 'TelnetPassword', 'WebDashboardEnabled', 'WebDashboardPort', 'UserDataFolder', 'AdminFileName', 'TerminalWindowEnabled'] as const

/** What's wrong with values the form is about to save, by key (rules between fields). */
export function configProblems(v: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  const name = v.GameName
  if (typeof name === 'string' && !/^[A-Za-z0-9_\-. ]{1,64}$/.test(name)) out.GameName = 'Letters, digits, spaces and _ - . only (the game makes a folder with this name).'
  const seed = v.WorldGenSeed
  if (typeof seed === 'string' && v.GameWorld === 'RWG' && !seed.trim()) out.WorldGenSeed = 'A new random world needs a seed.'
  for (const k of ['ServerName', 'ServerDescription', 'ServerPassword', 'ServerLoginConfirmationText']) {
    if (typeof v[k] === 'string' && /[<>]/.test(v[k] as string)) out[k] = "Can't have < or > in it."
  }
  if (typeof v.ServerPassword === 'string' && /\s/.test(v.ServerPassword)) out.ServerPassword = 'No spaces in the password.'
  const code = v.SandboxCode
  if (typeof code === 'string' && !/^[A-Z]*$/.test(code.trim())) out.SandboxCode = 'A game rules code is only capital letters A to Z (copy it from the game).'
  if (v.ServerAllowCrossplay === true && v.EACEnabled === false) out.ServerAllowCrossplay = 'Crossplay needs the anti-cheat on.'
  return out
}
