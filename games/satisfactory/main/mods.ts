// Server mods from ficsit.app (the Satisfactory Mod Repository): search, install with every
// dependency (SML, the mod loader, included), update, remove. Files go where ficsit.app's own
// tools put them (shared/modFiles.ts), checked against the sha256 ficsit.app lists, written by
// the core's plan executor (so a change can be undone, and a crash half way is put back).
// Only while the server is stopped: it loads its mods when it starts.
//
// Players need the same mods (same versions) as the server, or the game won't let them join:
// the share code carries the list (share.ts), and the Play tab compares it with the player's
// own mods. Installing them on the player's PC from here is planned.

import { app } from 'electron'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { userAgentFor } from '../../../shared/brand'
import { httpRequest } from '../../../core/main/net/http'
import { executePlan, listUndo, undoLatestPlan } from '../../../core/main/mods/planExecutor'
import { readZip } from '../../../shared/mods/thunderstore/zip'
import { downloadUrl, FICSIT_API, FICSIT_HOSTS, MOD_REFERENCE, parseSearch, parseVersions, readGameBuild, SEARCH_QUERY, searchVariables, VERSIONS_QUERY, type ModVersion } from '../shared/ficsit'
import { planChanges, resolveMods } from '../shared/resolver'
import { modOps, scanMods, type InstalledMod, type ModToWrite } from '../shared/modFiles'
import { SERVER_MOD_TARGET } from '../shared/constants'
import type { StoredServer } from '../shared/storedServer'
import { loadModsFile, saveModsFile } from './store'
import { downloadsDir, installPaths, modsFile, platformOf, undoDir } from './paths'

const ua = () => { try { return userAgentFor(app.getVersion()) } catch { return userAgentFor('0.0.0') } }

async function gql(query: string, variables: Record<string, unknown>): Promise<unknown> {
  const r = await httpRequest(FICSIT_API, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': ua() },
    body: JSON.stringify({ query, variables }), allowHosts: FICSIT_HOSTS, maxBytes: 8 * 1024 * 1024, timeoutMs: 30_000,
  })
  if (r.status !== 200) throw new Error(`ficsit.app didn't answer (${r.status}). Try again in a bit.`)
  return JSON.parse(new TextDecoder().decode(r.body))
}

export async function searchMods(query: string, page: number) {
  return parseSearch(await gql(SEARCH_QUERY, searchVariables(query, page)))
}

// versions for a few minutes, so one resolve doesn't ask for SML twenty times
const versionCache = new Map<string, { at: number; v: Awaited<ReturnType<typeof fetchVersions>> }>()
async function fetchVersions(reference: string) {
  return parseVersions(await gql(VERSIONS_QUERY, { ref: reference }))
}
export async function modInfo(reference: string) {
  if (!MOD_REFERENCE.test(reference)) throw new Error("That isn't a mod reference.")
  const c = versionCache.get(reference)
  if (c && Date.now() - c.at < 5 * 60_000) return c.v
  const v = await fetchVersions(reference)
  versionCache.set(reference, { at: Date.now(), v })
  return v
}
const versionsOf = async (reference: string): Promise<ModVersion[] | null> => (await modInfo(reference))?.versions ?? null

export function gameBuildOf(ctx: CoreContext, s: StoredServer) {
  const p = installPaths(ctx, s.installDir).versionFile
  return readGameBuild(existsSync(p) ? readFileSync(p, 'utf-8') : undefined)
}

/** Mods in a Mods folder (the server's, or the game's on this PC: read only). */
export function scanModsDir(modsDir: string): InstalledMod[] {
  if (!existsSync(modsDir)) return []
  const entries: Array<{ location: string; files: string[] }> = []
  for (const root of ['', 'GameFeatures']) {
    const dir = root ? join(modsDir, root) : modsDir
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir)) {
      if (root === '' && name === 'GameFeatures') continue
      try {
        if (!statSync(join(dir, name)).isDirectory()) continue
        entries.push({ location: root ? `${root}/${name}` : name, files: readdirSync(join(dir, name)) })
      } catch { /* gone */ }
    }
  }
  return scanMods(entries, rel => { try { return readFileSync(join(modsDir, ...rel.split('/')), 'utf-8').slice(0, 256 * 1024) } catch { return undefined } })
}

export function modState(ctx: CoreContext, s: StoredServer) {
  const p = installPaths(ctx, s.installDir)
  const installed = scanModsDir(p.modsDir)
  const wanted = loadModsFile(ctx, s.id).wanted
  const last = listUndo(undoDir(ctx)).find(u => u.target === p.modsDir)
  return { installed, wanted, gameBuild: gameBuildOf(ctx, s), target: SERVER_MOD_TARGET[platformOf(ctx)], modsDir: p.modsDir, ...(last ? { undo: { id: last.id, label: last.label || 'The last mod change', at: last.createdAt } } : {}) }
}

/** A version's file for one target, from the download folder or ficsit.app, checked by sha256. */
async function fileFor(ctx: CoreContext, reference: string, v: ModVersion, target: string): Promise<{ bytes: Uint8Array; hash: string }> {
  const f = v.targets.find(t => t.name === target)
  if (!f) throw new Error(`${reference} ${v.version} has no file for this server.`)
  const dir = downloadsDir(ctx)
  const cached = join(dir, `${reference}-${v.version.replace(/[^0-9A-Za-z.+-]/g, '_')}-${target}.smod`)
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
  if (existsSync(cached)) {
    const b = new Uint8Array(readFileSync(cached))
    if (!f.hash || sha(b) === f.hash) return { bytes: b, hash: f.hash || sha(b) }
  }
  const r = await httpRequest(downloadUrl(f), { headers: { 'User-Agent': ua() }, allowHosts: FICSIT_HOSTS, maxBytes: 1024 * 1024 * 1024, timeoutMs: 600_000 })
  if (r.status !== 200) throw new Error(`Downloading ${reference} ${v.version} failed (${r.status}).`)
  const got = sha(r.body)
  if (f.hash && got !== f.hash) throw new Error(`The download of ${reference} ${v.version} doesn't match what ficsit.app lists for it, so it wasn't installed. Try again.`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${cached}.tmp`, r.body)
  renameSync(`${cached}.tmp`, cached)
  return { bytes: r.body, hash: got }
}

export interface ModChangeResult {
  added: string[]
  updated: Array<{ reference: string; from: string; to: string }>
  removed: string[]
  versions: Record<string, string>
}

/**
 * Makes the server's mods the ones wanted (plus their dependencies): resolves versions against
 * the server's game build, downloads what's new, writes it all as one undoable change.
 * update: newest versions; otherwise installed versions are kept where they still fit.
 */
export async function applyMods(ctx: CoreContext, s: StoredServer, wanted: string[], o: { update?: boolean; onLine?: (l: string) => void } = {}): Promise<ModChangeResult> {
  const p = installPaths(ctx, s.installDir)
  const build = gameBuildOf(ctx, s)
  if (!build) throw new Error("The server's version can't be read. Install the server first.")
  const target = SERVER_MOD_TARGET[platformOf(ctx)]
  const installed = scanModsDir(p.modsDir)
  // mods put there by hand (no marker) are left alone
  const managed = installed.filter(i => i.hash)
  const installedVersions = Object.fromEntries(managed.filter(i => i.version).map(i => [i.reference, i.version!]))
  let next: Record<string, ModVersion> = {}
  if (wanted.length) {
    o.onLine?.('Working out versions and dependencies...')
    const r = await resolveMods({ wanted: wanted.map(reference => ({ reference })), versionsOf, gameBuild: build.changelist, targets: [target], ...(o.update ? {} : { preferred: installedVersions }) })
    if (!r.ok) throw new Error(r.problem)
    next = r.mods
  }
  const changes = planChanges(installedVersions, next)
  // a managed mod whose version can't be read is written again
  for (const m of managed) if (!m.version && next[m.reference] && !changes.add.includes(m.reference)) changes.add.push(m.reference)
  const write: ModToWrite[] = []
  for (const ref of [...changes.add, ...changes.update.map(u => u.reference)]) {
    const v = next[ref]
    o.onLine?.(`Downloading ${ref} ${v.version}...`)
    const { bytes, hash } = await fileFor(ctx, ref, v, target)
    write.push({ reference: ref, hash, files: readZip(bytes, { maxTotalBytes: 4 * 1024 * 1024 * 1024 }) })
  }
  const remove = managed.filter(i => changes.remove.includes(i.reference))
  if (write.length || remove.length) {
    o.onLine?.('Writing the files...')
    mkdirSync(p.modsDir, { recursive: true })
    await executePlan({ target: { kind: 'game', dir: p.modsDir }, ops: modOps(write, remove, installed) }, {
      allowedRoots: [p.modsDir], undoDir: undoDir(ctx), label: `Mods on ${s.name}`, keep: existsSync(modsFile(ctx, s.id)) ? [modsFile(ctx, s.id)] : [],
    })
  }
  saveModsFile(ctx, s.id, { wanted })
  return { added: changes.add, updated: changes.update, removed: changes.remove, versions: Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v.version])) }
}

export async function undoLastModChange(ctx: CoreContext, s: StoredServer) {
  const p = installPaths(ctx, s.installDir)
  const last = listUndo(undoDir(ctx))[0]
  if (!last || last.target !== p.modsDir) throw new Error('There is no mod change on this server to undo.')
  await undoLatestPlan(undoDir(ctx), last.id)
}

/** The game on this PC: its mods (read only), to compare with a friend's code. */
export function clientMods(gameDir: string): InstalledMod[] {
  return scanModsDir(join(gameDir, 'FactoryGame', 'Mods'))
}
