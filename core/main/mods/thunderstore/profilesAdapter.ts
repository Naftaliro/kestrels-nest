// Mod profiles for any BepInEx game on Thunderstore (GameMain.profiles), moved from the Valheim
// module: client profiles in <profiles>/<id> (r2modman layout, kestrels-nest-mods.json), Vanilla =
// no active profile. The core's ProfileService adds the rules every game shares (names,
// Vanilla, turn all off, share codes, last working setup, find the broken mod).
//
// Ids: 'p-xxxx' for client profiles. A game may accept more ids for sets that aren't listed
// (Valheim: 'server:s-xxxx', a server's own mods) through `extraSet`.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { join, relative, sep, normalize } from 'path'
import type { CoreContext, HostPlatform } from '../../../../shared/games/types'
import type { CrashReport, ModProfilesAdapter, ProfileMod, ProfileSnapshot, ProfileSpec, WatchTarget } from '../../../../shared/mods/types'
import { parseDependencyString } from '../../../../shared/mods/thunderstore/packages'
import { isExportableProfileFile } from '../../../../shared/mods/thunderstore/profileCode'
import { readBepInExLog, type LogModRef } from '../../../../shared/mods/thunderstore/crashLog'
import { readSet, writeSet, newClientProfileId, isProfileId, setEnabled, installMods, installLoader, removeMod, importProfile, type ModDeps, type SetRef } from './modSets'
import { sharedConfigs, mergeConfigs } from './cfgShare'

const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024

export const modName = (fullName: string) => fullName.split('-').slice(1).join('-').replace(/_/g, ' ') || fullName

export interface BepInExProfilesOptions {
  depsOf(ctx: CoreContext): ModDeps
  profilesDir(ctx: CoreContext): string
  profileDir(ctx: CoreContext, id: string): string
  // the profile Play uses (null = Vanilla)
  getActive(ctx: CoreContext): string | null
  setActive(ctx: CoreContext, id: string | null): void
  // sets that aren't client profiles but take part in updates and crash reading
  extraSet?(id: string, ctx: CoreContext): { ref: SetRef; dir: string } | null
  watchTargets?(ctx: CoreContext): Promise<WatchTarget[]>
  clientProcessNames(os: HostPlatform): string[]
  cleanMinutes?: { client: number; server: number }
  updateAdvice?: ModProfilesAdapter['updateAdvice']
  // a profile that came in with a code becomes the one Play uses (client-hosted games: the
  // code is "the lobby's mods", and the next thing anyone does is play with them)
  activateOnImport?: boolean
}

// what a mod needs, from the manifest.json Thunderstore ships in its plugin folder (the
// .old one when it's turned off), so no download or index is needed
function requiresOf(dir: string, fullName: string, loader: string): string[] {
  for (const f of ['manifest.json', 'manifest.json.old']) {
    const p = join(dir, 'BepInEx', 'plugins', fullName, f)
    if (!existsSync(p)) continue
    try {
      const m = JSON.parse(readFileSync(p, 'utf-8').replace(/^﻿/, '')) as { dependencies?: unknown }
      return (Array.isArray(m.dependencies) ? m.dependencies : []).map(d => parseDependencyString(String(d))?.fullName).filter((x): x is string => !!x && x !== loader)
    } catch { return [] }
  }
  return []
}

export function filesUnder(dir: string, rel: string): string[] {
  const full = join(dir, rel)
  if (!existsSync(full)) return []
  const out: string[] = []
  const walk = (p: string) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const f = join(p, e.name)
      if (e.isDirectory()) walk(f)
      else out.push(relative(dir, f).split(sep).join('/'))
    }
  }
  if (statSync(full).isDirectory()) walk(full)
  return out
}

function dllsOf(dir: string, dirs: string[]): string[] {
  return dirs.flatMap(d => filesUnder(dir, d)).map(f => f.split('/').pop()!).filter(f => /\.dll(\.old)?$/i.test(f)).map(f => f.replace(/\.dll(\.old)?$/i, ''))
}

export function bepinexProfiles(o: BepInExProfilesOptions): ModProfilesAdapter & { dirOf(ctx: CoreContext, id: string): string } {
  const refOf = (id: string, ctx: CoreContext): { ref: SetRef; dir: string } => {
    if (isProfileId(id)) return { ref: { kind: 'client', id }, dir: o.profileDir(ctx, id) }
    const extra = o.extraSet?.(id, ctx)
    if (extra) return extra
    throw new Error('That mod profile is gone.')
  }
  const mustHave = (ctx: CoreContext, id: string): string => {
    const { dir } = refOf(id, ctx)
    if (!existsSync(dir)) throw new Error('That mod profile is gone.')
    return dir
  }
  const loaderOf = (ctx: CoreContext) => o.depsOf(ctx).community.loader.fullName

  const adapter: ModProfilesAdapter & { dirOf(ctx: CoreContext, id: string): string } = {
    dirOf: (ctx, id) => refOf(id, ctx).dir,
    list: async (ctx) => {
      const root = o.profilesDir(ctx)
      if (!existsSync(root)) return []
      return readdirSync(root).filter(isProfileId).map(id => {
        const s = readSet(o.profileDir(ctx, id))
        return { id, name: s.name, createdAt: s.createdAt, mods: s.mods.length, enabledMods: s.mods.filter(m => m.enabled).length, ...(s.temporary ? { temporary: true } : {}) }
      }).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    },
    active: async (ctx) => {
      const a = o.getActive(ctx)
      return a && isProfileId(a) && existsSync(o.profileDir(ctx, a)) ? a : null
    },
    activate: async (id, ctx) => {
      if (id !== null) { if (!isProfileId(id)) throw new Error('Pick a profile.'); mustHave(ctx, id) }
      o.setActive(ctx, id)
    },
    create: async (name, ctx) => {
      const id = newClientProfileId()
      const dir = o.profileDir(ctx, id)
      mkdirSync(dir, { recursive: true })
      writeSet(dir, { name, createdAt: new Date().toISOString(), mods: [] })
      return id
    },
    rename: async (id, name, ctx) => {
      const dir = mustHave(ctx, id)
      writeSet(dir, { ...readSet(dir), name })
    },
    duplicate: async (id, name, ctx, opt) => {
      const src = mustHave(ctx, id)
      const nid = newClientProfileId()
      const dst = o.profileDir(ctx, nid)
      cpSync(src, dst, { recursive: true })
      const s = readSet(dst)
      delete s.temporary
      writeSet(dst, { ...s, name, createdAt: new Date().toISOString(), ...(opt?.temporary ? { temporary: true } : {}) })
      return nid
    },
    remove: async (id, ctx) => {
      if (!isProfileId(id)) throw new Error('Pick a profile.')
      rmSync(o.profileDir(ctx, id), { recursive: true, force: true })
      if (o.getActive(ctx) === id) o.setActive(ctx, null)
    },
    mods: async (id, ctx) => {
      const dir = mustHave(ctx, id)
      const set = readSet(dir)
      const names = new Set(set.mods.map(m => m.fullName))
      const loader = loaderOf(ctx)
      return set.mods.map((m): ProfileMod => ({
        id: m.fullName, name: modName(m.fullName), version: m.version, enabled: m.enabled, source: 'thunderstore',
        requires: requiresOf(dir, m.fullName, loader).filter(r => names.has(r)),
      }))
    },
    setEnabled: async (id, changes, ctx) => {
      const { ref, dir } = refOf(id, ctx)
      mustHave(ctx, id)
      const d = o.depsOf(ctx)
      for (const m of readSet(dir).mods) {
        if (m.fullName in changes && m.enabled !== changes[m.fullName]) await setEnabled(d, ref, m.fullName, changes[m.fullName])
      }
    },
    exportSpec: async (id, ctx) => {
      const dir = mustHave(ctx, id)
      const s = readSet(dir)
      return {
        name: s.name,
        mods: [
          ...(s.loader ? [{ id: loaderOf(ctx), name: 'Mod loader (BepInEx)', version: s.loader, enabled: true, source: 'thunderstore' as const }] : []),
          ...s.mods.map(m => ({ id: m.fullName, name: modName(m.fullName), version: m.version, enabled: m.enabled, source: 'thunderstore' as const })),
        ],
        configs: Object.fromEntries(Object.entries(sharedConfigs(dir)).map(([f, v]) => [f, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)]))])),
      } satisfies ProfileSpec
    },
    importSpec: async (spec, ctx) => {
      const id = await adapter.create(spec.name, ctx)
      const dir = o.profileDir(ctx, id)
      const loader = loaderOf(ctx)
      const ts = spec.mods.filter(m => m.source === 'thunderstore')
      try {
        const r = await importProfile(o.depsOf(ctx), { kind: 'client', id }, { name: spec.name, mods: ts.map(m => ({ fullName: m.id, version: m.version || '', enabled: m.enabled })).filter(m => m.version), files: [] })
        // mods without a version: the newest
        const loose = ts.filter(m => !m.version && m.id !== loader)
        if (loose.length) await installMods(o.depsOf(ctx), { kind: 'client', id }, loose.map(m => m.id), 'latest')
        const merged = mergeConfigs(dir, spec.configs || {})
        writeSet(dir, { ...readSet(dir), name: spec.name })
        if (o.activateOnImport) o.setActive(ctx, id)
        return { id, notes: [...r.notes, ...(merged ? [`Settings for ${merged} mod${merged === 1 ? '' : 's'} came along.`] : []), ...(o.activateOnImport ? ['Play now uses it.'] : [])] }
      } catch (e) {
        rmSync(dir, { recursive: true, force: true })
        throw e
      }
    },
    snapshot: async (id, ctx) => {
      const dir = mustHave(ctx, id)
      const s = readSet(dir)
      const files: ProfileSnapshot['files'] = []
      let total = 0
      for (const rel of filesUnder(dir, join('BepInEx', 'config'))) {
        if (!isExportableProfileFile(rel)) continue
        const data = readFileSync(join(dir, rel))
        total += data.length
        if (total > MAX_SNAPSHOT_BYTES) break
        files.push({ path: rel, dataBase64: data.toString('base64') })
      }
      return {
        profileId: id, takenAt: new Date().toISOString(),
        mods: [
          ...(s.loader ? [{ id: loaderOf(ctx), version: s.loader, enabled: true, name: 'Mod loader' }] : []),
          ...s.mods.map(m => ({ id: m.fullName, version: m.version, enabled: m.enabled, name: modName(m.fullName) })),
        ],
        files,
      }
    },
    restoreSnapshot: async (id, snap, ctx) => {
      const dir = mustHave(ctx, id)
      const { ref } = refOf(id, ctx)
      const d = o.depsOf(ctx)
      const LOADER = d.community.loader.fullName
      const notes: string[] = []
      const want = snap.mods.filter(m => m.id !== LOADER)
      const loader = snap.mods.find(m => m.id === LOADER)
      const cur = readSet(dir)
      if (loader?.version && cur.loader !== loader.version) { await installLoader(d, ref, loader.version); notes.push(`Mod loader back to ${loader.version}.`) }
      // mods that weren't there go, ones at another version go back to the old one (downloads,
      // or the app's download cache)
      for (const m of cur.mods.filter(x => !want.some(w => w.id === x.fullName))) {
        await removeMod(d, ref, m.fullName)
        notes.push(`${modName(m.fullName)} removed (it came later).`)
      }
      const changed = want.filter(w => w.version && readSet(dir).mods.find(x => x.fullName === w.id)?.version !== w.version)
      if (changed.length) {
        await installMods(d, ref, changed.map(w => `${w.id}-${w.version}`), 'exact', { asRoot: true })
        notes.push(`${changed.length} mod${changed.length === 1 ? '' : 's'} back to the version that worked.`)
      }
      const now = readSet(dir).mods
      const switches = Object.fromEntries(want.filter(w => now.some(x => x.fullName === w.id)).map(w => [w.id, w.enabled]))
      await adapter.setEnabled(id, switches, ctx)
      // settings files as they were (only inside BepInEx/config)
      for (const f of snap.files) {
        const rel = normalize(f.path).split(sep).join('/')
        if (!rel.startsWith('BepInEx/config/') || rel.includes('..') || !isExportableProfileFile(rel)) continue
        const p = join(dir, rel)
        mkdirSync(join(p, '..'), { recursive: true })
        writeFileSync(p, Buffer.from(f.dataBase64, 'base64'))
      }
      if (snap.files.length) notes.push('Mod settings are back as they were.')
      return { notes }
    },
    ...(o.watchTargets ? { watchTargets: o.watchTargets } : {}),
    clientProcessNames: o.clientProcessNames,
    cleanMinutes: o.cleanMinutes ?? { client: 10, server: 20 },
    readCrash: async (target, since, ctx) => readCrash(ctx, target.profileId, since, (c, id) => refOf(id, c).dir),
    ...(o.updateAdvice ? { updateAdvice: o.updateAdvice } : {}),
  }
  return adapter
}

// LogOutput.log of a set; null when there's none, or it's older than the session (BepInEx
// rewrites it on every start)
export function readCrash(ctx: CoreContext, profileId: string | null, since: number | null, dirOf: (ctx: CoreContext, id: string) => string): CrashReport | null {
  if (!profileId) return null
  let dir: string
  try { dir = dirOf(ctx, profileId) } catch { return null }
  const log = join(dir, 'BepInEx', 'LogOutput.log')
  if (!existsSync(log)) return null
  if (since !== null && statSync(log).mtimeMs < since - 60_000) return null
  const set = readSet(dir)
  const mods: LogModRef[] = set.mods.map(m => ({ id: m.fullName, name: modName(m.fullName), dlls: dllsOf(dir, m.dirs) }))
  const text = readFileSync(log, 'utf-8')
  return { ...readBepInExLog(text.length > 8 * 1024 * 1024 ? text.slice(-8 * 1024 * 1024) : text, mods), logFile: log }
}
