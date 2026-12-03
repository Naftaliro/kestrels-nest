// Server mods, the official 1.0 way (Windows dedicated server only, Pocketpair calls it
// experimental): a Workshop item (a folder with Info.json) goes into the server's
// Mods/Workshop folder, and Mods/PalModSettings.ini lists which ones are on. The server
// deploys them itself on its next start. The app copies items from the Workshop downloads of
// your own Palworld (subscribe in Steam first) and turns them on and off; every file change
// goes through the core's plan executor (allowed folders only, undoable).

import { existsSync, readFileSync, readdirSync } from 'fs'
import { join, basename } from 'path'
import type { CoreContext, ModFileOp } from '../../../shared/games/types'
import { executePlan } from '../../../core/main/mods/planExecutor'
import { steamLibraries } from '../../../core/main/steam/steamcmd'
import { parseModInfo, parseModSettings, writeModSettings, modSide, missingDependencies, serverModSupport, type ModInfo } from '../shared/mods'
import { serverPaths, workshopContentDir } from '../shared/paths'
import type { StoredServer } from '../shared/storedServer'
import { undoDir } from './paths'
import { platformOf } from './settingsFile'

export interface ServerMod {
  folder: string
  packageName: string
  name: string
  version?: string
  author?: string
  enabled: boolean
  side: ReturnType<typeof modSide>
  missing: string[]
  problem?: string
}

export interface WorkshopItem { workshopId: string; dir: string; packageName?: string; name: string; version?: string; problem?: string; side?: ReturnType<typeof modSide> }

function readInfo(dir: string): { info?: ModInfo; problem?: string } {
  const p = join(dir, 'Info.json')
  if (!existsSync(p)) return { problem: 'No Info.json: not a Palworld 1.0 mod folder.' }
  try { return parseModInfo(readFileSync(p, 'utf-8')) } catch { return { problem: "Info.json couldn't be read." } }
}

export function modState(ctx: CoreContext, s: StoredServer) {
  const support = serverModSupport(platformOf(ctx))
  const sp = serverPaths(platformOf(ctx), s.installDir)
  const settingsText = existsSync(sp.modSettings) ? readFileSync(sp.modSettings, 'utf-8') : ''
  const settings = parseModSettings(settingsText)
  const folders = existsSync(sp.workshopDir) ? readdirSync(sp.workshopDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : []
  const mods: ServerMod[] = []
  for (const folder of folders) {
    const r = readInfo(join(sp.workshopDir, folder))
    if (!r.info) { mods.push({ folder, packageName: folder, name: folder, enabled: false, side: { side: 'unknown', reason: '', confidence: 'guess' }, missing: [], problem: r.problem }); continue }
    mods.push({
      folder, packageName: r.info.PackageName, name: r.info.ModName || r.info.PackageName, ...(r.info.Version ? { version: r.info.Version } : {}),
      ...(r.info.Author ? { author: r.info.Author } : {}),
      enabled: settings.enabled && settings.activeMods.includes(r.info.PackageName), side: modSide(r.info), missing: [],
    })
  }
  for (const m of mods) {
    const r = readInfo(join(sp.workshopDir, m.folder))
    if (r.info) m.missing = missingDependencies(r.info, mods.map(x => x.packageName))
  }
  return { support, masterOn: settings.enabled, mods, settingsExists: !!settingsText, workshopDir: sp.workshopDir }
}

async function runOps(ctx: CoreContext, s: StoredServer, ops: ModFileOp[], label: string, sourceRoots: string[] = []) {
  const modsRoot = join(s.installDir, 'Mods')
  return executePlan({ target: { kind: 'game', dir: modsRoot }, ops }, { allowedRoots: [modsRoot], sourceRoots, undoDir: undoDir(ctx), label, os: ctx.os === 'win32' ? 'windows' : 'linux' })
}

function settingsOps(ctx: CoreContext, s: StoredServer, change: (cur: ReturnType<typeof parseModSettings>) => ReturnType<typeof parseModSettings>): ModFileOp {
  const sp = serverPaths(platformOf(ctx), s.installDir)
  const text = existsSync(sp.modSettings) ? readFileSync(sp.modSettings, 'utf-8') : '[PalModSettings]\r\nbGlobalEnableMod=False\r\nWorkshopRootDir=\r\nConfigVersion=1.0\r\n'
  const next = writeModSettings(text, change(parseModSettings(text)))
  return { op: 'write', path: sp.modSettings, bytesBase64: Buffer.from(next, 'utf-8').toString('base64') }
}

function needWindows(ctx: CoreContext) {
  const sup = serverModSupport(platformOf(ctx))
  if (!sup.workshop) throw new Error(sup.reason)
}

export async function setModEnabled(ctx: CoreContext, s: StoredServer, packageName: string, on: boolean) {
  needWindows(ctx)
  if (!/^[A-Za-z0-9_.-]+$/.test(packageName)) throw new Error("That isn't a mod.")
  return runOps(ctx, s, [settingsOps(ctx, s, cur => {
    const list = cur.activeMods.filter(m => m !== packageName)
    if (on) list.push(packageName)
    return { ...cur, activeMods: list, enabled: list.length > 0 }
  })], `${on ? 'Turn on' : 'Turn off'} ${packageName}`)
}

export async function setAllMods(ctx: CoreContext, s: StoredServer, on: boolean) {
  needWindows(ctx)
  return runOps(ctx, s, [settingsOps(ctx, s, cur => ({ ...cur, enabled: on }))], on ? 'Turn mods on' : 'Turn all mods off')
}

// The Workshop items your own Palworld downloaded (subscribe in Steam), in every library
export async function workshopItems(ctx: CoreContext): Promise<WorkshopItem[]> {
  const plat = platformOf(ctx)
  const out: WorkshopItem[] = []
  for (const lib of await steamLibraries().catch(() => [] as string[])) {
    const dir = workshopContentDir(plat, lib)
    if (!existsSync(dir)) continue
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || !/^\d{1,20}$/.test(e.name)) continue
      const r = readInfo(join(dir, e.name))
      out.push({ workshopId: e.name, dir: join(dir, e.name), name: r.info?.ModName || r.info?.PackageName || `Workshop item ${e.name}`, ...(r.info ? { packageName: r.info.PackageName, side: modSide(r.info) } : {}), ...(r.info?.Version ? { version: r.info.Version } : {}), ...(r.problem ? { problem: r.problem } : {}) })
    }
  }
  return out
}

// a folder copied file by file (the plan executor copies files, each one undoable)
export function copyTreeOps(from: string, to: string, depth = 0): ModFileOp[] {
  if (depth > 12) throw new Error('That mod folder is nested too deep.')
  const ops: ModFileOp[] = [{ op: 'mkdir', path: to }]
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue
    if (e.isDirectory()) ops.push(...copyTreeOps(join(from, e.name), join(to, e.name), depth + 1))
    else if (e.isFile()) ops.push({ op: 'copy', from: join(from, e.name), to: join(to, e.name) })
  }
  return ops
}

// Copies a Workshop item into the server's Mods/Workshop/<id> and turns it on
export async function addWorkshopItem(ctx: CoreContext, s: StoredServer, workshopId: string) {
  needWindows(ctx)
  const item = (await workshopItems(ctx)).find(i => i.workshopId === workshopId)
  if (!item) throw new Error("That item isn't in your Workshop downloads. Subscribe to it in Steam and let Steam download it first.")
  if (!item.packageName) throw new Error(item.problem || "That item isn't a Palworld 1.0 mod.")
  const sp = serverPaths(platformOf(ctx), s.installDir)
  const to = join(sp.workshopDir, workshopId)
  const ops: ModFileOp[] = [{ op: 'mkdir', path: sp.workshopDir }]
  if (existsSync(to)) ops.push({ op: 'delete', path: to })
  ops.push(...copyTreeOps(item.dir, to))
  ops.push(settingsOps(ctx, s, cur => ({ ...cur, enabled: true, activeMods: [...cur.activeMods.filter(m => m !== item.packageName), item.packageName!] })))
  return runOps(ctx, s, ops, `Add ${item.name}`, [item.dir])
}

export async function removeServerMod(ctx: CoreContext, s: StoredServer, folder: string) {
  needWindows(ctx)
  const st = modState(ctx, s)
  const m = st.mods.find(x => x.folder === folder)
  if (!m || basename(folder) !== folder) throw new Error("That mod isn't on this server.")
  return runOps(ctx, s, [
    { op: 'delete', path: join(st.workshopDir, folder) },
    settingsOps(ctx, s, cur => { const list = cur.activeMods.filter(x => x !== m.packageName); return { ...cur, activeMods: list, enabled: cur.enabled && list.length > 0 } }),
  ], `Remove ${m.name}`)
}
