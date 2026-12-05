// WorldBox's mod profiles: the core's profile service on top of NeoModLoader's real on/off
// switch (the "disabled" flag in StreamingAssets/mods/NML/mod_compile_records.json; mod folders
// are never moved). The same rules as the other games:
//   - a profile is a named list of mods with on/off switches; switching to it turns exactly
//     those on and every other mod off (NeoModLoader itself stays: it's the loader, not a mod);
//   - Vanilla turns every mod off. The game still starts NeoModLoader, with nothing to load;
//   - the game's own Mod Manager is the truth while a profile is on: what the player changed
//     there is taken into the active profile before anything else, and mods switched on while
//     Vanilla was on become their own profile instead of being thrown away;
//   - the first time, what's on now becomes "My mods" (and stays on).
// Studio's profiles (Classic Medieval, Modern Warfare, the player's own) come over with the
// one-time import (studioImport.ts). Share codes carry NML mod ids (source 'local') plus the
// Steam Workshop item for Workshop copies; suite mods a friend doesn't have are installed from
// the suite pack, anything else is listed for them.
//
// Profiles live in <game data>/mod-profiles.json.

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext, HostPlatform } from '../../../shared/games/types'
import type { CrashReport, ModProfilesAdapter, ProfileMod, ProfileSpec } from '../../../shared/mods/types'
import { validModId } from '../../../shared/share/shareCode'

export interface WbMod {
  uid: string
  name: string
  version?: string
  enabled: boolean
  workshopId?: string
  requires: string[]
  suite: boolean
}

export interface WbProfileDeps {
  // every mod NeoModLoader would load (null: the game wasn't found)
  installed(): Promise<WbMod[] | null>
  // switch these on and every other mod off; throws when WorldBox is running
  applyEnabled(on: Set<string>): Promise<void>
  // put suite mods that aren't in the game yet in from the suite pack; returns those it couldn't
  installSuite(uids: string[]): Promise<{ installed: string[]; failed: string[] }>
  // suite mod uids the pack has
  suiteUids(): Promise<Set<string>>
  // the last Player.log, for "what went wrong" after a crash
  playerLog(): Promise<string | null>
}

interface StoredMod { id: string; name: string; version?: string; workshopId?: string; enabled: boolean; requires?: string[] }
export interface StoredProfile { id: string; name: string; createdAt: string; temporary?: boolean; description?: string; mods: StoredMod[] }
interface Store { v: 1; profiles: StoredProfile[]; active: string | null }

export const isProfileId = (id: unknown): id is string => typeof id === 'string' && /^wp-[a-f0-9]{8,16}$/.test(id)
export const newProfileId = () => `wp-${randomBytes(5).toString('hex')}`
export const profilesFile = (dataDir: string) => join(dataDir, 'mod-profiles.json')

export function readProfileStore(dataDir: string): Store | null {
  try {
    const raw = JSON.parse(readFileSync(profilesFile(dataDir), 'utf-8')) as Partial<Store>
    const profiles = Array.isArray(raw.profiles) ? raw.profiles.filter(p => p && isProfileId(p.id) && typeof p.name === 'string' && Array.isArray(p.mods)) : []
    return { v: 1, profiles, active: isProfileId(raw.active) && profiles.some(p => p.id === raw.active) ? raw.active : null }
  } catch { return null }
}

export function writeProfileStore(dataDir: string, s: Store) {
  mkdirSync(dataDir, { recursive: true })
  const tmp = `${profilesFile(dataDir)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2))
  renameSync(tmp, profilesFile(dataDir))
}

export function uniqueName(names: string[], base: string): string {
  const taken = new Set(names.map(n => n.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let i = 2; ; i++) if (!taken.has(`${base} (${i})`.toLowerCase())) return `${base} (${i})`
}

const stored = (m: WbMod, enabled = m.enabled): StoredMod => ({
  id: m.uid, name: m.name, enabled,
  ...(m.version ? { version: m.version } : {}), ...(m.workshopId ? { workshopId: m.workshopId } : {}), ...(m.requires.length ? { requires: m.requires } : {}),
})

export function wbProfiles(d: WbProfileDeps) {
  const save = (ctx: CoreContext, s: Store) => writeProfileStore(ctx.dataDir, s)

  async function load(ctx: CoreContext): Promise<Store> {
    const s = readProfileStore(ctx.dataDir)
    if (s) return s
    const mods = (await d.installed()) || []
    const store: Store = { v: 1, profiles: [], active: null }
    const on = mods.filter(m => m.enabled)
    if (on.length) {
      const p: StoredProfile = { id: newProfileId(), name: 'My mods', createdAt: new Date().toISOString(), mods: mods.map(m => stored(m)) }
      store.profiles.push(p)
      store.active = p.id
    }
    save(ctx, store)
    return store
  }

  // what the game has on now goes into the active profile (the in-game Mod Manager)
  async function syncFromGame(ctx: CoreContext, s: Store): Promise<Store> {
    const mods = await d.installed()
    if (!mods) return s
    const on = new Set(mods.filter(m => m.enabled).map(m => m.uid))
    const p = s.profiles.find(x => x.id === s.active)
    if (!p) {
      if (!on.size) return s
      const made: StoredProfile = { id: newProfileId(), name: uniqueName(s.profiles.map(x => x.name), "From the game's Mod Manager"), createdAt: new Date().toISOString(), mods: mods.filter(m => m.enabled).map(m => stored(m)) }
      return { ...s, profiles: [...s.profiles, made], active: made.id }
    }
    const was = new Set(p.mods.filter(m => m.enabled).map(m => m.id))
    const same = was.size === on.size && [...on].every(u => was.has(u))
    const fresh = mods.filter(m => !p.mods.some(x => x.id === m.uid) && m.enabled)
    if (same && !fresh.length) return s
    const next: StoredMod[] = p.mods.map(m => {
      const live = mods.find(x => x.uid === m.id)
      // a mod that's gone from the game keeps its switch (it comes back with the mod)
      return live ? { ...m, name: live.name, ...(live.version ? { version: live.version } : {}), enabled: on.has(m.id) } : m
    })
    for (const m of fresh) next.push(stored(m, true))
    return { ...s, profiles: s.profiles.map(x => (x.id === p.id ? { ...p, mods: next } : x)) }
  }

  const enabledOf = (p: StoredProfile) => new Set(p.mods.filter(m => m.enabled).map(m => m.id))

  function get(s: Store, id: string): StoredProfile {
    const p = s.profiles.find(x => x.id === id)
    if (!p) throw new Error('That mod profile is gone.')
    return p
  }

  async function update(ctx: CoreContext, id: string, fn: (p: StoredProfile) => StoredProfile) {
    const s = await syncFromGame(ctx, await load(ctx))
    const p = fn(get(s, id))
    // the game first: if WorldBox is running nothing changes
    if (s.active === id) await d.applyEnabled(enabledOf(p))
    save(ctx, { ...s, profiles: s.profiles.map(x => (x.id === id ? p : x)) })
  }

  // a profile's mods, with the ones the game has but the profile never saw (off)
  async function withInstalled(p: StoredProfile): Promise<StoredMod[]> {
    const mods = (await d.installed()) || []
    return [...p.mods, ...mods.filter(m => !p.mods.some(x => x.id === m.uid)).map(m => stored(m, false))]
  }

  const adapter: ModProfilesAdapter & {
    load(ctx: CoreContext): Promise<Store>
    sync(ctx: CoreContext): Promise<void>
  } = {
    list: async (ctx) => {
      const installed = await d.installed().catch(() => null)
      const have = installed ? new Set(installed.map(m => m.uid)) : null
      return (await load(ctx)).profiles.map(p => {
        const missing = have ? p.mods.filter(m => m.enabled && !have.has(m.id)).length : 0
        return {
          id: p.id, name: p.name, createdAt: p.createdAt, mods: p.mods.length, enabledMods: p.mods.filter(m => m.enabled).length,
          ...(missing ? { missingMods: missing } : {}), ...(p.temporary ? { temporary: true } : {}),
        }
      })
    },
    active: async (ctx) => (await load(ctx)).active,
    activate: async (id, ctx) => {
      const s = await syncFromGame(ctx, await load(ctx))
      const want = id === null ? new Set<string>() : enabledOf(get(s, id))
      if (id !== null) {
        // suite mods the profile wants that aren't in the game yet (Classic -> Modern: ModernAge)
        const have = new Set(((await d.installed()) || []).map(m => m.uid))
        const suite = await d.suiteUids()
        const missing = [...want].filter(u => !have.has(u) && suite.has(u))
        if (missing.length) await d.installSuite(missing)
      }
      await d.applyEnabled(want)
      save(ctx, { ...s, active: id })
    },
    create: async (name, ctx) => {
      const s = await load(ctx)
      const id = newProfileId()
      save(ctx, { ...s, profiles: [...s.profiles, { id, name, createdAt: new Date().toISOString(), mods: [] }] })
      return id
    },
    rename: async (id, name, ctx) => {
      const s = await load(ctx)
      get(s, id)
      save(ctx, { ...s, profiles: s.profiles.map(p => (p.id === id ? { ...p, name } : p)) })
    },
    duplicate: async (id, name, ctx, o) => {
      const s = await syncFromGame(ctx, await load(ctx))
      const src = get(s, id)
      const nid = newProfileId()
      save(ctx, { ...s, profiles: [...s.profiles, { ...structuredClone(src), id: nid, name, createdAt: new Date().toISOString(), ...(o?.temporary ? { temporary: true } : { temporary: undefined }) }] })
      return nid
    },
    remove: async (id, ctx) => {
      const s = await load(ctx)
      get(s, id)
      if (s.active === id) await d.applyEnabled(new Set())
      save(ctx, { ...s, active: s.active === id ? null : s.active, profiles: s.profiles.filter(p => p.id !== id) })
    },
    mods: async (id, ctx) => {
      const s = await syncFromGame(ctx, await load(ctx))
      save(ctx, s)
      const list = await withInstalled(get(s, id))
      const ids = new Set(list.map(m => m.id))
      return list.map((m): ProfileMod => ({
        id: m.id, name: m.name, enabled: m.enabled, source: m.workshopId ? 'workshop' : 'local',
        ...(m.version ? { version: m.version } : {}), ...(m.workshopId ? { workshopId: m.workshopId } : {}),
        requires: (m.requires || []).filter(r => ids.has(r)),
      }))
    },
    setEnabled: async (id, changes, ctx) => {
      const s = await syncFromGame(ctx, await load(ctx))
      const all = await withInstalled(get(s, id))
      save(ctx, s)
      await update(ctx, id, p => ({ ...p, mods: all.map(m => (m.id in changes ? { ...m, enabled: changes[m.id] } : m)) }))
    },
    exportSpec: async (id, ctx) => {
      const p = get(await syncFromGame(ctx, await load(ctx)), id)
      return {
        name: p.name,
        mods: p.mods.filter(m => validModId('local', m.id)).map(m => ({
          id: m.id, name: m.name, enabled: m.enabled, source: m.workshopId && validModId('workshop', m.workshopId) ? 'workshop' as const : 'local' as const,
          ...(m.version ? { version: m.version } : {}), ...(m.workshopId && validModId('workshop', m.workshopId) ? { workshopId: m.workshopId } : {}),
        })),
      } satisfies ProfileSpec
    },
    importSpec: async (spec, ctx) => {
      const s = await load(ctx)
      const inst = (await d.installed()) || []
      const suite = await d.suiteUids()
      const notes: string[] = []
      const wantSuite = spec.mods.filter(m => m.enabled && !inst.some(x => x.uid === m.id) && suite.has(m.id)).map(m => m.id)
      let failed: string[] = []
      if (wantSuite.length) {
        const r = await d.installSuite(wantSuite)
        failed = r.failed
        if (r.installed.length) notes.push(`Put in ${r.installed.length} WorldBox Suite mod${r.installed.length === 1 ? '' : 's'} the profile needs.`)
      }
      const after = (await d.installed()) || inst
      const mods: StoredMod[] = spec.mods.map(m => {
        const have = after.find(x => x.uid === m.id)
        return { id: m.id, name: have?.name || m.name || m.id, enabled: m.enabled, ...(m.version ? { version: m.version } : {}), ...(m.workshopId ? { workshopId: m.workshopId } : {}), ...(have?.requires.length ? { requires: have.requires } : {}) }
      })
      const id = newProfileId()
      save(ctx, { ...s, profiles: [...s.profiles, { id, name: uniqueName(s.profiles.map(p => p.name), spec.name), createdAt: new Date().toISOString(), mods }] })
      const missing = mods.filter(m => !after.some(x => x.uid === m.id))
      const items = [...new Set(missing.map(m => m.workshopId).filter(Boolean))]
      if (failed.length) notes.push(`${failed.length} suite mod${failed.length === 1 ? '' : 's'} couldn't be put in (is WorldBox running?).`)
      if (missing.length) notes.push(`${missing.length} mod${missing.length === 1 ? " isn't" : "s aren't"} on this PC yet${items.length ? `: subscribe to ${items.length} Workshop item${items.length === 1 ? '' : 's'} in Steam (the profile's list shows which)` : ''}. NeoModLoader skips mods it can't find.`)
      return { id, notes }
    },
    snapshot: async (id, ctx) => {
      const p = get(await syncFromGame(ctx, await load(ctx)), id)
      return { profileId: id, takenAt: new Date().toISOString(), mods: p.mods.map(m => ({ id: m.id, enabled: m.enabled, name: m.name, ...(m.version ? { version: m.version } : {}), ...(m.workshopId ? { workshopId: m.workshopId } : {}) })), files: [] }
    },
    restoreSnapshot: async (id, snap, ctx) => {
      await update(ctx, id, p => ({
        ...p,
        mods: [
          ...snap.mods.map(m => {
            const cur = p.mods.find(x => x.id === m.id)
            return { ...(cur || { id: m.id, name: m.name || m.id }), enabled: m.enabled, ...(m.workshopId ? { workshopId: m.workshopId } : {}) }
          }),
          ...p.mods.filter(m => !snap.mods.some(x => x.id === m.id)).map(m => ({ ...m, enabled: false })),
        ],
      }))
      return { notes: ['The mods that were on are back on, and the rest are off. Mod versions stay as they are: the suite keeps no older versions, and Steam has none for Workshop mods.'] }
    },

    clientProcessNames: (os: HostPlatform) => (os === 'win32' ? ['worldbox.exe'] : ['worldbox', 'worldbox.x86_64', 'worldbox.exe']),
    cleanMinutes: { client: 10, server: 20 },
    readCrash: async (target, since, ctx) => {
      if (target.key !== 'client') return null
      const text = await d.playerLog()
      if (!text) return null
      const s = await load(ctx)
      const p = s.profiles.find(x => x.id === target.profileId)
      return crashFromPlayerLog(text, p?.mods || [])
    },
    updateAdvice: () => [
      'WorldBox has no older versions on Steam to go back to. If a game update broke a mod, switch to Vanilla and wait for a mod update; NeoModLoader updates come from its own page.',
    ],

    load,
    sync: async (ctx) => { save(ctx, await syncFromGame(ctx, await load(ctx))) },
  }
  return adapter
}

// A short reading of Player.log for "what went wrong": NML's compile failures name the mod
export function crashFromPlayerLog(text: string, mods: Array<{ id: string; name: string }>): CrashReport {
  const tail = text.length > 4 * 1024 * 1024 ? text.slice(-4 * 1024 * 1024) : text
  const lines = tail.split(/\r?\n/)
  const suspects = new Map<string, { name: string; score: number; evidence: string[] }>()
  for (const line of lines) {
    if (!/error|exception|failed/i.test(line)) continue
    for (const m of mods) {
      if (!line.includes(m.name) && !line.includes(m.id)) continue
      const e = suspects.get(m.id) || { name: m.name, score: 0, evidence: [] }
      e.score++
      if (e.evidence.length < 5) e.evidence.push(line.trim().slice(0, 300))
      suspects.set(m.id, e)
    }
  }
  const crashed = !/Memory Statistics:/.test(lines.slice(-200).join('\n'))
  const list = [...suspects.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, 5).map(([id, e]) => ({
    modId: id, name: e.name, score: e.score, reasons: [`${e.score} error line${e.score === 1 ? '' : 's'} mention it in Player.log`], evidence: e.evidence,
  }))
  return {
    crashed,
    summary: crashed ? "WorldBox didn't close normally (Player.log stops early)." : list.length ? 'WorldBox closed normally, but some mods logged errors.' : 'WorldBox closed normally.',
    suspects: list,
  }
}

// last-modified check for readCrash callers
export function logIsFresh(file: string, since: number | null): boolean {
  return existsSync(file) && (since === null || statSync(file).mtimeMs >= since - 60_000)
}
