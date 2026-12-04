// WorldBox Studio, seen from Kestrel's Nest: is it installed, does it keep the suite mods up to
// date, and bringing its things over once (snapshots, mod profiles, world bindings, settings).
// Only ever READS Studio's files. The import is recorded in <game data>/studio-import.json so
// it can be undone exactly: copied snapshots and imported profiles go back out, the settings it
// filled in go back to what they were. Running it again only adds what's new.

import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import path from 'path'
import type { CoreContext } from '../../../shared/games/types'
import type { WbPaths } from './env'
import { loadSettings, saveSettings, type WbSettings } from './state'
import { newProfileId, readProfileStore, uniqueName, writeProfileStore, type StoredProfile, type WbMod } from './profiles'

export interface StudioInfo {
  installed: boolean
  // its userData folder (settings.json, mod-profiles.json, slot-snapshots/), if found
  dataDir: string | null
  programDir: string | null
  // its "Keep the WorldBox Suite mods up to date" switch; null when Studio isn't there
  autoUpdate: boolean | null
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(readFileSync(file, 'utf-8'))
    return v && typeof v === 'object' ? v as Record<string, unknown> : null
  } catch { return null }
}

export function studioInfo(paths: WbPaths): StudioInfo {
  const exe = paths.platform === 'win32' ? 'WorldBox Studio.exe' : 'worldbox-studio'
  const programDir = paths.studioProgramDirs.find(d => existsSync(path.join(d, exe)) || existsSync(path.join(d, 'resources', 'mod-packs'))) ?? null
  const dataDir = paths.studioDataDirs.find(d => existsSync(d)) ?? null
  // a data folder alone (Studio uninstalled, its data left behind) doesn't count as installed
  const installed = !!programDir
  if (!installed) return { installed, dataDir, programDir, autoUpdate: null }
  const s = dataDir ? readJson(path.join(dataDir, 'settings.json')) : null
  // its default is on: no settings file, or no value in it, means on
  return { installed, dataDir, programDir, autoUpdate: s && typeof s.autoUpdateMods === 'boolean' ? s.autoUpdateMods : true }
}

// ── the import ──

export type ImportItemKind = 'snapshots' | 'profiles' | 'bindings' | 'settings'
export interface ImportItem { key: string; kind: ImportItemKind; title: string; detail?: string; status: 'add' | 'already' | 'skip' }

export interface ImportRecord {
  at: string
  lastAt: string
  snapshots: string[]
  profiles: string[]
  bindings: string[]
  // our settings as they were before the import filled them in (null: it was unset)
  settingsBefore: Partial<WbSettings>
  dismissed?: boolean
}

const recordFile = (dataDir: string) => path.join(dataDir, 'studio-import.json')
export function readImportRecord(dataDir: string): ImportRecord | null {
  const r = readJson(recordFile(dataDir))
  if (!r || typeof r.at !== 'string') return r?.dismissed === true ? { at: '', lastAt: '', snapshots: [], profiles: [], bindings: [], settingsBefore: {}, dismissed: true } : null
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  return {
    at: r.at, lastAt: typeof r.lastAt === 'string' ? r.lastAt : r.at,
    snapshots: strs(r.snapshots), profiles: strs(r.profiles), bindings: strs(r.bindings),
    settingsBefore: (r.settingsBefore && typeof r.settingsBefore === 'object' ? r.settingsBefore : {}) as Partial<WbSettings>,
    ...(r.dismissed === true ? { dismissed: true } : {}),
  }
}
function writeImportRecord(dataDir: string, r: ImportRecord | { dismissed: true }) {
  writeFileSync(recordFile(dataDir), JSON.stringify(r, null, 2))
}
export function dismissImport(dataDir: string) {
  const r = readImportRecord(dataDir)
  writeImportRecord(dataDir, r ? { ...r, dismissed: true } : { dismissed: true })
}

export const snapshotsRootOf = (dataDir: string) => path.join(dataDir, 'slot-snapshots')

// Studio's snapshots: <root>/save<N>/<stamp>/manifest.json
function studioSnapshots(studioData: string): string[] {
  const root = path.join(studioData, 'slot-snapshots')
  const out: string[] = []
  if (!existsSync(root)) return out
  for (const slot of readdirSync(root)) {
    if (!/^save\d{1,2}$/.test(slot)) continue
    let stamps: string[] = []
    try { stamps = readdirSync(path.join(root, slot)) } catch { continue }
    for (const st of stamps) if (existsSync(path.join(root, slot, st, 'manifest.json'))) out.push(`${slot}/${st}`)
  }
  return out.sort()
}

interface StudioProfile { name: string; mods: string[]; exclusive: boolean; builtIn?: boolean; description?: string }
function studioProfiles(studioData: string): { profiles: StudioProfile[]; worlds: Record<string, string> } {
  const raw = readJson(path.join(studioData, 'mod-profiles.json'))
  const profiles: StudioProfile[] = []
  for (const p of Array.isArray(raw?.profiles) ? raw!.profiles as unknown[] : []) {
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
    if (typeof o.name !== 'string' || !o.name.trim() || !Array.isArray(o.mods)) continue
    profiles.push({ name: o.name.trim().slice(0, 80), mods: o.mods.filter((m): m is string => typeof m === 'string'), exclusive: o.exclusive !== false, ...(o.builtIn === true ? { builtIn: true } : {}), ...(typeof o.description === 'string' ? { description: o.description } : {}) })
  }
  const worlds: Record<string, string> = {}
  const wp = raw?.worldProfiles
  if (wp && typeof wp === 'object') for (const [k, v] of Object.entries(wp as Record<string, unknown>)) if (/^slot:save\d{1,2}$/.test(k) && typeof v === 'string') worlds[k] = v
  return { profiles, worlds }
}

function studioSettings(studioData: string): Partial<WbSettings> {
  const s = readJson(path.join(studioData, 'settings.json')) || {}
  const slots = readJson(path.join(studioData, 'slots.json')) || {}
  const out: Partial<WbSettings> = {}
  if (typeof s.gameDir === 'string' && s.gameDir.trim()) out.gameDir = s.gameDir.trim()
  if (typeof slots.worldboxDataDir === 'string' && slots.worldboxDataDir.trim()) out.userDataDir = slots.worldboxDataDir.trim()
  if (Number.isInteger(slots.snapshotKeep)) out.snapshotKeep = slots.snapshotKeep as number
  if (Array.isArray(s.uninstalledSuite)) out.uninstalledSuite = s.uninstalledSuite.filter((u): u is string => typeof u === 'string')
  return out
}

// A Studio profile as ours: Studio's built-ins (and any profile that isn't "exclusive") only
// decide the suite mods, so the player's other mods that are on now stay on in it
function convertProfile(p: StudioProfile, installed: WbMod[], suite: Set<string>): StoredProfile {
  const want = new Set(p.mods)
  const mods = installed.map(m => ({
    id: m.uid, name: m.name, ...(m.version ? { version: m.version } : {}), ...(m.workshopId ? { workshopId: m.workshopId } : {}), ...(m.requires.length ? { requires: m.requires } : {}),
    enabled: want.has(m.uid) || (!p.exclusive && !suite.has(m.uid) && !m.suite && m.enabled),
  }))
  for (const uid of p.mods) if (!mods.some(m => m.id === uid)) mods.push({ id: uid, name: uid, enabled: true })
  return { id: newProfileId(), name: p.name, createdAt: new Date().toISOString(), mods, ...(p.description ? { description: p.description } : {}) }
}

export interface ImportPlan { found: boolean; items: ImportItem[]; offer: boolean }

export function planImport(info: StudioInfo, ctx: CoreContext): ImportPlan {
  if (!info.dataDir) return { found: false, items: [], offer: false }
  const rec = readImportRecord(ctx.dataDir)
  const items: ImportItem[] = []
  const ours = snapshotsRootOf(ctx.dataDir)
  const snaps = studioSnapshots(info.dataDir)
  const newSnaps = snaps.filter(id => !existsSync(path.join(ours, id)))
  if (snaps.length) items.push({ key: 'snapshots', kind: 'snapshots', title: `${snaps.length} world snapshot${snaps.length === 1 ? '' : 's'}`, detail: newSnaps.length ? `${newSnaps.length} new. Copied, so WorldBox Studio keeps its own.` : 'Already here.', status: newSnaps.length ? 'add' : 'already' })
  const { profiles, worlds } = studioProfiles(info.dataDir)
  const store = readProfileStore(ctx.dataDir)
  const names = new Set((store?.profiles || []).map(p => p.name.toLowerCase()))
  const newProfiles = profiles.filter(p => !names.has(p.name.toLowerCase()))
  if (profiles.length) items.push({ key: 'profiles', kind: 'profiles', title: `${profiles.length} mod profile${profiles.length === 1 ? '' : 's'}`, detail: newProfiles.length ? newProfiles.map(p => p.name).join(', ') : 'Already here.', status: newProfiles.length ? 'add' : 'already' })
  const nb = Object.keys(worlds).length
  if (nb) items.push({ key: 'bindings', kind: 'bindings', title: `${nb} world${nb === 1 ? '' : 's'} with a mod profile`, status: newProfiles.length ? 'add' : 'already' })
  const st = studioSettings(info.dataDir)
  const mine = loadSettings(ctx.dataDir)
  const fills = (['gameDir', 'userDataDir'] as const).filter(k => st[k] && !mine[k])
  const settingsNew = fills.length || (st.uninstalledSuite?.some(u => !mine.uninstalledSuite.includes(u)) ?? false) || (st.snapshotKeep !== undefined && !rec)
  if (Object.keys(st).length) items.push({ key: 'settings', kind: 'settings', title: 'Settings', detail: [st.gameDir && 'the game folder', st.userDataDir && 'the game data folder', st.snapshotKeep !== undefined && `snapshots kept per world (${st.snapshotKeep})`, st.uninstalledSuite?.length && 'suite mods you removed'].filter(Boolean).join(', '), status: settingsNew ? 'add' : 'already' })
  const offer = !rec?.dismissed && items.some(i => i.status === 'add')
  return { found: true, items, offer }
}

export async function runImport(info: StudioInfo, ctx: CoreContext, deps: { installed(): Promise<WbMod[] | null>; suiteUids(): Promise<Set<string>> }): Promise<{ items: ImportItem[] }> {
  if (!info.dataDir) throw new Error("WorldBox Studio's data folder wasn't found.")
  const prev = readImportRecord(ctx.dataDir)
  const rec: ImportRecord = prev && prev.at
    ? { ...prev, lastAt: new Date().toISOString(), dismissed: undefined }
    : { at: new Date().toISOString(), lastAt: new Date().toISOString(), snapshots: [], profiles: [], bindings: [], settingsBefore: {} }
  const items: ImportItem[] = []

  // snapshots: copied, never moved
  const ours = snapshotsRootOf(ctx.dataDir)
  let copied = 0
  for (const id of studioSnapshots(info.dataDir)) {
    const to = path.join(ours, id)
    if (existsSync(to)) continue
    cpSync(path.join(info.dataDir, 'slot-snapshots', id), to, { recursive: true, errorOnExist: false, force: false, preserveTimestamps: true })
    rec.snapshots.push(id)
    copied++
  }
  if (copied) items.push({ key: 'snapshots', kind: 'snapshots', title: `${copied} world snapshot${copied === 1 ? '' : 's'}`, status: 'add' })

  // profiles and which world uses which
  const { profiles, worlds } = studioProfiles(info.dataDir)
  if (profiles.length) {
    const installed = (await deps.installed()) || []
    const suite = await deps.suiteUids()
    const store = readProfileStore(ctx.dataDir) || { v: 1 as const, profiles: [], active: null }
    const byName = new Map<string, string>()
    let added = 0
    for (const p of profiles) {
      const same = store.profiles.find(x => x.name.toLowerCase() === p.name.toLowerCase())
      if (same) { byName.set(p.name, same.id); continue }
      const conv = convertProfile(p, installed, suite)
      conv.name = uniqueName(store.profiles.map(x => x.name), conv.name)
      store.profiles.push(conv)
      rec.profiles.push(conv.id)
      byName.set(p.name, conv.id)
      added++
    }
    writeProfileStore(ctx.dataDir, store)
    if (added) items.push({ key: 'profiles', kind: 'profiles', title: `${added} mod profile${added === 1 ? '' : 's'}`, status: 'add' })
    const s = loadSettings(ctx.dataDir)
    const wp = { ...s.worldProfiles }
    let bound = 0
    for (const [k, name] of Object.entries(worlds)) {
      const id = byName.get(name)
      if (!id || wp[k]) continue
      wp[k] = id
      rec.bindings.push(k)
      bound++
    }
    if (bound) { saveSettings(ctx.dataDir, { worldProfiles: wp }); items.push({ key: 'bindings', kind: 'bindings', title: `${bound} world${bound === 1 ? '' : 's'} with a mod profile`, status: 'add' }) }
  }

  // settings: only fills in what isn't set here yet
  const st = studioSettings(info.dataDir)
  const mine = loadSettings(ctx.dataDir)
  const patch: Partial<WbSettings> = {}
  for (const k of ['gameDir', 'userDataDir'] as const) {
    if (st[k] && !mine[k]) { patch[k] = st[k]; if (!(k in rec.settingsBefore)) (rec.settingsBefore as Record<string, unknown>)[k] = null }
  }
  if (st.snapshotKeep !== undefined && !prev?.at) { patch.snapshotKeep = st.snapshotKeep; rec.settingsBefore.snapshotKeep = mine.snapshotKeep }
  const extra = (st.uninstalledSuite || []).filter(u => !mine.uninstalledSuite.includes(u))
  if (extra.length) { patch.uninstalledSuite = [...mine.uninstalledSuite, ...extra]; if (!('uninstalledSuite' in rec.settingsBefore)) rec.settingsBefore.uninstalledSuite = mine.uninstalledSuite }
  if (Object.keys(patch).length) { saveSettings(ctx.dataDir, patch); items.push({ key: 'settings', kind: 'settings', title: 'Settings', status: 'add' }) }

  writeImportRecord(ctx.dataDir, rec)
  return { items }
}

export function undoImport(ctx: CoreContext): { removed: string[]; kept: string[] } {
  const rec = readImportRecord(ctx.dataDir)
  if (!rec || !rec.at) throw new Error('Nothing came over from WorldBox Studio.')
  const removed: string[] = []
  const kept: string[] = []
  const ours = snapshotsRootOf(ctx.dataDir)
  let snaps = 0
  for (const id of rec.snapshots) {
    if (!/^save\d{1,2}\/[^/\\]+$/.test(id)) continue
    const dir = path.join(ours, id)
    if (existsSync(dir) && statSync(dir).isDirectory()) { rmSync(dir, { recursive: true, force: true }); snaps++ }
  }
  if (snaps) removed.push(`${snaps} copied snapshot${snaps === 1 ? '' : 's'}`)
  const store = readProfileStore(ctx.dataDir)
  if (store && rec.profiles.length) {
    const gone = store.profiles.filter(p => rec.profiles.includes(p.id))
    const activeGone = store.active !== null && rec.profiles.includes(store.active)
    writeProfileStore(ctx.dataDir, { ...store, active: activeGone ? null : store.active, profiles: store.profiles.filter(p => !rec.profiles.includes(p.id)) })
    if (gone.length) removed.push(`${gone.length} mod profile${gone.length === 1 ? '' : 's'}`)
    if (activeGone) kept.push('The mods that are on in the game stay as they are (the profile that was on came from WorldBox Studio).')
  }
  const s = loadSettings(ctx.dataDir)
  const wp = { ...s.worldProfiles }
  for (const k of rec.bindings) delete wp[k]
  const back: Partial<WbSettings> = { worldProfiles: wp }
  for (const [k, v] of Object.entries(rec.settingsBefore)) (back as Record<string, unknown>)[k] = v
  // null in settingsBefore: the field was unset before the import, so it goes back to unset
  const merged = { ...s, ...back }
  for (const [k, v] of Object.entries(rec.settingsBefore)) if (v === null || v === undefined) delete (merged as Record<string, unknown>)[k]
  writeFileSync(path.join(ctx.dataDir, 'worldbox.json'), JSON.stringify(merged, null, 2))
  if (Object.keys(rec.settingsBefore).length) removed.push('the settings it filled in')
  kept.push("WorldBox Studio's own files: nothing there was ever changed.")
  rmSync(recordFile(ctx.dataDir), { force: true })
  return { removed, kept }
}
