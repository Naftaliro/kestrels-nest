// tModLoader mods, server side and player side.
//
// Server: Workshop items are downloaded with SteamCMD (anonymous works for tModLoader's
// Workshop) into the server's own workshop/ folder, which the server reads through
// -steamworkshopfolder; data/Mods/enabled.json says which load; data/Mods/install.txt keeps
// the list of Workshop ids (the same file tModLoader's own server script uses). Mods put in
// data/Mods by hand (local .tmod files) are listed too.
//
// Player: their tModLoader's Mods/enabled.json can be set to the server's exact list (a copy
// of theirs is kept first, and put back with one click). Mods they don't have yet come down
// when they join (tModLoader fetches what the server runs), or from the Workshop.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { ensureSteamCmd, exclusive, runSteamCmd, steamLibraries, workshopItemArgs } from '../../../core/main/steam/steamcmd'
import { layoutOf, type StoredServer } from '../shared/storedServer'
import { parseEnabled, parseInstallTxt, parseWorkshopJson, pickWorkshopFolder, readTmodHeader, sideFromTags, writeEnabled, writeInstallTxt, type ServerMod } from '../shared/mods'
import { clientFolders } from '../shared/clientPaths'
import { TMODLOADER_APP_ID } from '../shared/constants'
import { compareVersions, tmlMajorMinor } from '../shared/release'
import { installState } from './install'
import { backupsDir } from './paths'
import { platformOf } from './server'

const WS_ID = /^\d{1,20}$/

function readHead(path: string, n = 4096): Uint8Array | null {
  try {
    const b = readFileSync(path)
    return new Uint8Array(b.subarray(0, n))
  } catch { return null }
}

export interface WorkshopMod { workshopId: string; name?: string; version?: string; builtFor?: string; file?: string; side: ServerMod['side']; tooNew?: boolean; problem?: string; title?: string }

/** One downloaded Workshop item: the .tmod this tModLoader would load from it. */
export function readWorkshopItem(dir: string, workshopId: string, tmlVersion: string): WorkshopMod {
  let entries: string[] = []
  try { entries = readdirSync(dir) } catch { return { workshopId, side: 'both', problem: 'Not downloaded.' } }
  const ws = parseWorkshopJson(existsSync(join(dir, 'workshop.json')) ? readFileSync(join(dir, 'workshop.json'), 'utf-8') : undefined)
  const side = sideFromTags(ws.tags).side
  const top = entries.filter(e => e.endsWith('.tmod'))
  const folders = entries.filter(e => { try { return statSync(join(dir, e)).isDirectory() } catch { return false } })
  const pick = pickWorkshopFolder(folders, tmlVersion, top.length > 0)
  if (pick === null) {
    const newest = folders.filter(f => /^\d{4}\.\d{1,2}$/.test(f)).sort((a, b) => compareVersions(b, a))[0]
    return { workshopId, side, tooNew: true, problem: `Only made for a newer tModLoader (${newest || '?'}) than this server has (${tmlMajorMinor(tmlVersion)}). Update the server.` }
  }
  const inDir = pick ? join(dir, pick) : dir
  let file: string | undefined
  try { file = readdirSync(inDir).find(e => e.endsWith('.tmod')) } catch { /* none */ }
  if (!file) return { workshopId, side, problem: 'The download has no mod file in it.' }
  const h = readHead(join(inDir, file))
  const head = h ? readTmodHeader(h) : null
  if (!head) return { workshopId, side, problem: "The mod file couldn't be read." }
  return { workshopId, name: head.name, version: head.version, builtFor: head.builtFor, file: join(inDir, file), side }
}

export interface ModsState {
  supported: boolean
  reason?: string
  tmlVersion?: string
  mods: Array<ServerMod & { problem?: string }>
  /** Workshop ids in the list that aren't downloaded (or failed) */
  pending: string[]
}

export function serverModState(ctx: CoreContext, s: StoredServer): ModsState {
  if (s.variant !== 'tmodloader') return { supported: false, reason: 'Vanilla servers run without mods. Make a "Modded (tModLoader)" server for mods.', mods: [], pending: [] }
  const platform = platformOf(ctx)
  const l = layoutOf(platform, s)
  const inst = installState(platform, s)
  const tml = inst.record?.version || '9999.12'
  const enabled = new Set(parseEnabled(existsSync(join(l.modsDir, 'enabled.json')) ? readFileSync(join(l.modsDir, 'enabled.json'), 'utf-8') : undefined))
  const ids = parseInstallTxt(existsSync(join(l.modsDir, 'install.txt')) ? readFileSync(join(l.modsDir, 'install.txt'), 'utf-8') : undefined)
  const mods: ModsState['mods'] = []
  const pending: string[] = []
  const seen = new Set<string>()
  for (const id of ids) {
    const w = readWorkshopItem(join(l.workshopContent, id), id, tml)
    if (!w.name) {
      pending.push(id)
      mods.push({ name: `Workshop item ${id}`, enabled: false, workshopId: id, from: 'workshop', side: w.side, ...(w.tooNew ? { tooNew: true } : {}), ...(w.problem ? { problem: w.problem } : {}) })
      continue
    }
    seen.add(w.name)
    mods.push({ name: w.name, ...(w.version ? { version: w.version } : {}), enabled: enabled.has(w.name), workshopId: id, from: 'workshop', side: w.side })
  }
  try {
    for (const f of readdirSync(l.modsDir).filter(n => n.endsWith('.tmod'))) {
      const h = readHead(join(l.modsDir, f))
      const head = h ? readTmodHeader(h) : null
      if (!head || seen.has(head.name)) continue
      seen.add(head.name)
      mods.push({ name: head.name, version: head.version, enabled: enabled.has(head.name), from: 'local', side: 'both' })
    }
  } catch { /* no Mods folder yet */ }
  return { supported: true, ...(inst.record ? { tmlVersion: inst.record.version } : {}), mods, pending }
}

function writeList(l: ReturnType<typeof layoutOf>, ids: string[], enabled: string[]) {
  mkdirSync(l.modsDir, { recursive: true })
  writeFileSync(join(l.modsDir, 'install.txt'), writeInstallTxt(ids))
  writeFileSync(join(l.modsDir, 'enabled.json'), writeEnabled(enabled))
}

function current(l: ReturnType<typeof layoutOf>) {
  return {
    ids: parseInstallTxt(existsSync(join(l.modsDir, 'install.txt')) ? readFileSync(join(l.modsDir, 'install.txt'), 'utf-8') : undefined),
    enabled: parseEnabled(existsSync(join(l.modsDir, 'enabled.json')) ? readFileSync(join(l.modsDir, 'enabled.json'), 'utf-8') : undefined),
  }
}

/** Workshop ids from what the user typed or pasted (ids or links). */
export function workshopIdsFrom(text: string): string[] {
  const out: string[] = []
  for (const m of String(text).matchAll(/(?:[?&]id=)?(\d{6,20})/g)) out.push(m[1])
  return [...new Set(out)].slice(0, 200)
}

export type SteamCmdRunner = (args: string[], onLine: (l: string) => void) => Promise<number | null>

export function realSteamCmd(ctx: CoreContext): SteamCmdRunner {
  return async (args, onLine) => runSteamCmd(await ensureSteamCmd(ctx.steamcmdDir), args, onLine)
}

/** Download (or update) Workshop items into the server's folder, then add and turn them on. */
export async function addWorkshopMods(ctx: CoreContext, s: StoredServer, ids: string[], say: (l: string) => void, run: SteamCmdRunner = realSteamCmd(ctx), o: { enable?: boolean } = {}): Promise<{ success: boolean; message?: string; added: string[]; failed: string[] }> {
  if (s.variant !== 'tmodloader') return { success: false, message: 'Vanilla servers run without mods.', added: [], failed: [] }
  const want = [...new Set(ids)].filter(id => WS_ID.test(id))
  if (!want.length) return { success: false, message: 'Paste a Workshop link or id.', added: [], failed: [] }
  const l = layoutOf(platformOf(ctx), s)
  mkdirSync(l.workshopRoot, { recursive: true })
  const lines: string[] = []
  const code = await exclusive(() => run(workshopItemArgs(TMODLOADER_APP_ID, l.workshopRoot, want), line => { lines.push(line); if (/Downloading item|Success\. Downloaded item|ERROR|Failed/i.test(line)) say(line) }))
  const tml = installState(platformOf(ctx), s).record?.version || '9999.12'
  const added: string[] = []
  const failed: string[] = []
  const names: string[] = []
  for (const id of want) {
    const w = readWorkshopItem(join(l.workshopContent, id), id, tml)
    if (w.name) { added.push(id); names.push(w.name) } else failed.push(id)
  }
  const cur = current(l)
  const ids2 = [...new Set([...cur.ids, ...added])]
  const enabled = o.enable === false ? cur.enabled : [...new Set([...cur.enabled, ...names])]
  writeList(l, ids2, enabled)
  if (failed.length) {
    const why = lines.filter(x => /ERROR|Failed|failure/i.test(x)).slice(-1)[0]
    return { success: added.length > 0, message: `${failed.length} item${failed.length === 1 ? '' : 's'} couldn't be downloaded (${failed.join(', ')})${why ? `: ${why}` : ''}. Check the id; items that are hidden or removed from the Workshop can't be downloaded.${code !== 0 && code !== null ? ` (SteamCMD exit code ${code})` : ''}`, added, failed }
  }
  return { success: true, added, failed }
}

/** Download every Workshop item in the list again (updates). */
export async function updateWorkshopMods(ctx: CoreContext, s: StoredServer, say: (l: string) => void, run?: SteamCmdRunner) {
  const l = layoutOf(platformOf(ctx), s)
  const ids = current(l).ids
  if (!ids.length) return { success: true, message: 'No Workshop mods to update.', added: [], failed: [] }
  return addWorkshopMods(ctx, s, ids, say, run, { enable: false })
}

export function setModEnabled(ctx: CoreContext, s: StoredServer, name: string, on: boolean) {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(name)) throw new Error('Pick a mod from the list.')
  const l = layoutOf(platformOf(ctx), s)
  const known = serverModState(ctx, s).mods.some(m => m.name === name)
  if (on && !known) throw new Error("That mod isn't on this server.")
  const cur = current(l)
  writeList(l, cur.ids, on ? [...cur.enabled, name] : cur.enabled.filter(n => n !== name))
}

export function removeMod(ctx: CoreContext, s: StoredServer, key: { workshopId?: string; name?: string }) {
  const l = layoutOf(platformOf(ctx), s)
  const st = serverModState(ctx, s)
  const m = st.mods.find(x => (key.workshopId ? x.workshopId === key.workshopId : x.name === key.name))
  if (!m) throw new Error("That mod isn't on this server.")
  const cur = current(l)
  if (m.workshopId && WS_ID.test(m.workshopId)) {
    rmSync(join(l.workshopContent, m.workshopId), { recursive: true, force: true })
    writeList(l, cur.ids.filter(i => i !== m.workshopId), cur.enabled.filter(n => n !== m.name))
  } else {
    // a local mod: it goes to the app's backups, not the bin
    if (!/^[A-Za-z0-9_]{1,64}$/.test(m.name)) throw new Error('Pick a mod from the list.')
    const file = readdirSync(l.modsDir).find(f => f.endsWith('.tmod') && readTmodHeader(readHead(join(l.modsDir, f)) || new Uint8Array())?.name === m.name)
    if (file) {
      const to = join(backupsDir(ctx), 'removed-mods', `${Date.now()}-${file}`)
      mkdirSync(join(backupsDir(ctx), 'removed-mods'), { recursive: true })
      copyFileSync(join(l.modsDir, file), to)
      rmSync(join(l.modsDir, file), { force: true })
    }
    writeList(l, cur.ids, cur.enabled.filter(n => n !== m.name))
  }
}

// ── the player's tModLoader ──

export interface ClientModsState {
  found: boolean
  enabledFile: string
  enabled: string[]
  /** mods the player's tModLoader has (Workshop subscriptions and local files), by name */
  have: Array<{ name: string; version?: string; workshopId?: string }>
  backups: string[]
}

export async function clientModState(ctx: CoreContext, home: string, documents?: string, libraries?: string[]): Promise<ClientModsState> {
  if (ctx.os === 'darwin') return { found: false, enabledFile: '', enabled: [], have: [], backups: [] }
  const c = clientFolders(ctx.os, home, { ...(documents ? { documents } : {}), ...(process.env.XDG_DATA_HOME ? { xdgDataHome: process.env.XDG_DATA_HOME } : {}) })
  const found = existsSync(c.tml)
  const enabled = parseEnabled(existsSync(c.tmlEnabled) ? readFileSync(c.tmlEnabled, 'utf-8') : undefined)
  const have: ClientModsState['have'] = []
  const seen = new Set<string>()
  for (const lib of libraries ?? await steamLibraries().catch(() => [])) {
    const dir = join(lib, 'steamapps', 'workshop', 'content', String(TMODLOADER_APP_ID))
    let ids: string[] = []
    try { ids = readdirSync(dir).filter(i => WS_ID.test(i)) } catch { continue }
    for (const id of ids.slice(0, 2000)) {
      const w = readWorkshopItem(join(dir, id), id, '9999.12')
      if (w.name && !seen.has(w.name)) { seen.add(w.name); have.push({ name: w.name, ...(w.version ? { version: w.version } : {}), workshopId: id }) }
    }
  }
  try {
    for (const f of readdirSync(c.tmlMods).filter(n => n.endsWith('.tmod'))) {
      const h = readTmodHeader(readHead(join(c.tmlMods, f)) || new Uint8Array())
      if (h && !seen.has(h.name)) { seen.add(h.name); have.push({ name: h.name, version: h.version }) }
    }
  } catch { /* none */ }
  return { found, enabledFile: c.tmlEnabled, enabled, have, backups: listClientBackups(ctx) }
}

const clientBackupDir = (ctx: CoreContext) => join(backupsDir(ctx), 'tmodloader-enabled')

export function listClientBackups(ctx: CoreContext): string[] {
  try { return readdirSync(clientBackupDir(ctx)).filter(f => /^\d{8}-\d{6}\.json$/.test(f)).sort().reverse() } catch { return [] }
}

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

/** The player's tModLoader turns on exactly these mods (their list is kept first). */
export function setClientEnabled(ctx: CoreContext, enabledFile: string, names: string[]): { backup?: string } {
  const valid = names.filter(n => /^[A-Za-z0-9_]{1,64}$/.test(n))
  let backup: string | undefined
  if (existsSync(enabledFile)) {
    mkdirSync(clientBackupDir(ctx), { recursive: true })
    backup = `${stamp()}.json`
    copyFileSync(enabledFile, join(clientBackupDir(ctx), backup))
  }
  mkdirSync(join(enabledFile, '..'), { recursive: true })
  writeFileSync(enabledFile, writeEnabled(valid))
  return { ...(backup ? { backup } : {}) }
}

export function restoreClientEnabled(ctx: CoreContext, enabledFile: string, backup: string) {
  if (!/^\d{8}-\d{6}\.json$/.test(backup)) throw new Error('Pick a backup from the list.')
  const from = join(clientBackupDir(ctx), backup)
  if (!existsSync(from)) throw new Error('That backup is gone.')
  copyFileSync(from, enabledFile)
}
