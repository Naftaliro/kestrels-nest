// Project Zomboid's mod profiles for the game itself (single-player, and the mods on at the
// main menu before joining): the core's profile service on top of Zomboid/mods/default.txt.
//
// How Knox did it: Knox only managed servers. Each server keeps its own mod list (Mods= and
// WorkshopItems= in its .ini), and players get those mods from Steam when they join; for the
// player's own game Knox only copied a host's "fix mods" into Zomboid/mods. Nothing touched
// the main menu's mod list. So the least surprising thing:
//   - per-server mod lists stay exactly as they are (Mods tab, per server);
//   - a client profile is a named copy of the main menu's mod list (default.txt: ids and
//     order); switching writes it, Vanilla writes an empty list;
//   - the list the game has when a profile is on is the truth: changes made in the game's own
//     Mods screen are taken into that profile before switching away, and a list made while
//     Vanilla was on becomes its own profile instead of being thrown away;
//   - the original default.txt is kept once as default.txt.kestrels-nest-backup.
// Workshop mods have no versions: Steam always gives the newest, so "last working setup"
// for Project Zomboid is which mods were on, in which order (said plainly in the UI).
//
// Profiles live in <game data>/mod-profiles.json.

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext, HostPlatform } from '../../../shared/games/types'
import type { CrashReport, ModProfilesAdapter, ProfileMod, ProfileSpec } from '../../../shared/mods/types'
import { validModId } from '../../../shared/share/shareCode'
import type { Build } from '../shared/modCore'
import { parseDefaultTxt, writeDefaultTxt } from '../shared/defaultTxt'
import { readClientConsole } from '../shared/clientCrash'
import { steamSwitchSteps } from '../shared/gameVersion'

export interface InstalledClientMod {
  id: string
  name: string
  // the Workshop item it came in; none: a folder in Zomboid/mods
  workshopId?: string
  folder?: string
  requires: string[]
}

export interface PzClientDeps {
  // the player's Zomboid folder (saves, mods/default.txt, console.txt); null when unknown
  zomboidDir(): Promise<string | null>
  // the build the player's game is on (default.txt style for an empty file)
  build(): Promise<Build>
  // every mod the game can load right now (downloaded Workshop items + Zomboid/mods)
  installed(): Promise<InstalledClientMod[]>
}

interface StoredMod { id: string; name: string; workshopId?: string; enabled: boolean; requires?: string[] }
interface StoredProfile { id: string; name: string; createdAt: string; temporary?: boolean; mods: StoredMod[] }
interface Store { v: 1; profiles: StoredProfile[]; active: string | null }

export const isClientProfileId = (id: unknown): id is string => typeof id === 'string' && /^mp-[a-f0-9]{8,16}$/.test(id)
const newId = () => `mp-${randomBytes(5).toString('hex')}`
const BACKUP = 'default.txt.kestrels-nest-backup'

export function pzClientProfiles(d: PzClientDeps) {
  const file = (ctx: CoreContext) => join(ctx.dataDir, 'mod-profiles.json')

  function readStore(ctx: CoreContext): Store | null {
    try {
      const raw = JSON.parse(readFileSync(file(ctx), 'utf-8')) as Partial<Store>
      const profiles = Array.isArray(raw.profiles) ? raw.profiles.filter(p => p && isClientProfileId(p.id) && typeof p.name === 'string' && Array.isArray(p.mods)) : []
      return { v: 1, profiles, active: isClientProfileId(raw.active) && profiles.some(p => p.id === raw.active) ? raw.active : null }
    } catch { return null }
  }

  function save(ctx: CoreContext, s: Store) {
    mkdirSync(ctx.dataDir, { recursive: true })
    const tmp = `${file(ctx)}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(s, null, 2))
    renameSync(tmp, file(ctx))
  }

  async function defaultTxt(): Promise<{ path: string; text: string | null } | null> {
    const z = await d.zomboidDir()
    if (!z) return null
    const path = join(z, 'mods', 'default.txt')
    return { path, text: existsSync(path) ? readFileSync(path, 'utf-8') : null }
  }

  async function namesFor(ids: string[]): Promise<StoredMod[]> {
    const inst = await d.installed().catch(() => [] as InstalledClientMod[])
    return ids.map(id => {
      const m = inst.find(x => x.id === id)
      return { id, name: m?.name || id, enabled: true, ...(m?.workshopId ? { workshopId: m.workshopId } : {}), ...(m?.requires.length ? { requires: m.requires } : {}) }
    })
  }

  // the first time: what the game has on now becomes "My mods" (and stays on), so switching
  // to Vanilla can always be undone
  async function load(ctx: CoreContext): Promise<Store> {
    const s = readStore(ctx)
    if (s) return s
    const f = await defaultTxt()
    const ids = f?.text ? parseDefaultTxt(f.text).mods : []
    const store: Store = { v: 1, profiles: [], active: null }
    if (ids.length) {
      const p: StoredProfile = { id: newId(), name: 'My mods', createdAt: new Date().toISOString(), mods: await namesFor(ids) }
      store.profiles.push(p)
      store.active = p.id
    }
    save(ctx, store)
    return store
  }

  // the game's list into the profile that's on (changes made in the game's own Mods screen)
  async function syncFromGame(ctx: CoreContext, s: Store): Promise<Store> {
    const f = await defaultTxt()
    if (!f?.text) return s
    const ids = parseDefaultTxt(f.text).mods
    const p = s.profiles.find(x => x.id === s.active)
    if (!p) {
      // Vanilla is on, but the game has mods on: keep that list as its own profile
      if (!ids.length) return s
      const made: StoredProfile = { id: newId(), name: uniqueIn(s, 'From the game\'s Mods screen'), createdAt: new Date().toISOString(), mods: await namesFor(ids) }
      return { ...s, profiles: [...s.profiles, made] }
    }
    const on = p.mods.filter(m => m.enabled).map(m => m.id)
    if (on.length === ids.length && on.every((x, i) => x === ids[i])) return s
    const added = await namesFor(ids.filter(id => !p.mods.some(m => m.id === id)))
    const mods = [
      ...ids.map(id => ({ ...(p.mods.find(m => m.id === id) || added.find(m => m.id === id)!), enabled: true })),
      ...p.mods.filter(m => !ids.includes(m.id)).map(m => ({ ...m, enabled: false })),
    ]
    return { ...s, profiles: s.profiles.map(x => (x.id === p.id ? { ...p, mods } : x)) }
  }

  async function writeGame(ids: string[]) {
    const f = await defaultTxt()
    if (!f) throw new Error("Project Zomboid's folder wasn't found, so its mod list can't be changed. Start the game once, or pick the folder on the Play tab.")
    mkdirSync(join(f.path, '..'), { recursive: true })
    const backup = join(f.path, '..', BACKUP)
    if (f.text !== null && !existsSync(backup)) copyFileSync(f.path, backup)
    writeFileSync(f.path, writeDefaultTxt(f.text, ids, { build: await d.build().catch(() => 'b42' as const) }))
  }

  const enabledIdsOf = (p: StoredProfile) => p.mods.filter(m => m.enabled).map(m => m.id)

  function uniqueIn(s: Store, base: string): string {
    const taken = new Set(s.profiles.map(p => p.name.toLowerCase()))
    if (!taken.has(base.toLowerCase())) return base
    for (let i = 2; ; i++) if (!taken.has(`${base} (${i})`.toLowerCase())) return `${base} (${i})`
  }

  function get(s: Store, id: string): StoredProfile {
    const p = s.profiles.find(x => x.id === id)
    if (!p) throw new Error('That mod profile is gone.')
    return p
  }

  // Any change to a profile: what the player changed in the game's own Mods screen goes into
  // the active profile first, so rewriting default.txt never drops it
  async function update(ctx: CoreContext, id: string, fn: (p: StoredProfile) => StoredProfile) {
    const s = await syncFromGame(ctx, await load(ctx))
    const p = fn(get(s, id))
    save(ctx, { ...s, profiles: s.profiles.map(x => (x.id === id ? p : x)) })
    if (s.active === id) await writeGame(enabledIdsOf(p))
  }

  const adapter: ModProfilesAdapter & {
    profile(id: string, ctx: CoreContext): Promise<StoredProfile>
    setList(id: string, mods: StoredMod[], ctx: CoreContext): Promise<void>
  } = {
    list: async (ctx) => (await load(ctx)).profiles.map(p => ({
      id: p.id, name: p.name, createdAt: p.createdAt, mods: p.mods.length, enabledMods: p.mods.filter(m => m.enabled).length, ...(p.temporary ? { temporary: true } : {}),
    })),
    active: async (ctx) => (await load(ctx)).active,
    activate: async (id, ctx) => {
      let s = await syncFromGame(ctx, await load(ctx))
      if (id !== null) get(s, id)
      // the game's file first: if it can't be written, nothing changes
      await writeGame(id === null ? [] : enabledIdsOf(get(s, id)))
      save(ctx, { ...s, active: id })
    },
    create: async (name, ctx) => {
      const s = await load(ctx)
      const id = newId()
      save(ctx, { ...s, profiles: [...s.profiles, { id, name, createdAt: new Date().toISOString(), mods: [] }] })
      return id
    },
    rename: async (id, name, ctx) => update(ctx, id, p => ({ ...p, name })),
    duplicate: async (id, name, ctx, o) => {
      const s = await syncFromGame(ctx, await load(ctx))
      const src = get(s, id)
      const nid = newId()
      save(ctx, { ...s, profiles: [...s.profiles, { ...structuredClone(src), id: nid, name, createdAt: new Date().toISOString(), ...(o?.temporary ? { temporary: true } : { temporary: undefined }) }] })
      return nid
    },
    remove: async (id, ctx) => {
      const s = await load(ctx)
      get(s, id)
      const active = s.active === id ? null : s.active
      save(ctx, { ...s, active, profiles: s.profiles.filter(p => p.id !== id) })
      if (s.active === id) await writeGame([])
    },
    mods: async (id, ctx) => {
      const s = await syncFromGame(ctx, await load(ctx))
      save(ctx, s)
      const p = get(s, id)
      const ids = new Set(p.mods.map(m => m.id))
      return p.mods.map((m): ProfileMod => ({
        id: m.id, name: m.name, enabled: m.enabled, source: m.workshopId ? 'workshop' : 'local',
        ...(m.workshopId ? { workshopId: m.workshopId } : {}), requires: (m.requires || []).filter(r => ids.has(r)),
      }))
    },
    setEnabled: async (id, changes, ctx) => update(ctx, id, p => ({ ...p, mods: p.mods.map(m => (m.id in changes ? { ...m, enabled: changes[m.id] } : m)) })),
    exportSpec: async (id, ctx) => {
      const p = get(await syncFromGame(ctx, await load(ctx)), id)
      return {
        name: p.name,
        mods: p.mods.filter(m => (m.workshopId ? validModId('workshop', m.workshopId) : validModId('local', m.id))).map(m => ({
          id: m.id, name: m.name, enabled: m.enabled, source: m.workshopId ? 'workshop' as const : 'local' as const, ...(m.workshopId ? { workshopId: m.workshopId } : {}),
        })),
      } satisfies ProfileSpec
    },
    importSpec: async (spec, ctx) => {
      const s = await load(ctx)
      const inst = await d.installed().catch(() => [] as InstalledClientMod[])
      const mods: StoredMod[] = spec.mods.map(m => {
        const have = inst.find(x => x.id === m.id)
        return { id: m.id, name: have?.name || m.name || m.id, enabled: m.enabled, ...(m.workshopId ? { workshopId: m.workshopId } : {}), ...(have?.requires.length ? { requires: have.requires } : {}) }
      })
      const id = newId()
      save(ctx, { ...s, profiles: [...s.profiles, { id, name: spec.name, createdAt: new Date().toISOString(), mods }] })
      const missing = mods.filter(m => !inst.some(x => x.id === m.id))
      const items = [...new Set(missing.map(m => m.workshopId).filter(Boolean))]
      return { id, notes: missing.length ? [`${missing.length} mod${missing.length === 1 ? " isn't" : "s aren't"} on this PC yet${items.length ? `: subscribe to ${items.length} Workshop item${items.length === 1 ? '' : 's'} in Steam (the profile's list shows which)` : ''}. The game skips mods it can't find.`] : [] }
    },
    snapshot: async (id, ctx) => {
      const p = get(await syncFromGame(ctx, await load(ctx)), id)
      return { profileId: id, takenAt: new Date().toISOString(), mods: p.mods.map(m => ({ id: m.id, enabled: m.enabled, name: m.name, ...(m.workshopId ? { workshopId: m.workshopId } : {}) })), files: [] }
    },
    restoreSnapshot: async (id, snap, ctx) => {
      await update(ctx, id, p => ({
        ...p,
        mods: [
          ...snap.mods.map(m => {
            const cur = p.mods.find(x => x.id === m.id)
            return { ...(cur || { id: m.id, name: m.name || m.id }), enabled: m.enabled, ...(m.workshopId ? { workshopId: m.workshopId } : {}) }
          }),
          // mods added since stay in the list, turned off
          ...p.mods.filter(m => !snap.mods.some(x => x.id === m.id)).map(m => ({ ...m, enabled: false })),
        ],
      }))
      return { notes: ['The mods that were on, and their order, are back. Workshop mods stay at their newest version: Steam has no older ones.'] }
    },

    clientProcessNames: (os: HostPlatform) => (os === 'win32' ? ['ProjectZomboid64.exe', 'ProjectZomboid32.exe'] : ['ProjectZomboid64', 'ProjectZomboid64.exe']),
    cleanMinutes: { client: 10, server: 20 },
    readCrash: async (target, since, ctx) => {
      if (target.key !== 'client') return null
      const z = await d.zomboidDir()
      if (!z) return null
      const log = join(z, 'console.txt')
      if (!existsSync(log) || (since !== null && statSync(log).mtimeMs < since - 60_000)) return null
      const s = await load(ctx)
      const p = s.profiles.find(x => x.id === target.profileId)
      const inst = await d.installed().catch(() => [] as InstalledClientMod[])
      const mods = (p?.mods || []).map(m => ({ id: m.id, name: m.name, ...(m.workshopId ? { workshopId: m.workshopId } : {}), ...(inst.find(x => x.id === m.id)?.folder ? { folder: inst.find(x => x.id === m.id)!.folder } : {}) }))
      const text = readFileSync(log, 'utf-8')
      const r: CrashReport = readClientConsole(text.length > 8 * 1024 * 1024 ? text.slice(-8 * 1024 * 1024) : text, mods)
      return { ...r, logFile: log }
    },
    updateAdvice: (t) => t.kind === 'client'
      ? [
          `Project Zomboid keeps older versions on Steam. To go back: ${steamSwitchSteps('<the version you played>').replace(/^In Steam: /, '')}`,
          'Workshop mods always update to their newest version; the last working setup brings back which mods were on and their order, not old mod versions.',
        ]
      : ["For your servers, the Server tab's version card holds game updates until you say so, and can roll a server back."],

    // ── for the PZ screens ──
    profile: async (id, ctx) => {
      const s = await syncFromGame(ctx, await load(ctx))
      save(ctx, s)
      return get(s, id)
    },
    setList: async (id, mods, ctx) => update(ctx, id, p => ({ ...p, mods })),
  }
  return adapter
}

export type PzClientProfiles = ReturnType<typeof pzClientProfiles>

// ── the real PC: the game Knox finds, its Zomboid folder, its Workshop downloads ──

export function realPzClientDeps(io: {
  findGame(): Promise<{ gameDir: string; library: string } | null>
  playerDataDir(): string
  clientBranch(): Promise<string | null>
  scanWorkshopItem(dir: string): Promise<Array<{ id: string; name: string; requires: string[] }>>
  scanModFolders(dir: string): Promise<Array<{ folder: string; info: { id: string; name: string; requires: string[] } }>>
  listDirs(dir: string): string[]
  buildOfBranch(branch: string): Build
}): PzClientDeps {
  return {
    zomboidDir: async () => {
      await io.findGame().catch(() => null)
      const dir = io.playerDataDir()
      return existsSync(dir) ? dir : null
    },
    build: async () => io.buildOfBranch((await io.clientBranch().catch(() => null)) || 'public'),
    installed: async () => {
      const out: InstalledClientMod[] = []
      const game = await io.findGame().catch(() => null)
      if (game) {
        const ws = join(game.library, 'steamapps', 'workshop', 'content', '108600')
        for (const item of io.listDirs(ws).filter(n => /^\d+$/.test(n))) {
          for (const info of await io.scanWorkshopItem(join(ws, item)).catch(() => [])) {
            if (!out.some(m => m.id === info.id)) out.push({ id: info.id, name: info.name, workshopId: item, requires: info.requires })
          }
        }
      }
      const dir = io.playerDataDir()
      for (const { folder, info } of await io.scanModFolders(join(dir, 'mods')).catch(() => [])) {
        if (!out.some(m => m.id === info.id)) out.push({ id: info.id, name: info.name, folder, requires: info.requires })
      }
      return out.sort((a, b) => a.name.localeCompare(b.name))
    },
  }
}
