// A Don't Starve Together "cluster" (one server for friends) as files:
//
//   <root>/DoNotStarveTogether/<cluster>/cluster.ini        the whole server: name, password,
//                                                           players, PvP, online or home only,
//                                                           how the two shards find each other
//   .../<cluster>/cluster_token.txt                         Klei's server token (online only;
//                                                           written by the app before a start,
//                                                           removed after it stops)
//   .../<cluster>/Master/server.ini                         the surface shard's ports
//   .../<cluster>/Caves/server.ini                          the caves shard's ports
//   .../<cluster>/<shard>/worldgenoverride.lua              how a new world is made
//   .../<cluster>/<shard>/modoverrides.lua                  which mods are on
//   .../<cluster>/adminlist.txt, blocklist.txt, whitelist.txt
//
// The app writes the files for a new server from a few plain choices, and before every start
// puts back the values it manages (ports, online/home, the shard link), keeping everything
// else a person changed. Keys are read as "SECTION.key" (the core ini codec).

import type { ConfigField, ConfigSchema } from '../../../shared/config/schema'
import { updateIni, parseIni } from '../../../shared/config/formats/ini'
import { AVOID_PORTS, DEFAULT_PORTS, LAN_PORT_RANGE } from './constants'

export type Access = 'internet' | 'home'

export interface ClusterPorts {
  master: number
  caves: number
  shard: number
  steamMaster: number
  steamCaves: number
  authMaster: number
  authCaves: number
}

export interface NewClusterInput {
  name: string
  description?: string
  password?: string
  maxPlayers: number
  pvp: boolean
  caves: boolean
  access: Access
  pauseWhenEmpty?: boolean
}

export const GAME_MODES = [
  { value: 'survival', label: 'Survival' },
  { value: 'endless', label: 'Endless (old setting: use the world style instead)' },
  { value: 'wilderness', label: 'Wilderness (old setting: use the world style instead)' },
]

const lines = (...l: string[]) => `${l.join('\n')}\n`

const clean = (s: string, max: number) => s.replace(/[\r\n]+/g, ' ').trim().slice(0, max)

export function newClusterIni(i: NewClusterInput, ports: ClusterPorts, clusterKey: string): string {
  return lines(
    '[GAMEPLAY]',
    'game_mode = survival',
    `max_players = ${Math.max(1, Math.min(64, Math.trunc(i.maxPlayers)))}`,
    `pvp = ${i.pvp ? 'true' : 'false'}`,
    `pause_when_empty = ${i.pauseWhenEmpty === false ? 'false' : 'true'}`,
    'vote_enabled = true',
    '',
    '[NETWORK]',
    `cluster_name = ${clean(i.name, 80)}`,
    `cluster_description = ${clean(i.description || '', 200)}`,
    `cluster_password = ${clean(i.password || '', 64)}`,
    'cluster_language = en',
    `offline_cluster = ${i.access === 'home' ? 'true' : 'false'}`,
    `lan_only_cluster = ${i.access === 'home' ? 'true' : 'false'}`,
    'tick_rate = 15',
    'whitelist_slots = 0',
    'autosaver_enabled = true',
    '',
    '[MISC]',
    'console_enabled = true',
    'max_snapshots = 6',
    '',
    '[SHARD]',
    `shard_enabled = ${i.caves ? 'true' : 'false'}`,
    'bind_ip = 127.0.0.1',
    'master_ip = 127.0.0.1',
    `master_port = ${ports.shard}`,
    `cluster_key = ${clusterKey}`,
  )
}

export function newServerIni(shard: 'master' | 'caves', ports: ClusterPorts): string {
  const master = shard === 'master'
  return lines(
    '[NETWORK]',
    `server_port = ${master ? ports.master : ports.caves}`,
    '',
    '[SHARD]',
    `is_master = ${master ? 'true' : 'false'}`,
    ...(master ? [] : ['name = Caves']),
    '',
    '[STEAM]',
    `master_server_port = ${master ? ports.steamMaster : ports.steamCaves}`,
    `authentication_port = ${master ? ports.authMaster : ports.authCaves}`,
    '',
    '[ACCOUNT]',
    'encode_user_path = true',
  )
}

// The values the app manages, put back before every start (a person's other edits stay)
export function managedClusterValues(o: { access: Access; caves: boolean; ports: ClusterPorts; clusterKey: string }): Record<string, string> {
  return {
    'NETWORK.offline_cluster': o.access === 'home' ? 'true' : 'false',
    'NETWORK.lan_only_cluster': o.access === 'home' ? 'true' : 'false',
    'MISC.console_enabled': 'true',
    'SHARD.shard_enabled': o.caves ? 'true' : 'false',
    'SHARD.bind_ip': '127.0.0.1',
    'SHARD.master_ip': '127.0.0.1',
    'SHARD.master_port': String(o.ports.shard),
    'SHARD.cluster_key': o.clusterKey,
  }
}

export function managedServerValues(shard: 'master' | 'caves', ports: ClusterPorts): Record<string, string> {
  const master = shard === 'master'
  return {
    'NETWORK.server_port': String(master ? ports.master : ports.caves),
    'SHARD.is_master': master ? 'true' : 'false',
    ...(master ? {} : { 'SHARD.name': 'Caves' }),
    'STEAM.master_server_port': String(master ? ports.steamMaster : ports.steamCaves),
    'STEAM.authentication_port': String(master ? ports.authMaster : ports.authCaves),
  }
}

// only what differs, so an unchanged file isn't rewritten
export function applyManaged(text: string, values: Record<string, string>): { text: string; changed: string[] } {
  const now = parseIni(text).values
  const changes = Object.fromEntries(Object.entries(values).filter(([k, v]) => (now[k] ?? '').trim() !== v))
  if (!Object.keys(changes).length) return { text, changed: [] }
  return { text: updateIni(text, changes), changed: Object.keys(changes) }
}

// Ports for a new server next to the others: each server takes the next free pair (LAN-only
// servers must stay within 10998-11018), never the ports other apps are known to use
export function nextPorts(taken: ClusterPorts[]): ClusterPorts {
  const used = new Set(taken.flatMap(p => Object.values(p)))
  for (let k = 0; k < 10; k++) {
    const p: ClusterPorts = {
      master: DEFAULT_PORTS.master + 2 * k,
      caves: DEFAULT_PORTS.caves + 2 * k,
      shard: DEFAULT_PORTS.shard + k,
      steamMaster: DEFAULT_PORTS.steamMaster + 2 * k,
      steamCaves: DEFAULT_PORTS.steamCaves + 2 * k,
      authMaster: DEFAULT_PORTS.authMaster + 2 * k,
      authCaves: DEFAULT_PORTS.authCaves + 2 * k,
    }
    if (Object.values(p).some(x => used.has(x) || AVOID_PORTS.includes(x))) continue
    return p
  }
  throw new Error('All the usual ports are taken by your other servers. Remove one first.')
}

export function portProblems(p: ClusterPorts, access: Access, caves: boolean): string[] {
  const out: string[] = []
  const list = caves ? Object.entries(p) : Object.entries(p).filter(([k]) => !['caves', 'steamCaves', 'authCaves'].includes(k))
  for (const [k, v] of list) if (!Number.isInteger(v) || v < 1024 || v > 65535) out.push(`Port ${v} (${k}) has to be between 1024 and 65535.`)
  const vals = list.map(([, v]) => v)
  if (new Set(vals).size !== vals.length) out.push('Two of the server\'s ports are the same.')
  if (access === 'home') for (const v of caves ? [p.master, p.caves] : [p.master]) if (v < LAN_PORT_RANGE[0] || v > LAN_PORT_RANGE[1]) out.push(`A home-network server's game port has to be between ${LAN_PORT_RANGE[0]} and ${LAN_PORT_RANGE[1]} (${v} isn't).`)
  return out
}

// ── Configs tab: the form for cluster.ini and each shard's server.ini ──

const f = (key: string, label: string, type: ConfigField['type'], o: Partial<ConfigField> = {}): ConfigField => ({ key, label, type, side: 'server', ...o })

export const CLUSTER_SCHEMA: ConfigSchema = {
  categories: ['Your server', 'Players', 'Saving', 'Steam group', 'Managed by the app'],
  fields: [
    f('NETWORK.cluster_name', 'Server name', 'string', { category: 'Your server', help: 'What friends see in the server list.' }),
    f('NETWORK.cluster_description', 'Description', 'string', { category: 'Your server', default: '' }),
    f('NETWORK.cluster_password', 'Join password', 'password', { category: 'Your server', default: '', help: 'Empty: anyone who finds it can join.' }),
    f('GAMEPLAY.game_mode', 'Game mode', 'enum', { category: 'Your server', options: GAME_MODES, default: 'survival', help: 'Leave it on Survival: Endless, Wilderness and the rest are world styles now (World settings).' }),
    f('GAMEPLAY.pvp', 'Players can hurt each other (PvP)', 'bool', { category: 'Players', default: false }),
    f('GAMEPLAY.max_players', 'Max players', 'int', { category: 'Players', min: 1, max: 64, default: 6, help: 'Up to 64. Six to eight is comfortable on most PCs.' }),
    f('GAMEPLAY.pause_when_empty', 'Pause when nobody is on', 'bool', { category: 'Players', default: true, help: 'Days don\'t pass while the server is empty.' }),
    f('GAMEPLAY.vote_enabled', 'Players can vote (kick, roll back, restart)', 'bool', { category: 'Players', default: true }),
    f('NETWORK.whitelist_slots', 'Reserved slots', 'int', { category: 'Players', min: 0, max: 64, default: 0, advanced: true, help: 'Places kept free for the people in whitelist.txt.' }),
    f('NETWORK.cluster_language', 'Language', 'string', { category: 'Players', default: 'en', advanced: true }),
    f('NETWORK.tick_rate', 'Updates per second', 'int', { category: 'Players', min: 15, max: 60, default: 15, advanced: true, help: 'Klei recommends 15. Higher needs a fast connection; use 15, 20, 30 or 60.' }),
    f('NETWORK.connection_timeout', 'Connection timeout (ms)', 'int', { category: 'Players', min: 1000, max: 120000, default: 8000, advanced: true }),
    f('NETWORK.autosaver_enabled', 'Save every day', 'bool', { category: 'Saving', default: true, help: 'The game saves at the start of each in-game day.' }),
    f('MISC.max_snapshots', 'Saves kept for rolling back', 'int', { category: 'Saving', min: 1, max: 50, default: 6, help: 'How many days back "Roll back" can go.' }),
    f('STEAM.steam_group_id', 'Steam group id', 'string', { category: 'Steam group', default: '', advanced: true }),
    f('STEAM.steam_group_only', 'Only members of the Steam group can join', 'bool', { category: 'Steam group', default: false, advanced: true }),
    f('STEAM.steam_group_admins', 'Steam group officers are admins', 'bool', { category: 'Steam group', default: false, advanced: true }),
    f('NETWORK.offline_cluster', 'Offline (home network only)', 'bool', { category: 'Managed by the app', readOnly: true, help: 'Set on the Server tab ("Who can join").' }),
    f('NETWORK.lan_only_cluster', 'Home network only', 'bool', { category: 'Managed by the app', readOnly: true }),
    f('MISC.console_enabled', 'Console', 'bool', { category: 'Managed by the app', readOnly: true, help: 'The app types save and stop commands into it.' }),
    f('SHARD.shard_enabled', 'Caves on', 'bool', { category: 'Managed by the app', readOnly: true, help: 'Set on the Server tab.' }),
    f('SHARD.master_port', 'Port between the two worlds', 'int', { category: 'Managed by the app', readOnly: true, advanced: true }),
    f('SHARD.bind_ip', 'Shard address', 'string', { category: 'Managed by the app', readOnly: true, advanced: true }),
    f('SHARD.master_ip', 'Surface world address', 'string', { category: 'Managed by the app', readOnly: true, advanced: true }),
    f('SHARD.cluster_key', 'Key between the two worlds', 'password', { category: 'Managed by the app', readOnly: true, secret: true, advanced: true }),
  ],
}

export const SERVER_INI_SCHEMA: ConfigSchema = {
  categories: ['Ports (set on the Server tab)', 'Advanced'],
  fields: [
    f('NETWORK.server_port', 'Game port (UDP)', 'int', { category: 'Ports (set on the Server tab)', readOnly: true }),
    f('STEAM.master_server_port', 'Steam port', 'int', { category: 'Ports (set on the Server tab)', readOnly: true }),
    f('STEAM.authentication_port', 'Steam sign-in port', 'int', { category: 'Ports (set on the Server tab)', readOnly: true }),
    f('SHARD.is_master', 'Surface world', 'bool', { category: 'Advanced', readOnly: true }),
    f('SHARD.name', 'Shard name', 'string', { category: 'Advanced', readOnly: true, advanced: true }),
    f('SHARD.id', 'Shard id', 'string', { category: 'Advanced', readOnly: true, advanced: true }),
    f('ACCOUNT.encode_user_path', 'Player folders by id', 'bool', { category: 'Advanced', default: true, advanced: true }),
  ],
}

// The plain facts the Server tab shows, from cluster.ini
export interface ClusterFacts {
  name: string
  hasPassword: boolean
  maxPlayers: number
  pvp: boolean
  gameMode: string
}

export function clusterFacts(text: string): ClusterFacts {
  const v = parseIni(text).values
  const b = (k: string, d: boolean) => (v[k] === undefined ? d : /^true$/i.test(v[k].trim()))
  const n = Number(v['GAMEPLAY.max_players'])
  return {
    name: (v['NETWORK.cluster_name'] || '').trim(),
    hasPassword: !!(v['NETWORK.cluster_password'] || '').trim(),
    maxPlayers: Number.isInteger(n) && n > 0 ? n : 16,
    pvp: b('GAMEPLAY.pvp', false),
    gameMode: (v['GAMEPLAY.game_mode'] || 'survival').trim(),
  }
}

// rules between fields, by key (only for the keys being changed)
export function clusterIssues(values: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  const name = values['NETWORK.cluster_name']
  if (typeof name === 'string' && !name.trim()) out['NETWORK.cluster_name'] = 'Give it a name.'
  const pw = values['NETWORK.cluster_password']
  if (typeof pw === 'string' && pw.length > 64) out['NETWORK.cluster_password'] = 'At most 64 characters.'
  const tick = values['NETWORK.tick_rate']
  if (typeof tick === 'number' && 60 % tick !== 0) out['NETWORK.tick_rate'] = 'Use 15, 20, 30 or 60 (it has to divide 60).'
  return out
}
