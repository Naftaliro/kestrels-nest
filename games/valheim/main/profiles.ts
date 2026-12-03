// Valheim's mod profiles for the core (GameMain.profiles): the client profiles in
// profiles/<id> (r2modman layout, gamehub-mods.json) as they always were, with Vanilla = no
// active profile (valheim.json activeProfile null). The core adds the rules every game shares
// (names, Vanilla, turn all off, share codes, last working setup, find the broken mod).
//
// Ids: 'p-xxxx' for client profiles. 'server:s-xxxx' is accepted by mods / setEnabled /
// snapshot / restoreSnapshot / readCrash for a server's own mod set (its updates and last
// working setup), never listed.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { join, relative, sep, normalize } from 'path'
import type { CoreContext, HostPlatform } from '../../../shared/games/types'
import type { CrashReport, ModProfilesAdapter, ProfileMod, ProfileSnapshot, ProfileSpec, WatchTarget } from '../../../shared/mods/types'
import { BEPINEX_PACK_FULL_NAME, VALHEIM_SERVER_APP_ID } from '../shared/constants'
import { parseDependencyString } from '../shared/thunderstore'
import { isExportableProfileFile } from '../shared/r2modmanProfile'
import { readBepInExLog, type LogModRef } from '../shared/crashLog'
import { readSet, writeSet, newClientProfileId, isProfileId, setEnabled, installMods, installLoader, removeMod, importProfile, type ModDeps, type SetRef } from './mods'
import { loadSettings, saveSettings, listServers } from './store'
import { profileDir, profilesDir, serverModsDir } from './paths'
import { sharedConfigs, mergeConfigs } from './share'
import { isServerId } from '../shared/storedServer'

const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024

export const modName = (fullName: string) => fullName.split('-').slice(1).join('-').replace(/_/g, ' ') || fullName

function refOf(id: string): SetRef {
  const raw: string = id
  if (isProfileId(raw)) return { kind: 'client', id: raw }
  const s = id.startsWith('server:') ? id.slice(7) : ''
  if (isServerId(s)) return { kind: 'server', id: s }
  throw new Error('That mod profile is gone.')
}

function dirOf(ctx: CoreContext, id: string): string {
  const r = refOf(id)
  return r.kind === 'client' ? profileDir(ctx, r.id) : serverModsDir(ctx, r.id)
}

function mustHave(ctx: CoreContext, id: string): string {
  const dir = dirOf(ctx, id)
  if (!existsSync(dir)) throw new Error('That mod profile is gone.')
  return dir
}

// what a mod needs, from the manifest.json Thunderstore ships in its plugin folder (the
// .old one when it's turned off), so no download or index is needed
function requiresOf(dir: string, fullName: string): string[] {
  for (const f of ['manifest.json', 'manifest.json.old']) {
    const p = join(dir, 'BepInEx', 'plugins', fullName, f)
    if (!existsSync(p)) continue
    try {
      const m = JSON.parse(readFileSync(p, 'utf-8').replace(/^﻿/, '')) as { dependencies?: unknown }
      return (Array.isArray(m.dependencies) ? m.dependencies : []).map(d => parseDependencyString(String(d))?.fullName).filter((x): x is string => !!x && x !== BEPINEX_PACK_FULL_NAME)
    } catch { return [] }
  }
  return []
}

function filesUnder(dir: string, rel: string): string[] {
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

export function valheimProfiles(depsOf: (ctx: CoreContext) => ModDeps): ModProfilesAdapter {
  const adapter: ModProfilesAdapter = {
    list: async (ctx) => {
      const root = profilesDir(ctx)
      if (!existsSync(root)) return []
      return readdirSync(root).filter(isProfileId).map(id => {
        const s = readSet(profileDir(ctx, id))
        return { id, name: s.name, createdAt: s.createdAt, mods: s.mods.length, enabledMods: s.mods.filter(m => m.enabled).length, ...(s.temporary ? { temporary: true } : {}) }
      }).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    },
    active: async (ctx) => {
      const a = loadSettings(ctx).activeProfile
      return a && isProfileId(a) && existsSync(profileDir(ctx, a)) ? a : null
    },
    activate: async (id, ctx) => {
      if (id !== null) { if (!isProfileId(id)) throw new Error('Pick a profile.'); mustHave(ctx, id) }
      saveSettings(ctx, { activeProfile: id })
    },
    create: async (name, ctx) => {
      const id = newClientProfileId()
      const dir = profileDir(ctx, id)
      mkdirSync(dir, { recursive: true })
      writeSet(dir, { name, createdAt: new Date().toISOString(), mods: [] })
      return id
    },
    rename: async (id, name, ctx) => {
      const dir = mustHave(ctx, id)
      writeSet(dir, { ...readSet(dir), name })
    },
    duplicate: async (id, name, ctx, o) => {
      const src = mustHave(ctx, id)
      const nid = newClientProfileId()
      const dst = profileDir(ctx, nid)
      cpSync(src, dst, { recursive: true })
      const s = readSet(dst)
      delete s.temporary
      writeSet(dst, { ...s, name, createdAt: new Date().toISOString(), ...(o?.temporary ? { temporary: true } : {}) })
      return nid
    },
    remove: async (id, ctx) => {
      if (!isProfileId(id)) throw new Error('Pick a profile.')
      rmSync(profileDir(ctx, id), { recursive: true, force: true })
      if (loadSettings(ctx).activeProfile === id) saveSettings(ctx, { activeProfile: null })
    },
    mods: async (id, ctx) => {
      const dir = mustHave(ctx, id)
      const set = readSet(dir)
      const names = new Set(set.mods.map(m => m.fullName))
      return set.mods.map((m): ProfileMod => ({
        id: m.fullName, name: modName(m.fullName), version: m.version, enabled: m.enabled, source: 'thunderstore',
        requires: requiresOf(dir, m.fullName).filter(r => names.has(r)),
      }))
    },
    setEnabled: async (id, changes, ctx) => {
      const dir = mustHave(ctx, id)
      const d = depsOf(ctx)
      for (const m of readSet(dir).mods) {
        if (m.fullName in changes && m.enabled !== changes[m.fullName]) await setEnabled(d, refOf(id), m.fullName, changes[m.fullName])
      }
    },
    exportSpec: async (id, ctx) => {
      const dir = mustHave(ctx, id)
      const s = readSet(dir)
      return {
        name: s.name,
        mods: [
          ...(s.loader ? [{ id: BEPINEX_PACK_FULL_NAME, name: 'Mod loader (BepInEx)', version: s.loader, enabled: true, source: 'thunderstore' as const }] : []),
          ...s.mods.map(m => ({ id: m.fullName, name: modName(m.fullName), version: m.version, enabled: m.enabled, source: 'thunderstore' as const })),
        ],
        configs: Object.fromEntries(Object.entries(sharedConfigs(dir)).map(([f, v]) => [f, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)]))])),
      } satisfies ProfileSpec
    },
    importSpec: async (spec, ctx) => {
      const id = await adapter.create(spec.name, ctx)
      const dir = profileDir(ctx, id)
      const ts = spec.mods.filter(m => m.source === 'thunderstore')
      try {
        const r = await importProfile(depsOf(ctx), { kind: 'client', id }, { name: spec.name, mods: ts.map(m => ({ fullName: m.id, version: m.version || '', enabled: m.enabled })).filter(m => m.version), files: [] })
        // mods without a version: the newest
        const loose = ts.filter(m => !m.version && m.id !== BEPINEX_PACK_FULL_NAME)
        if (loose.length) await installMods(depsOf(ctx), { kind: 'client', id }, loose.map(m => m.id), 'latest')
        const merged = mergeConfigs(dir, spec.configs || {})
        writeSet(dir, { ...readSet(dir), name: spec.name })
        return { id, notes: [...r.notes, ...(merged ? [`Settings for ${merged} mod${merged === 1 ? '' : 's'} came along.`] : [])] }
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
          ...(s.loader ? [{ id: BEPINEX_PACK_FULL_NAME, version: s.loader, enabled: true, name: 'Mod loader' }] : []),
          ...s.mods.map(m => ({ id: m.fullName, version: m.version, enabled: m.enabled, name: modName(m.fullName) })),
        ],
        files,
      }
    },
    restoreSnapshot: async (id, snap, ctx) => {
      const dir = mustHave(ctx, id)
      const ref = refOf(id)
      const d = depsOf(ctx)
      const notes: string[] = []
      const want = snap.mods.filter(m => m.id !== BEPINEX_PACK_FULL_NAME)
      const loader = snap.mods.find(m => m.id === BEPINEX_PACK_FULL_NAME)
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

    watchTargets: async (ctx) => {
      const out: WatchTarget[] = []
      for (const s of listServers(ctx)) {
        if (!s.installDir) continue
        const set = s.modded ? readSet(serverModsDir(ctx, s.id)) : null
        out.push({
          key: `server:${s.id}`, kind: 'server', label: `Server "${s.name}"`, appId: VALHEIM_SERVER_APP_ID,
          manifestPath: join(s.installDir, 'steamapps', `appmanifest_${VALHEIM_SERVER_APP_ID}.acf`),
          profileId: s.modded ? `server:${s.id}` : null, modded: !!set && set.mods.some(m => m.enabled),
        })
      }
      return out
    },
    clientProcessNames: (os: HostPlatform) => (os === 'win32' ? ['valheim.exe'] : ['valheim.x86_64', 'valheim.exe']),
    cleanMinutes: { client: 10, server: 20 },
    readCrash: async (target, since, ctx) => readCrash(ctx, target.profileId, since),
    updateAdvice: (t) => [
      t.kind === 'server'
        ? "Steam only offers the newest Valheim server, so the server itself can't go back to the old version; rolling its mods back to the last working setup is the fix until the mod authors catch up."
        : "Steam only offers the newest Valheim (and the public test beta), so the game itself can't go back to the old version. Rolling the mods back to the last working setup, or playing without mods, are the fixes until the mod authors catch up.",
    ],
  }
  return adapter
}

// LogOutput.log of a profile or a server's mod set; null when there's none, or it's older
// than the session (BepInEx rewrites it on every start)
export function readCrash(ctx: CoreContext, profileId: string | null, since: number | null): CrashReport | null {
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
