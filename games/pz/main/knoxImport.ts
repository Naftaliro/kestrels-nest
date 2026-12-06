// Bringing an existing Knox Launcher install over (the rules are in ../shared/knoxImport.ts).
// This side reads Knox's folder (never writes to it), runs the plan into the app's own files,
// keeps the record for undo in <game data>/knox-import.json, and answers the window over
// game:pz:knox:* (scan, import with progress, undo, dismiss).

import { join } from 'path'
import { existsSync, readFileSync, readdirSync, writeFileSync, renameSync, rmSync, mkdirSync } from 'fs'
import { randomUUID } from 'crypto'
import type { HostOS } from '../../../shared/platform'
import { BRAND } from '../../../shared/brand'
import {
  knoxDataCandidates, knoxDefaultSteamcmdDir, planImport, parseRecord, mergeRecord, settingsToRevert, settingWords, serverNameOf,
  type KnoxSnapshot, type KnoxServerFacts, type HubState, type ImportPlan, type ImportRecord, type PlanItem,
} from '../shared/knoxImport'
import { expandDataPath } from '../shared/dataFolder'
import { isBackupId } from '../shared/backups'
import { listBackups } from './backupStore'
import { listProfiles, addImportedProfiles, removeProfilesById, type ServerProfile } from './profileManager'
import { loadOwnSettings, saveSettings, removeOwnSettings, DEFAULTS as PZ_DEFAULTS, type AppSettings } from './appSettings'
import { savedServers, addSavedServers, removeSavedServers, type SavedServer } from './client'
import { learnedBuilds, addLearnedBuilds, forgetLearnedBuilds } from './gameBuilds'
import { loadCoreSettings, saveCoreSettings, removeCoreSettings, type CoreSettings } from '../../../core/main/settings'
import { settings as notifySettings, importLegacyDiscord, removeWebhookTargets } from '../../../core/main/notify/state'
import { gameDataDir } from '../../../core/main/paths'
import type { BuildFacts } from '../shared/gameVersion'
import { errorText } from '../../../shared/errorText'

type Env = Record<string, string | undefined>

export interface KnoxEnv {
  os: HostOS
  env: Env
}

const STEAMCMD_EXE: Record<HostOS, string> = { windows: 'steamcmd.exe', linux: 'steamcmd.sh' }

function readJson(path: string): { value?: unknown; broken?: boolean } {
  if (!existsSync(path)) return {}
  try { return { value: JSON.parse(readFileSync(path, 'utf-8')) } } catch { return { broken: true } }
}

// Knox's userData: the first candidate with its settings or servers in it
export function findKnox({ os, env }: KnoxEnv): string | null {
  for (const dir of knoxDataCandidates(os, env)) {
    if (existsSync(join(dir, 'profiles.json')) || existsSync(join(dir, 'settings.json'))) return dir
  }
  return null
}

async function serverFacts(raw: unknown, { os, env }: KnoxEnv): Promise<KnoxServerFacts | null> {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as { id?: unknown; worldSavePath?: unknown; name?: unknown; serverName?: unknown }
  if (typeof p.id !== 'string') return null
  const serverName = serverNameOf(p)
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(serverName)) return null
  const dataDir = expandDataPath(typeof p.worldSavePath === 'string' ? p.worldSavePath : undefined, env, os)
  const files = { dataDir, serverName }
  const backups = await listBackups(files).catch(() => [])
  let folders = 0
  try { folders = readdirSync(join(dataDir, 'pzm-backups', serverName), { withFileTypes: true }).filter(e => e.isDirectory() && isBackupId(e.name)).length } catch { /* none */ }
  return {
    id: p.id, dataDir,
    dataExists: existsSync(dataDir),
    worldExists: existsSync(join(dataDir, 'Saves', 'Multiplayer', serverName)),
    backups: backups.length,
    unreadableBackups: Math.max(0, folders - backups.length),
    // each backup's own share: the rest is hard links to the one before
    backupBytes: backups.reduce((n, b) => n + (b.legacy ? b.sizeBytes : b.newBytes || 0), 0),
  }
}

// Everything the plan needs from Knox's side. Reads only
export async function readKnox(dir: string, ke: KnoxEnv): Promise<KnoxSnapshot> {
  const unreadable: string[] = []
  const read = (name: string) => {
    const r = readJson(join(dir, name))
    if (r.broken) unreadable.push(name)
    return r.value
  }
  const settingsRaw = read('settings.json')
  const settings = settingsRaw && typeof settingsRaw === 'object' && !Array.isArray(settingsRaw) ? settingsRaw as Record<string, unknown> : null
  const profilesRaw = read('profiles.json')
  const profiles = Array.isArray(profilesRaw) ? profilesRaw : null
  if (profilesRaw !== undefined && !profiles && !unreadable.includes('profiles.json')) unreadable.push('profiles.json')
  const play = read('play-servers.json')
  const builds = read('game-builds.json')
  const servers = (await Promise.all((profiles || []).map(p => serverFacts(p, ke)))).filter((x): x is KnoxServerFacts => !!x)
  const steamcmdDir = typeof settings?.steamcmdDir === 'string' && settings.steamcmdDir.trim() ? settings.steamcmdDir : knoxDefaultSteamcmdDir(ke.os, ke.env)
  return {
    dir, settings, profiles, unreadable,
    playServers: Array.isArray(play) ? play : null,
    gameBuilds: builds && typeof builds === 'object' && !Array.isArray(builds) ? builds as Record<string, unknown> : null,
    servers, steamcmdDir,
    steamcmdFound: existsSync(join(steamcmdDir, STEAMCMD_EXE[ke.os])),
  }
}

export function hubState(os: HostOS): HubState {
  const core = loadCoreSettings()
  return {
    profiles: listProfiles(),
    pzSettings: loadOwnSettings(),
    pzDefaults: { ...PZ_DEFAULTS },
    core: {
      steamcmdDir: core.steamcmdDir, steamcmdFound: existsSync(join(core.steamcmdDir, STEAMCMD_EXE[os])),
      steamApiKey: core.steamApiKey || undefined, playitEnabled: !!core.playitEnabled, hidePublicIp: core.hidePublicIp,
    },
    playServers: savedServers(),
    gameBuilds: { ...learnedBuilds() },
  }
}

// ── The record ────────────────────────────────────────────────────────────────

const recordPath = () => join(gameDataDir('pz'), 'knox-import.json')

export function loadRecord(): ImportRecord | null {
  const r = readJson(recordPath())
  return r.value ? parseRecord(r.value) : null
}

function writeRecord(rec: ImportRecord | null) {
  const path = recordPath()
  if (!rec) { rmSync(path, { force: true }); return }
  mkdirSync(gameDataDir('pz'), { recursive: true })
  writeFileSync(`${path}.tmp`, JSON.stringify(rec, null, 2), 'utf-8')
  renameSync(`${path}.tmp`, path)
}

// ── Scan, import, undo ────────────────────────────────────────────────────────

export interface KnoxScan {
  found: boolean
  dir?: string
  items: PlanItem[]
  // something would come over (the offer shows)
  offer: boolean
  dismissed: boolean
  imported?: { at: string; lastAt: string; servers: number }
}

export async function scanKnox(ke: KnoxEnv): Promise<KnoxScan> {
  const rec = loadRecord()
  const said = loadOwnSettings().knoxImportDismissed
  const dismissedKeys = Array.isArray(said) ? said.filter((k): k is string => typeof k === 'string') : []
  const imported = rec ? { at: rec.at, lastAt: rec.lastAt, servers: rec.profileIds.length } : undefined
  const dir = findKnox(ke)
  if (!dir) return { found: false, items: [], offer: false, dismissed: false, ...(imported ? { imported } : {}) }
  const plan = planImport(await readKnox(dir, ke), hubState(ke.os), ke)
  const offer = plan.items.some(i => i.status === 'add')
  // "Not now" counts for what was offered then: a server made in Knox since brings the offer back
  const dismissed = offer && plan.items.filter(i => i.status === 'add').every(i => dismissedKeys.includes(i.key))
  return { found: true, dir, items: plan.items, offer, dismissed, ...(imported ? { imported } : {}) }
}

export type ImportStep = 'servers' | 'settings' | 'discord' | 'friends' | 'builds'
export const IMPORT_STEPS: Array<{ id: ImportStep; label: string }> = [
  { id: 'servers', label: 'Servers, worlds and backups' },
  { id: 'settings', label: 'Settings and tools' },
  { id: 'discord', label: 'Discord alerts' },
  { id: 'friends', label: "Friends' servers" },
  { id: 'builds', label: 'Game versions' },
]

export interface ImportReport {
  success: boolean
  message?: string
  items: PlanItem[]
  record?: ImportRecord
}

export async function importKnox(ke: KnoxEnv, onStep: (step: ImportStep, state: 'running' | 'done') => void = () => undefined): Promise<ImportReport> {
  const dir = findKnox(ke)
  if (!dir) return { success: false, message: "Knox Launcher's settings aren't on this computer anymore.", items: [] }
  const plan: ImportPlan = planImport(await readKnox(dir, ke), hubState(ke.os), ke)
  const items = plan.items.map(i => ({ ...i }))
  const mark = (pred: (i: PlanItem) => boolean, status: PlanItem['status'], detail?: string) => {
    for (const i of items) if (pred(i)) { i.status = status; if (detail) i.detail = detail }
  }
  const added = { profileIds: [] as string[], friendIds: [] as string[], gameBuildKeys: [] as string[], pzSettings: [] as ImportRecord['pzSettings'], core: [] as ImportRecord['core'], webhookTargetIds: [] as string[] }
  // the record is written after every step, so an import cut off half way can still be undone
  const prev = loadRecord()
  const save = () => writeRecord(mergeRecord(prev, added, dir, new Date().toISOString()))

  onStep('servers', 'running')
  added.profileIds = addImportedProfiles(plan.profiles as unknown as ServerProfile[])
  mark(i => (i.area === 'server' || i.area === 'backups') && i.status === 'add' && !added.profileIds.includes(i.profileId || ''), 'already', `Already in ${BRAND.name}.`)
  save()
  onStep('servers', 'done')

  onStep('settings', 'running')
  if (plan.pzSettings.length) {
    saveSettings(Object.fromEntries(plan.pzSettings.map(c => [c.key, c.after])) as Partial<AppSettings>)
    added.pzSettings = plan.pzSettings
  }
  if (plan.core.length) {
    saveCoreSettings(Object.fromEntries(plan.core.map(c => [c.key, c.after])) as Partial<CoreSettings>)
    added.core = plan.core
  }
  save()
  onStep('settings', 'done')

  onStep('discord', 'running')
  const legacy = plan.discord.filter(d => added.profileIds.includes(d.profileId))
  if (legacy.length) {
    const before = new Set(notifySettings().webhooks.map(t => t.id))
    try {
      importLegacyDiscord(legacy.map(d => ({ gameId: 'pz', profileId: d.profileId, serverName: d.serverName, webhook: d.webhook, playerEvents: d.playerEvents })))
      added.webhookTargetIds = notifySettings().webhooks.filter(t => !before.has(t.id)).map(t => t.id)
    } catch (e) {
      mark(i => i.area === 'discord' && i.status === 'add', 'skip', `Didn't come over: ${errorText(e)}`)
    }
  }
  mark(i => i.area === 'discord' && i.status === 'add' && !added.profileIds.includes(i.profileId || ''), 'already')
  save()
  onStep('discord', 'done')

  onStep('friends', 'running')
  if (plan.friends.length) {
    const taken = new Set(savedServers().map(s => s.id))
    const list = plan.friends.map(f => {
      const { renumber, ...rest } = f as Record<string, unknown> & { id: string }
      const id = renumber || taken.has(rest.id) ? randomUUID() : rest.id
      return { ...rest, id } as unknown as SavedServer
    })
    added.friendIds = addSavedServers(list)
  }
  save()
  onStep('friends', 'done')

  onStep('builds', 'running')
  added.gameBuildKeys = addLearnedBuilds(plan.gameBuilds as Record<string, BuildFacts>)
  save()
  onStep('builds', 'done')

  // nothing new this time and nothing from before: no record to undo
  const rec = loadRecord()
  if (rec && !prev && !rec.profileIds.length && !rec.friendIds.length && !rec.gameBuildKeys.length && !rec.pzSettings.length && !rec.core.length && !rec.webhookTargetIds.length) writeRecord(null)
  // the offer has been answered
  removeOwnSettings(['knoxImportDismissed'])
  return { success: true, items, record: loadRecord() || undefined }
}

export interface UndoReport {
  success: boolean
  message?: string
  removed: string[]
  kept: string[]
}

export async function undoKnoxImport(isRunning: (id: string) => Promise<boolean> = async () => false): Promise<UndoReport> {
  const rec = loadRecord()
  if (!rec) return { success: false, message: 'There is no import from Knox Launcher to undo.', removed: [], kept: [] }
  const profiles = listProfiles().filter(p => rec.profileIds.includes(p.id))
  for (const p of profiles) {
    if (await isRunning(p.id).catch(() => false)) return { success: false, message: `"${p.name}" is running. Stop it first, then undo.`, removed: [], kept: [] }
  }
  const removed: string[] = []
  const kept: string[] = []

  const gone = removeProfilesById(rec.profileIds)
  if (gone.length) removed.push(`${gone.length} server${gone.length === 1 ? '' : 's'} (${profiles.filter(p => gone.includes(p.id)).map(p => p.name).join(', ')}). Their worlds and backups stay on disk, and Knox still has them.`)

  const targets = removeWebhookTargets(rec.webhookTargetIds, rec.profileIds.map(id => `pz:${id}`))
  if (targets.length) removed.push(`Discord alerts for ${targets.length} server${targets.length === 1 ? '' : 's'}.`)

  const friends = removeSavedServers(rec.friendIds)
  if (friends.length) removed.push(friends.length === 1 ? "1 friend's server (Play)." : `${friends.length} friends' servers (Play).`)

  forgetLearnedBuilds(rec.gameBuildKeys)

  const own = settingsToRevert(rec.pzSettings, loadOwnSettings())
  const restoreOwn = own.revert.filter(c => c.before !== undefined)
  if (restoreOwn.length) saveSettings(Object.fromEntries(restoreOwn.map(c => [c.key, c.before])) as Partial<AppSettings>)
  removeOwnSettings(own.revert.filter(c => c.before === undefined).map(c => c.key))
  const coreNow = loadCoreSettings() as unknown as Record<string, unknown>
  const core = settingsToRevert(rec.core, coreNow)
  const restoreCore = core.revert.filter(c => c.before !== undefined)
  if (restoreCore.length) saveCoreSettings(Object.fromEntries(restoreCore.map(c => [c.key, c.before])) as Partial<CoreSettings>)
  removeCoreSettings(core.revert.filter(c => c.before === undefined).map(c => c.key as keyof CoreSettings))
  const reverted = [...own.revert, ...core.revert]
  if (reverted.length) removed.push(`Settings put back: ${reverted.map(c => settingWords(c.key)).join(', ')}.`)
  const keptSettings = [...own.kept, ...core.kept]
  if (keptSettings.length) kept.push(`Settings you changed since stay as you set them: ${keptSettings.join(', ')}.`)

  writeRecord(null)
  return { success: true, removed, kept }
}

// "Not now" on the offer: it stays away until Knox has something that wasn't offered then
export async function dismissKnoxOffer(ke: KnoxEnv): Promise<void> {
  const scan = await scanKnox(ke)
  saveSettings({ knoxImportDismissed: scan.items.filter(i => i.status === 'add').map(i => i.key) } as unknown as Partial<AppSettings>)
}

// for diagnostics: one line, no paths
export function knoxImportSummary(): string {
  const rec = loadRecord()
  return rec ? `imported from Knox Launcher ${rec.lastAt.slice(0, 10)} (${rec.profileIds.length} servers)` : 'no Knox import'
}
