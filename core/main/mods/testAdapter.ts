// An in-memory ModProfilesAdapter for the core's tests (profiles, diagnosis, update watch).
// Not used by the app.

import type { ModProfilesAdapter, ProfileMod, ProfileSnapshot, ProfileSpec } from '../../../shared/mods/types'

export interface MemProfile { id: string; name: string; createdAt: string; mods: ProfileMod[]; temporary?: boolean; files: Record<string, string> }

export function memoryAdapter(seed: MemProfile[] = []) {
  const profiles = new Map(seed.map(p => [p.id, structuredClone(p)]))
  let active: string | null = null
  let n = 0
  const get = (id: string) => {
    const p = profiles.get(id)
    if (!p) throw new Error(`no profile ${id}`)
    return p
  }
  const adapter: ModProfilesAdapter & { profiles: typeof profiles; activations: Array<string | null> } = {
    profiles,
    activations: [],
    list: async () => [...profiles.values()].map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, mods: p.mods.length, enabledMods: p.mods.filter(m => m.enabled).length, ...(p.temporary ? { temporary: true } : {}) })),
    active: async () => active,
    activate: async id => { if (id !== null) get(id); active = id; adapter.activations.push(id) },
    create: async name => { const id = `p-${++n}`; profiles.set(id, { id, name, createdAt: new Date().toISOString(), mods: [], files: {} }); return id },
    rename: async (id, name) => { get(id).name = name },
    duplicate: async (id, name, _ctx, o) => {
      const src = get(id)
      const nid = `p-${++n}`
      profiles.set(nid, { ...structuredClone(src), id: nid, name, ...(o?.temporary ? { temporary: true } : { temporary: undefined }) })
      return nid
    },
    remove: async id => { profiles.delete(id) },
    mods: async id => structuredClone(get(id).mods),
    setEnabled: async (id, changes) => { for (const m of get(id).mods) if (m.id in changes) m.enabled = changes[m.id] },
    exportSpec: async id => {
      const p = get(id)
      return { name: p.name, mods: p.mods.map(m => ({ id: m.id, name: m.name, enabled: m.enabled, source: 'thunderstore' as const, ...(m.version ? { version: m.version } : {}) })) } satisfies ProfileSpec
    },
    importSpec: async spec => {
      const id = `p-${++n}`
      profiles.set(id, { id, name: spec.name, createdAt: new Date().toISOString(), mods: spec.mods.map(m => ({ id: m.id, name: m.name || m.id, enabled: m.enabled, ...(m.version ? { version: m.version } : {}) })), files: {} })
      return { id, notes: [] }
    },
    snapshot: async id => {
      const p = get(id)
      return {
        profileId: id, takenAt: new Date().toISOString(),
        mods: p.mods.map(m => ({ id: m.id, enabled: m.enabled, ...(m.version ? { version: m.version } : {}) })),
        files: Object.entries(p.files).map(([path, text]) => ({ path, dataBase64: Buffer.from(text).toString('base64') })),
      } satisfies ProfileSnapshot
    },
    restoreSnapshot: async (id, snap) => {
      const p = get(id)
      p.mods = snap.mods.map(m => ({ id: m.id, name: p.mods.find(x => x.id === m.id)?.name || m.id, enabled: m.enabled, ...(m.version ? { version: m.version } : {}) }))
      p.files = Object.fromEntries(snap.files.map(f => [f.path, Buffer.from(f.dataBase64, 'base64').toString()]))
      return { notes: [] }
    },
  }
  return adapter
}

export const mod = (id: string, o: Partial<ProfileMod> = {}): ProfileMod => ({ id, name: id, enabled: true, version: '1.0.0', ...o })
