// Bringing an existing Knox Launcher install over: what's there, what comes over and how, and
// how to take it back out again. Pure logic (no Node, Electron or DOM): the main side
// (games/pz/main/knoxImport.ts) reads Knox's files and hands them in, then writes the plan.
//
// Ground rules:
// - Knox keeps working. Nothing in Knox's own folder is changed, moved or deleted, and the
//   import never writes into it. Knox's load-time migrations (sandbox defaults, Workshop id
//   checks) are run on the copy only.
// - References over copies. A server's world, settings files, player database and backups all
//   live in its data folder (Zomboid\Knox servers\<name>, or the shared Zomboid folder for old
//   servers): the imported server points at the same folder, so nothing is duplicated and its
//   backups show up as they are. Same for the server install and the mod backups folder, and
//   for SteamCMD when the app doesn't have its own yet.
// - Copies of the small things: server profiles (profiles.json), friends' servers
//   (play-servers.json), the learned game builds cache and the settings.
// - Idempotent: a server already here (same id, or same name and same world) isn't added twice;
//   running it again only adds what's new in Knox since.
// - Undoable: the record (knox-import.json) lists every id and setting the import added, so undo
//   removes exactly those, and puts a setting back only if nobody changed it since.

import type { HostOS } from '../../../shared/platform'
import { BRAND } from '../../../shared/brand'
import { expandDataPath, sameFolder } from './dataFolder'
import { withValidWorkshopIds } from './modCore'
import { dropOldSandboxDefaults, SANDBOX_SETTINGS_VERSION } from './profileMigrations'
import { validatePack } from './serverPack'
import { parseWebhookUrl } from '../../../shared/notify/webhook'
import type { SettingsTree } from './gameConfig'

export const KNOX_IMPORT_VERSION = 1

// Electron's userData is %APPDATA%\<package.json name> (Knox's package.json has no top-level
// productName, so it's "pz-server-manager"); "Knox Launcher" is looked at too in case a build
// ever set the product name there
export const KNOX_FOLDER_NAMES = ['pz-server-manager', 'Knox Launcher'] as const

type Env = Record<string, string | undefined>

const joinFor = (os: HostOS, ...parts: string[]) => parts.join(os === 'windows' ? '\\' : '/')

// Where Knox's settings could be. The environment, not Electron's own lookup, so a test run with
// APPDATA/HOME pointed somewhere else never sees the real one
export function knoxDataCandidates(os: HostOS, env: Env): string[] {
  if (os === 'windows') {
    const roaming = env.APPDATA || (env.USERPROFILE ? joinFor(os, env.USERPROFILE, 'AppData', 'Roaming') : '')
    return roaming ? KNOX_FOLDER_NAMES.map(n => joinFor(os, roaming, n)) : []
  }
  const home = env.HOME || ''
  const config = env.XDG_CONFIG_HOME || (home ? joinFor(os, home, '.config') : '')
  return config ? KNOX_FOLDER_NAMES.map(n => joinFor(os, config, n)) : []
}

// Knox's SteamCMD folder when its settings don't say (appSettings.ts DEFAULTS, both branches)
export function knoxDefaultSteamcmdDir(os: HostOS, env: Env): string {
  if (os === 'windows') return 'C:\\PZServerManager\\steamcmd'
  const home = env.HOME || ''
  const dataHome = env.XDG_DATA_HOME || joinFor(os, home, '.local', 'share')
  return joinFor(os, dataHome, 'knox-launcher', 'steamcmd')
}

// ── What the main side reads ──────────────────────────────────────────────────

export interface KnoxServerFacts {
  // the profile's id
  id: string
  // its data folder, expanded
  dataDir: string
  dataExists: boolean
  worldExists: boolean
  // backups the app can read (Knox's manifest format, or the old world-only ones)
  backups: number
  // backup folders it can't (a newer Knox's manifest)
  unreadableBackups: number
  // space the backups take (each one's own share, hard-linked files once)
  backupBytes: number
}

export interface KnoxSnapshot {
  // Knox's userData folder
  dir: string
  settings: Record<string, unknown> | null
  // the raw list from profiles.json (null: no file)
  profiles: unknown[] | null
  // a file that's there but can't be read, by name
  unreadable: string[]
  playServers: unknown[] | null
  gameBuilds: Record<string, unknown> | null
  servers: KnoxServerFacts[]
  steamcmdDir: string
  steamcmdFound: boolean
}

export interface HubProfileLike {
  id: string
  name: string
  serverName?: string
  worldSavePath?: string
  port?: number
  udpPort?: number
}

export interface HubSavedServer {
  id: string
  pack?: { server?: { name?: unknown; address?: unknown; port?: unknown } }
}

export interface HubState {
  profiles: HubProfileLike[]
  // games/pz/settings.json as it is on disk (only what was ever set)
  pzSettings: Record<string, unknown>
  // the app's own defaults: a setting still at its default (the app writes some by itself on
  // first start, like the server folder) counts as not set, so Knox's real one wins
  pzDefaults?: Record<string, unknown>
  core: { steamcmdDir: string; steamcmdFound: boolean; steamApiKey?: string; playitEnabled: boolean; hidePublicIp?: boolean }
  playServers: HubSavedServer[]
  gameBuilds: Record<string, unknown>
}

// ── The plan ──────────────────────────────────────────────────────────────────

export type ImportArea = 'server' | 'backups' | 'settings' | 'tools' | 'discord' | 'playit' | 'friends' | 'builds' | 'firewall' | 'autostart' | 'knox'
// add: comes over now. already: here from before (an earlier import, or the same thing made
// in the app). skip: won't come over (detail says why). stays: left with Knox on purpose
export type ItemStatus = 'add' | 'already' | 'skip' | 'stays'

export interface PlanItem {
  area: ImportArea
  // unique per plan
  key: string
  title: string
  detail?: string
  status: ItemStatus
  // a server this line belongs to (Knox's profile id)
  profileId?: string
}

export interface SettingChange { key: string; before: unknown; after: unknown }

export interface ImportPlan {
  items: PlanItem[]
  // servers to add, already in the app's format (Knox's migrations run, Discord taken out)
  profiles: Array<Record<string, unknown> & { id: string; name: string }>
  pzSettings: SettingChange[]
  core: SettingChange[]
  friends: Array<Record<string, unknown> & { id: string }>
  gameBuilds: Record<string, unknown>
  discord: Array<{ profileId: string; serverName: string; webhook: string; playerEvents: boolean }>
}

// Knox's own keys in its settings.json that are PZ's in the app (games/pz/main/appSettings.ts)
export const PZ_SETTING_KEYS = [
  'setupComplete', 'serverInstallPath', 'buildVersion', 'advancedMode', 'steamManaged', 'gameDir', 'clientDataDir',
  'role', 'modBackups', 'modBackupDir', 'serverBranches', 'askBeforeServerUpdate', 'skippedServerUpdate',
] as const

const SETTING_WORDS: Record<string, string> = {
  setupComplete: 'setup finished', serverInstallPath: 'where the server is installed', buildVersion: 'game version (B41/B42)',
  advancedMode: 'advanced mode', steamManaged: 'server kept up to date by Steam', gameDir: 'where the game is',
  clientDataDir: 'your Zomboid folder', role: 'host or player', modBackups: 'mod backups on/off', modBackupDir: 'mod backups folder',
  serverBranches: 'server beta branch', askBeforeServerUpdate: 'ask before updating the server', skippedServerUpdate: 'skipped server update',
  steamApiKey: 'Steam Web API key', playitEnabled: 'works with playit.gg', hidePublicIp: 'hide the public IP',
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const PROFILE_ID = /^[A-Za-z0-9_-]{1,64}$/

export function sanitizeServerName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_')
}

export function serverNameOf(p: { name?: unknown; serverName?: unknown }): string {
  return (typeof p.serverName === 'string' && p.serverName) || sanitizeServerName(typeof p.name === 'string' ? p.name : '')
}

export function humanSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  if (bytes > 0) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return '0 KB'
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// One Knox profile as the app keeps it, or why it can't come over
export function knoxProfileToHub(raw: unknown): { profile: Record<string, unknown> & { id: string; name: string }; webhook?: string; playerEvents: boolean; startedWithApp: boolean } | { error: string } {
  if (!isObj(raw)) return { error: "isn't a server Knox wrote" }
  if (typeof raw.id !== 'string' || !PROFILE_ID.test(raw.id) || typeof raw.name !== 'string' || !raw.name.trim()) return { error: "isn't a server Knox wrote" }
  const version = typeof raw.sandboxSettingsVersion === 'number' ? raw.sandboxSettingsVersion : 1
  if (version > SANDBOX_SETTINGS_VERSION) return { error: 'was saved by a newer Knox Launcher than this app knows. Update the app, then try again.' }
  const p: Record<string, unknown> = JSON.parse(JSON.stringify(raw))
  // what Knox's loadProfiles does on every read (here on the copy only, Knox's file stays as it is)
  if (Array.isArray(p.mods)) p.mods = withValidWorkshopIds(p.mods as Array<{ workshopId?: unknown }>)
  else p.mods = []
  if (version < SANDBOX_SETTINGS_VERSION) {
    p.sandboxSettings = dropOldSandboxDefaults((isObj(p.sandboxSettings) ? p.sandboxSettings : {}) as SettingsTree)
    p.sandboxSettingsVersion = SANDBOX_SETTINGS_VERSION
  }
  if (!isObj(p.iniSettings)) p.iniSettings = {}
  if (!isObj(p.sandboxSettings)) p.sandboxSettings = {}
  // older profiles never stored it: lock it to the name the world was made under, as Knox does on save
  p.serverName = serverNameOf(raw)
  const webhook = typeof p.discordWebhook === 'string' && p.discordWebhook.trim() ? p.discordWebhook.trim() : undefined
  const playerEvents = p.discordPlayerEvents === true
  delete p.discordWebhook
  delete p.discordPlayerEvents
  // both apps starting the same server at login would fight over it
  const startedWithApp = p.startWithApp === true
  p.startWithApp = false
  return { profile: p as Record<string, unknown> & { id: string; name: string }, ...(webhook ? { webhook } : {}), playerEvents, startedWithApp }
}

const friendKey = (s: { pack?: { server?: { name?: unknown; address?: unknown; port?: unknown } } }) =>
  JSON.stringify([s.pack?.server?.name, s.pack?.server?.address, s.pack?.server?.port])

export interface PlanOptions {
  os: HostOS
  env: Env
}

export function planImport(knox: KnoxSnapshot, hub: HubState, opts: PlanOptions): ImportPlan {
  const { os, env } = opts
  const items: PlanItem[] = []
  const plan: ImportPlan = { items, profiles: [], pzSettings: [], core: [], friends: [], gameBuilds: {}, discord: [] }
  const dataOf = (worldSavePath: unknown) => expandDataPath(typeof worldSavePath === 'string' ? worldSavePath : undefined, env, os)

  for (const f of knox.unreadable) {
    items.push({ area: 'knox', key: `unreadable:${f}`, status: 'skip', title: `Knox's ${f}`, detail: "It couldn't be read (damaged or half written), so what's in it stays with Knox." })
  }

  // ── servers ──
  const taken = [...hub.profiles]
  const autostarted: string[] = []
  for (const raw of knox.profiles || []) {
    const name = isObj(raw) && typeof raw.name === 'string' ? raw.name : 'A server'
    const r = knoxProfileToHub(raw)
    if ('error' in r) {
      const id = isObj(raw) && typeof raw.id === 'string' && PROFILE_ID.test(raw.id) ? raw.id : undefined
      items.push({ area: 'server', key: id ? `server:${id}` : `server:bad:${items.length}`, ...(id ? { profileId: id } : {}), status: 'skip', title: name, detail: `This server ${r.error}` })
      continue
    }
    const p = r.profile
    const facts = knox.servers.find(s => s.id === p.id)
    const sName = serverNameOf(p)
    const dataDir = dataOf(p.worldSavePath)
    const sameId = hub.profiles.find(h => h.id === p.id)
    const sameWorld = taken.find(h => h.id !== p.id && serverNameOf(h).toLowerCase() === sName.toLowerCase() && sameFolder(dataOf(h.worldSavePath), dataDir, os))
    const sameName = taken.find(h => h.id !== p.id && serverNameOf(h).toLowerCase() === sName.toLowerCase())
    const key = `server:${p.id}`
    if (sameId) {
      items.push({ area: 'server', key, profileId: p.id, status: 'already', title: p.name, detail: `Already in ${BRAND.name}.` })
      continue
    }
    if (sameWorld) {
      items.push({ area: 'server', key, profileId: p.id, status: 'already', title: p.name, detail: `${BRAND.name} already has this server ("${sameWorld.name}", same world).` })
      continue
    }
    if (sameName) {
      items.push({ area: 'server', key, profileId: p.id, status: 'skip', title: p.name, detail: `${BRAND.name} already has a different server called "${sameName.name}" (${sName}). Two servers with one name would get each other's console and world.` })
      continue
    }
    const port = typeof p.port === 'number' ? p.port : undefined
    const clash = port !== undefined ? taken.find(h => h.port === port || (h.udpPort ?? (h.port ?? -9) + 1) === port) : undefined
    const notes: string[] = []
    notes.push(facts?.worldExists ? `Its world stays where it is; ${BRAND.name} uses the same folder.` : "Its world isn't there yet (never started, or moved): it starts a new one in the same folder.")
    if (clash) notes.push(`Uses the same port as "${clash.name}", so run only one of them at a time.`)
    if (r.startedWithApp) autostarted.push(p.name)
    items.push({ area: 'server', key, profileId: p.id, status: 'add', title: p.name, detail: notes.join(' ') })
    plan.profiles.push(p)
    taken.push({ id: p.id, name: p.name, serverName: sName, worldSavePath: typeof p.worldSavePath === 'string' ? p.worldSavePath : undefined, port, udpPort: typeof p.udpPort === 'number' ? p.udpPort : undefined })

    // its backups: referenced where they are, in the server's data folder
    if (facts && (facts.backups || facts.unreadableBackups)) {
      const parts = [`${plural(facts.backups, 'backup')} (${humanSize(facts.backupBytes)}) ${facts.backups === 1 ? 'stays where it is and shows' : 'stay where they are and show'} up in ${BRAND.name}. Nothing is copied.`]
      if (facts.unreadableBackups) parts.push(`${plural(facts.unreadableBackups, 'backup')} made by a newer Knox can't be read here; they stay on disk.`)
      items.push({ area: 'backups', key: `backups:${p.id}`, profileId: p.id, status: 'add', title: `Backups of ${p.name}`, detail: parts.join(' ') })
    }

    if (r.webhook) {
      const ok = !!parseWebhookUrl(r.webhook)
      items.push({
        area: 'discord', key: `discord:${p.id}`, profileId: p.id, status: ok ? 'add' : 'skip', title: `Discord alerts for ${p.name}`,
        detail: ok
          ? `Same channel, same messages${r.playerEvents ? ', joins and leaves too' : ''}. The link is kept encrypted.`
          : "Knox's link isn't a Discord webhook link, so Knox never posted to it either. Paste a new one in Settings > Alerts.",
      })
      if (ok) plan.discord.push({ profileId: p.id, serverName: p.name, webhook: r.webhook, playerEvents: r.playerEvents })
    }
  }
  if (autostarted.length) {
    items.push({ area: 'autostart', key: 'autostart', status: 'stays', title: 'Start when the app opens',
      detail: `${autostarted.join(', ')} keep${autostarted.length === 1 ? 's' : ''} starting with Knox Launcher, not ${BRAND.name}, so the server never starts twice. Switch it over in the server's settings when you move to ${BRAND.name}.` })
  }

  // ── settings ──
  const ks = knox.settings || {}
  const taking: string[] = []
  const keeping: string[] = []
  for (const k of PZ_SETTING_KEYS) {
    if (!(k in ks) || ks[k] === undefined || ks[k] === null) continue
    const have = hub.pzSettings[k]
    if (same(have, ks[k])) continue
    const unset = have === undefined || (k === 'setupComplete' && have === false) || (k !== 'setupComplete' && hub.pzDefaults?.[k] !== undefined && same(have, hub.pzDefaults[k]))
    if (unset) { plan.pzSettings.push({ key: k, before: have, after: ks[k] }); taking.push(SETTING_WORDS[k] || k) }
    else if (!same(have, ks[k])) keeping.push(SETTING_WORDS[k] || k)
  }
  if (typeof ks.steamApiKey === 'string' && ks.steamApiKey.trim() && !hub.core.steamApiKey) {
    plan.core.push({ key: 'steamApiKey', before: hub.core.steamApiKey, after: ks.steamApiKey.trim() })
    taking.push(SETTING_WORDS.steamApiKey)
  }
  if (ks.hidePublicIp === true && hub.core.hidePublicIp === undefined) {
    plan.core.push({ key: 'hidePublicIp', before: undefined, after: true })
    taking.push(SETTING_WORDS.hidePublicIp)
  }
  if (taking.length || keeping.length) {
    items.push({
      area: 'settings', key: 'settings', status: taking.length ? 'add' : 'already', title: 'Settings',
      detail: [taking.length ? `Brings over: ${taking.join(', ')}.` : '', keeping.length ? `Keeps ${BRAND.name}'s own: ${keeping.join(', ')}.` : ''].filter(Boolean).join(' '),
    })
  }

  // ── SteamCMD: referenced, never copied ──
  if (knox.steamcmdFound) {
    if (!hub.core.steamcmdFound) {
      plan.core.push({ key: 'steamcmdDir', before: hub.core.steamcmdDir, after: knox.steamcmdDir })
      items.push({ area: 'tools', key: 'tools', status: 'add', title: 'Download tool (SteamCMD)', detail: `${BRAND.name} uses Knox's copy where it is, so nothing downloads again.` })
    } else if (sameFolder(hub.core.steamcmdDir, knox.steamcmdDir, os)) {
      items.push({ area: 'tools', key: 'tools', status: 'already', title: 'Download tool (SteamCMD)', detail: `${BRAND.name} already uses Knox's copy.` })
    } else {
      items.push({ area: 'tools', key: 'tools', status: 'stays', title: 'Download tool (SteamCMD)', detail: `${BRAND.name} has its own copy already, so it keeps using that one.` })
    }
  }

  // ── playit.gg ──
  const addresses = plan.profiles.filter(p => typeof p.playitAddress === 'string' && p.playitAddress).length
  if (ks.playitEnabled === true || addresses) {
    const turnOn = ks.playitEnabled === true && !hub.core.playitEnabled
    if (turnOn) plan.core.push({ key: 'playitEnabled', before: hub.core.playitEnabled, after: true })
    items.push({
      area: 'playit', key: 'playit', status: turnOn || addresses ? 'add' : 'already', title: 'playit.gg',
      detail: [ks.playitEnabled === true ? (turnOn ? '"Works with playit.gg" turns on.' : '"Works with playit.gg" is on already.') : '', addresses ? `The playit address of ${plural(addresses, 'server')} comes along.` : ''].filter(Boolean).join(' '),
    })
  }

  // ── friends' servers (Play) ──
  if (knox.playServers?.length) {
    const have = new Set(hub.playServers.map(friendKey))
    const ids = new Set(hub.playServers.map(s => s.id))
    let added = 0, already = 0, bad = 0
    for (const s of knox.playServers) {
      if (!isObj(s) || typeof s.id !== 'string' || !PROFILE_ID.test(s.id) || validatePack(s.pack).length) { bad++; continue }
      const k = friendKey(s as unknown as HubSavedServer)
      if (have.has(k)) { already++; continue }
      have.add(k)
      // Knox's ids are UUIDs; one that's taken (it can't really be) is left for the main side to renumber
      plan.friends.push({ ...(JSON.parse(JSON.stringify(s)) as Record<string, unknown>), id: s.id, ...(ids.has(s.id) ? { renumber: true } : {}) })
      added++
    }
    items.push({
      area: 'friends', key: 'friends', status: added ? 'add' : bad && !already ? 'skip' : 'already', title: "Friends' servers (Play)",
      detail: [added ? `${plural(added, 'server')} you joined with Knox.` : '', already ? `${already} already here.` : '', bad ? `${bad} couldn't be read.` : ''].filter(Boolean).join(' '),
    })
  }

  // ── what Knox learned about game builds (a cache) ──
  if (knox.gameBuilds) {
    for (const [k, v] of Object.entries(knox.gameBuilds)) {
      if (/^\d{1,12}$/.test(k) && isObj(v) && !(k in hub.gameBuilds)) plan.gameBuilds[k] = v
    }
    const n = Object.keys(plan.gameBuilds).length
    if (n) items.push({ area: 'builds', key: 'builds', status: 'add', title: 'Game versions Knox recognised', detail: `${plural(n, 'server build')}, so backups and rollbacks can name them.` })
  }

  // ── left with Knox on purpose ──
  if (os === 'windows' && plan.profiles.length) {
    items.push({ area: 'firewall', key: 'firewall', status: 'stays', title: 'Firewall rule',
      detail: `Knox's rule stays and keeps letting friends in. ${BRAND.name} keeps a rule of its own: add it from the server's page when it asks (one Windows prompt).` })
  }
  items.push({ area: 'knox', key: 'knox', status: 'stays', title: 'Knox Launcher itself',
    detail: "Nothing in Knox's folder is changed, moved or deleted, so Knox keeps working. Run each server from one app at a time." })
  return plan
}

// What the preview and the report count
export function planCounts(items: PlanItem[]): Record<ItemStatus, number> {
  const out: Record<ItemStatus, number> = { add: 0, already: 0, skip: 0, stays: 0 }
  for (const i of items) out[i.status]++
  return out
}

// "2 servers, 14 backups, settings and Discord alerts"
export function offerSummary(items: PlanItem[]): string {
  const add = items.filter(i => i.status === 'add')
  const servers = add.filter(i => i.area === 'server').length
  const backups = add.filter(i => i.area === 'backups').reduce((n, i) => n + (Number(/^(\d+) backup/.exec(i.detail || '')?.[1]) || 0), 0)
  const parts: string[] = []
  if (servers) parts.push(plural(servers, 'server'))
  if (backups) parts.push(plural(backups, 'backup'))
  if (add.some(i => i.area === 'settings' || i.area === 'tools' || i.area === 'playit')) parts.push('settings')
  if (add.some(i => i.area === 'discord')) parts.push('Discord alerts')
  if (add.some(i => i.area === 'friends')) parts.push("friends' servers")
  if (!parts.length) return ''
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

// ── The record, for undo ──────────────────────────────────────────────────────

export interface ImportRecord {
  version: number
  // first and latest run
  at: string
  lastAt: string
  source: string
  profileIds: string[]
  friendIds: string[]
  gameBuildKeys: string[]
  pzSettings: SettingChange[]
  core: SettingChange[]
  webhookTargetIds: string[]
}

export function emptyRecord(source: string, now: string): ImportRecord {
  return { version: KNOX_IMPORT_VERSION, at: now, lastAt: now, source, profileIds: [], friendIds: [], gameBuildKeys: [], pzSettings: [], core: [], webhookTargetIds: [] }
}

export function parseRecord(raw: unknown): ImportRecord | null {
  if (!isObj(raw) || typeof raw.version !== 'number' || raw.version > KNOX_IMPORT_VERSION || typeof raw.source !== 'string') return null
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const changes = (v: unknown): SettingChange[] => (Array.isArray(v) ? v.filter(isObj).filter(c => typeof c.key === 'string').map(c => ({ key: c.key as string, before: c.before, after: c.after })) : [])
  const at = typeof raw.at === 'string' ? raw.at : new Date(0).toISOString()
  return {
    version: raw.version, at, lastAt: typeof raw.lastAt === 'string' ? raw.lastAt : at, source: raw.source,
    profileIds: strs(raw.profileIds), friendIds: strs(raw.friendIds), gameBuildKeys: strs(raw.gameBuildKeys),
    pzSettings: changes(raw.pzSettings), core: changes(raw.core), webhookTargetIds: strs(raw.webhookTargetIds),
  }
}

// A second run adds to the first: the earliest "before" of a setting is the one undo goes back to
export function mergeRecord(prev: ImportRecord | null, add: Omit<ImportRecord, 'version' | 'at' | 'lastAt' | 'source'>, source: string, now: string): ImportRecord {
  const base = prev || emptyRecord(source, now)
  const uniq = (a: string[], b: string[]) => [...new Set([...a, ...b])]
  const changes = (a: SettingChange[], b: SettingChange[]) => {
    const out = [...a]
    for (const c of b) {
      const i = out.findIndex(x => x.key === c.key)
      if (i === -1) out.push(c)
      else out[i] = { key: c.key, before: out[i].before, after: c.after }
    }
    return out
  }
  return {
    version: KNOX_IMPORT_VERSION, at: base.at, lastAt: now, source,
    profileIds: uniq(base.profileIds, add.profileIds), friendIds: uniq(base.friendIds, add.friendIds),
    gameBuildKeys: uniq(base.gameBuildKeys, add.gameBuildKeys), pzSettings: changes(base.pzSettings, add.pzSettings),
    core: changes(base.core, add.core), webhookTargetIds: uniq(base.webhookTargetIds, add.webhookTargetIds),
  }
}

// Undo puts a setting back only if it still has the value the import gave it (a change made
// since is the user's, and stays)
export function settingsToRevert(changes: SettingChange[], current: Record<string, unknown>): { revert: SettingChange[]; kept: string[] } {
  const revert: SettingChange[] = []
  const kept: string[] = []
  for (const c of changes) {
    if (same(current[c.key], c.after)) revert.push(c)
    else kept.push(SETTING_WORDS[c.key] || c.key)
  }
  return { revert, kept }
}

export const settingWords = (key: string) => SETTING_WORDS[key] || key
