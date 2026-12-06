// A server's Workshop mods. The list (what was added, its Workshop title and who needs it)
// is in server.json; which are on and their options are in the surface's modoverrides.lua
// (the game's own file, copied to the caves before every start).
//
// Getting the mods: the app downloads them with SteamCMD (anonymous, like the server itself)
// and puts each in the server's mods folder as workshop-<id>, where the server loads it from.
// Checked 2026-12-04 on the real server: its own download (dedicated_server_mods_setup.lua)
// failed without a server token ("ODPF failed entirely: 16", then a 30-second time-out on
// every start), while SteamCMD fetched the same item anonymously and the server loaded it
// from mods/workshop-356930882, also on a home-network (offline) server. The setup file still
// lists the mods of online servers that have a token, so the game can keep them up to date
// by itself as well. Mod files are never shared or kept in snapshots (they come from Steam).

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'fs'
import { join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { httpRequest } from '../../../core/main/net/http'
import { ensureSteamCmd, exclusive, runSteamCmd, workshopItemArgs } from '../../../core/main/steam/steamcmd'
import { readZip, safeRelativePath } from '../../../shared/mods/thunderstore/zip'
import { DST_CLIENT_APP_ID, MODS_SETUP_FILE } from '../shared/constants'
import { readModInfo, choiceIndex, type ModInfo, type ModOption, type ModSideDst } from '../shared/modinfo'
import { modKeyOf, readModOverrides, readModsSetup, workshopIdOfKey, writeModOverrides, writeModsSetup, WORKSHOP_ID, type ModOverride } from '../shared/modFiles'
import { fromPlain, toPlain, type LuaValue } from '../shared/luaData'
import { COLLECTION_URL, DETAILS_URL, collectionBody, detailsBody, parseCollection, parseDetails, parseWorkshopRefs, steamcmdNote, type WorkshopItem } from '../shared/workshop'
import type { StoredMod, StoredServer } from '../shared/storedServer'
import { getServer, listServers, saveServer, writeFileAtomic } from './store'
import { modOverridesPath, storedToken } from './files'
import { workshopCacheDir } from './paths'
import { errorText } from '../../../shared/errorText'

const MARKER = '.kestrels-nest.json'
const STEAM_API = /^api\.steampowered\.com$/

// ── Steam's answers ──

let request: typeof httpRequest = httpRequest
export function setModHttp(r: typeof httpRequest) { request = r }

async function postJson(url: string, body: string): Promise<unknown> {
  const r = await request(url, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' }, maxBytes: 4 * 1024 * 1024, timeoutMs: 15_000, allowHosts: STEAM_API })
  if (r.status !== 200) throw new Error(`Steam answered with an error (${r.status}). Try again in a minute.`)
  return JSON.parse(Buffer.from(r.body).toString('utf-8'))
}

export async function workshopDetails(ids: string[]): Promise<WorkshopItem[]> {
  const out: WorkshopItem[] = []
  for (let i = 0; i < ids.length; i += 100) out.push(...parseDetails(await postJson(DETAILS_URL, detailsBody(ids.slice(i, i + 100)))))
  return out
}

async function collectionChildren(id: string): Promise<string[]> {
  return parseCollection(await postJson(COLLECTION_URL, collectionBody([id])), id) || []
}

// ── where a mod is ──

export const modDir = (s: StoredServer, id: string) => join(s.installDir, 'mods', modKeyOf(id))

interface Marker { id: string; updatedAt?: number; installedAt: string }
function markerOf(s: StoredServer, id: string): Marker | null {
  try { return JSON.parse(readFileSync(join(modDir(s, id), MARKER), 'utf-8')) as Marker } catch { return null }
}

export function modInfoOf(s: StoredServer, id: string): ModInfo | null {
  const p = join(modDir(s, id), 'modinfo.lua')
  if (!existsSync(p)) return null
  try { return readModInfo(readFileSync(p, 'utf-8')) } catch { return null }
}

// ── the on/off list and the options (modoverrides.lua) ──

export function readOverrides(ctx: CoreContext, s: StoredServer) {
  const p = modOverridesPath(ctx, s)
  const text = existsSync(p) ? readFileSync(p, 'utf-8') : ''
  return { ...readModOverrides(text), text }
}

function writeOverrides(ctx: CoreContext, s: StoredServer, mods: ModOverride[], o: { replaceUnreadable?: boolean } = {}) {
  const cur = readOverrides(ctx, s)
  if (cur.problem && !o.replaceUnreadable) throw new Error(`${cur.problem} Replace it with the app's list? (A copy of the old file is kept.)`)
  const p = modOverridesPath(ctx, s)
  if (cur.problem && cur.text) writeFileSync(`${p}.before-kestrels-nest`, cur.text)
  writeFileAtomic(p, writeModOverrides(mods))
}

export interface ModView {
  id: string
  title: string
  side?: ModSideDst
  collection?: string
  enabled: boolean
  installed: boolean
  version?: string
  author?: string
  description?: string
  options: ModOption[]
  // option name -> the value set now (plain)
  values: Record<string, unknown>
  optionsProblem?: string
  // the mod isn't for DST or wasn't found any more (from the last check)
  note?: string
}

export function modState(ctx: CoreContext, s: StoredServer): { mods: ModView[]; clientMods: StoredMod[]; problem: string | null; unknownKeys: string[] } {
  const ov = readOverrides(ctx, s)
  const byKey = new Map(ov.mods.map(m => [m.key, m]))
  const mods = s.mods.map((m): ModView => {
    const o = byKey.get(modKeyOf(m.id))
    const info = modInfoOf(s, m.id)
    const values = o ? Object.fromEntries(Object.entries(o.options).map(([k, v]) => [k, toPlain(v)])) : {}
    return {
      id: m.id, title: info?.name || m.title || `Workshop item ${m.id}`, ...(info?.side || m.side ? { side: info?.side || m.side } : {}),
      ...(m.collection ? { collection: m.collection } : {}), enabled: !!o?.enabled, installed: !!info,
      ...(info?.version ? { version: info.version } : {}), ...(info?.author ? { author: info.author } : {}), ...(info?.description ? { description: info.description.slice(0, 600) } : {}),
      options: info?.options || [], values, ...(info?.optionsProblem ? { optionsProblem: info.optionsProblem } : {}),
    }
  })
  // mods on in the file the app didn't add (someone edited it by hand): shown so nothing is hidden
  const unknownKeys = ov.mods.filter(m => !s.mods.some(x => modKeyOf(x.id) === m.key)).map(m => m.key)
  return { mods, clientMods: s.clientMods, problem: ov.problem, unknownKeys }
}

function overridesWith(ctx: CoreContext, s: StoredServer, change: (list: ModOverride[]) => ModOverride[]) {
  const cur = readOverrides(ctx, s)
  return change(cur.mods.map(m => ({ ...m, options: { ...m.options } })))
}

export function setModEnabled(ctx: CoreContext, s: StoredServer, id: string, on: boolean, replaceUnreadable = false) {
  if (!s.mods.some(m => m.id === id)) throw new Error('That mod isn\'t on this server.')
  const list = overridesWith(ctx, s, l => {
    const e = l.find(m => m.key === modKeyOf(id))
    if (e) e.enabled = on
    else l.push({ key: modKeyOf(id), enabled: on, options: {} })
    return l
  })
  writeOverrides(ctx, s, list, { replaceUnreadable })
}

// Option values from the window: only the mod's own option names, and only values among its
// choices (or, for options the app couldn't read, plain text/number/true/false)
export function setModOptions(ctx: CoreContext, s: StoredServer, id: string, values: unknown) {
  if (!s.mods.some(m => m.id === id)) throw new Error('That mod isn\'t on this server.')
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Those aren\'t option values.')
  const info = modInfoOf(s, id)
  const clean: Record<string, LuaValue> = {}
  for (const [k, v] of Object.entries(values as Record<string, unknown>).slice(0, 300)) {
    if (!/^[A-Za-z_][A-Za-z0-9_ .:-]{0,80}$/.test(k)) throw new Error(`"${k.slice(0, 40)}" isn't an option name.`)
    const opt = info?.options.find(o => o.name === k && !o.heading)
    if (info && !info.optionsProblem && !opt) throw new Error(`The mod has no option "${k}".`)
    if (opt && opt.choices.length && choiceIndex(opt, v as never) < 0) throw new Error(`"${String(v)}" isn't one of the choices for "${opt.label || k}".`)
    if (!['string', 'number', 'boolean'].includes(typeof v) || (typeof v === 'string' && v.length > 500) || (typeof v === 'number' && !Number.isFinite(v))) throw new Error(`The value for "${k}" can't be used.`)
    clean[k] = fromPlain(v as string | number | boolean) as LuaValue
  }
  const list = overridesWith(ctx, s, l => {
    let e = l.find(m => m.key === modKeyOf(id))
    if (!e) { e = { key: modKeyOf(id), enabled: true, options: {} }; l.push(e) }
    e.options = { ...e.options, ...clean }
    return l
  })
  writeOverrides(ctx, s, list)
}

// ── adding and removing ──

export interface AddResult { added: string[]; asClientMods: string[]; already: string[]; problems: string[] }

export async function addMods(ctx: CoreContext, id: string, text: unknown): Promise<AddResult> {
  const s = getServer(ctx, id)
  const refs = parseWorkshopRefs(typeof text === 'string' ? text.slice(0, 20_000) : '')
  const res: AddResult = { added: [], asClientMods: [], already: [], problems: refs.bad.map(b => `"${b}" isn't a Workshop link or id.`) }
  if (!refs.ids.length) { if (!res.problems.length) res.problems.push('Paste a Workshop link or a mod id.'); return res }
  const items = await workshopDetails(refs.ids)
  // collections become their mods
  const want: Array<WorkshopItem & { from?: string }> = []
  for (const it of items) {
    if (it.missing) { res.problems.push(`Workshop item ${it.id} wasn't found (removed, hidden or friends-only).`); continue }
    if (it.collection) {
      const kids = await collectionChildren(it.id)
      if (!kids.length) { res.problems.push(`The collection "${it.title}" is empty or private.`); continue }
      for (const k of await workshopDetails(kids)) if (!k.missing && !k.collection) want.push({ ...k, from: it.id })
      continue
    }
    want.push(it)
  }
  const fresh = getServer(ctx, id)
  const now = new Date().toISOString()
  const onList: ModOverride[] = []
  for (const it of want) {
    if (!it.forDst) { res.problems.push(`"${it.title}" isn't a Don't Starve Together mod.`); continue }
    const entry: StoredMod = { id: it.id, title: it.title, addedAt: now, ...(it.side ? { side: it.side } : {}), ...(it.from ? { collection: it.from } : {}) }
    if (it.side === 'client') {
      if (fresh.clientMods.some(m => m.id === it.id)) { res.already.push(it.title); continue }
      fresh.clientMods.push(entry); res.asClientMods.push(it.title); continue
    }
    if (fresh.mods.some(m => m.id === it.id)) { res.already.push(it.title); continue }
    fresh.mods.push(entry)
    onList.push({ key: modKeyOf(it.id), enabled: true, options: {} })
    res.added.push(it.title)
  }
  if (onList.length) {
    const list = overridesWith(ctx, fresh, l => [...l.filter(m => !onList.some(n => n.key === m.key)), ...onList])
    writeOverrides(ctx, fresh, list)
  }
  saveServer(ctx, fresh)
  return res
}

export function removeMod(ctx: CoreContext, s: StoredServer, id: string) {
  if (s.clientMods.some(m => m.id === id)) { saveServer(ctx, { ...s, clientMods: s.clientMods.filter(m => m.id !== id) }); return }
  if (!s.mods.some(m => m.id === id)) throw new Error('That mod isn\'t on this server.')
  const list = overridesWith(ctx, s, l => l.filter(m => m.key !== modKeyOf(id)))
  writeOverrides(ctx, s, list)
  saveServer(ctx, { ...s, mods: s.mods.filter(m => m.id !== id) })
  // the files stay while another server uses the mod
  if (!listServers(ctx).some(o => o.id !== s.id && o.installDir === s.installDir && o.mods.some(m => m.id === id))) rmSync(modDir(s, id), { recursive: true, force: true })
}

// ── downloading ──

// A SteamCMD download as it lands: an old-style mod is one "<n>_legacy.bin" zip; a newer one is
// the mod's own files
function installFrom(cacheItem: string, target: string, updatedAt?: number) {
  const names = readdirSync(cacheItem)
  const legacy = names.find(n => /_legacy\.bin$/.test(n))
  const stage = `${target}.kn-new`
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  if (legacy) {
    const files = readZip(readFileSync(join(cacheItem, legacy)), { maxTotalBytes: 1024 * 1024 * 1024, maxEntries: 20000 })
    for (const [name, data] of files) {
      if (name.endsWith('/')) continue
      const rel = safeRelativePath(name)
      if (!rel) throw new Error(`The mod has a file with a bad name (${name.slice(0, 60)}).`)
      mkdirSync(join(stage, rel, '..'), { recursive: true })
      writeFileSync(join(stage, rel), data)
    }
  } else {
    cpSync(cacheItem, stage, { recursive: true })
  }
  if (!existsSync(join(stage, 'modinfo.lua'))) { rmSync(stage, { recursive: true, force: true }); throw new Error('The download has no modinfo.lua, so it isn\'t a mod the server can load.') }
  writeFileSync(join(stage, MARKER), JSON.stringify({ id: target.split(/[\\/]/).pop(), ...(updatedAt ? { updatedAt } : {}), installedAt: new Date().toISOString() }))
  rmSync(target, { recursive: true, force: true })
  renameSync(stage, target)
}

let steamcmdOverride: { exe: () => Promise<string>; run: (exe: string, args: string[], onLine: (l: string) => void) => Promise<number | null> } | null = null
export function setModSteamCmd(o: typeof steamcmdOverride) { steamcmdOverride = o }

// Downloads the server's mods that are on and missing or out of date (all of them with force).
// Steam's update times decide "out of date" when Steam can be reached; otherwise only missing
// ones are fetched
export async function downloadMods(ctx: CoreContext, s: StoredServer, o: { force?: boolean; onLine?: (l: string) => void } = {}): Promise<{ success: boolean; downloaded: string[]; failed: string[]; message?: string }> {
  const say = o.onLine || (() => undefined)
  const on = new Set(readOverrides(ctx, s).mods.filter(m => m.enabled).map(m => workshopIdOfKey(m.key)).filter((x): x is string => !!x))
  const ids = s.mods.map(m => m.id).filter(id => on.has(id))
  if (!ids.length) return { success: true, downloaded: [], failed: [] }
  let latest = new Map<string, number | undefined>()
  try { latest = new Map((await workshopDetails(ids)).map(i => [i.id, i.updatedAt])) } catch { say('Steam couldn\'t be asked for mod updates; only missing mods are downloaded.') }
  const need = ids.filter(id => {
    if (o.force) return true
    const m = markerOf(s, id)
    if (!m || !existsSync(join(modDir(s, id), 'modinfo.lua'))) return true
    const up = latest.get(id)
    return !!up && (!m.updatedAt || up > m.updatedAt)
  })
  if (!need.length) return { success: true, downloaded: [], failed: [] }
  const cache = workshopCacheDir(ctx)
  mkdirSync(cache, { recursive: true })
  say(`Downloading ${need.length} mod${need.length === 1 ? '' : 's'} from the Workshop...`)
  const exe = await (steamcmdOverride ? steamcmdOverride.exe() : ensureSteamCmd(ctx.steamcmdDir))
  const run = steamcmdOverride ? steamcmdOverride.run : runSteamCmd
  const lines: string[] = []
  await exclusive(() => run(exe, workshopItemArgs(DST_CLIENT_APP_ID, cache, need), l => { lines.push(l); const n = steamcmdNote(l); if (n) say(n) }))
  const downloaded: string[] = []
  const failed: string[] = []
  for (const id of need) {
    const item = join(cache, 'steamapps', 'workshop', 'content', String(DST_CLIENT_APP_ID), id)
    const ok = lines.some(l => l.includes(`Downloaded item ${id}`)) && existsSync(item)
    if (!ok) { failed.push(id); continue }
    try { installFrom(item, modDir(s, id), latest.get(id)); downloaded.push(id) } catch (e) { failed.push(id); say(`Mod ${id}: ${errorText(e)}`) }
  }
  // names and sides from the mods' own files
  const fresh = getServer(ctx, s.id)
  for (const m of fresh.mods) { const info = modInfoOf(fresh, m.id); if (info) m.side = info.side }
  saveServer(ctx, fresh)
  const names = (l: string[]) => l.map(id => fresh.mods.find(m => m.id === id)?.title || id).join(', ')
  return {
    success: !failed.length, downloaded, failed,
    ...(failed.length ? { message: `These mods couldn't be downloaded: ${names(failed)}. Check that they still exist on the Workshop, then try again.` } : {}),
  }
}

// dedicated_server_mods_setup.lua (one file for the whole install): the mods of the online
// servers that have a token, so the game can update them itself too. Lines a person added stay
export function writeSetupFile(ctx: CoreContext, installDir: string) {
  const p = join(installDir, ...MODS_SETUP_FILE.split('/'))
  if (!existsSync(join(installDir, 'mods'))) return
  const ids = new Set<string>()
  for (const s of listServers(ctx)) {
    if (s.installDir !== installDir || s.access !== 'internet' || !storedToken(ctx, s).token) continue
    const on = new Set(readOverrides(ctx, s).mods.filter(m => m.enabled).map(m => m.key))
    for (const m of s.mods) if (on.has(modKeyOf(m.id)) && WORKSHOP_ID.test(m.id)) ids.add(m.id)
  }
  const before = existsSync(p) ? readFileSync(p, 'utf-8') : ''
  const cur = readModsSetup(before)
  const want = [...ids].sort()
  if (cur.collections.length === 0 && cur.mods.slice().sort().join() === want.join() && (want.length || !before.includes('ServerModSetup('))) return
  writeFileAtomic(p, writeModsSetup(before, { mods: want, collections: [] }))
}
