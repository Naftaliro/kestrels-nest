// Mod profiles for every game, on top of the game's adapter (GameMain.profiles): the rules
// that are the same everywhere (names, Vanilla always there, "turn off all mods" with a way
// back, share codes, the last working setup and rolling back to it). The game keeps its
// profiles however it likes (Valheim: folders; Project Zomboid: a list in a JSON file).
//
// What this keeps itself, in <game data>:
//   mod-profiles-state.json   the profile before "turn off all mods", which profile last
//                             ran clean on which build
//   last-good/<id>.json       the last working setup of each profile (mods, versions, settings files)
//   last-good/<id>.before-rollback.json   what a rollback replaced, to undo it

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import type { ModProfilesAdapter, ProfileSnapshot, ProfileSummary } from '../../../shared/mods/types'
import { VANILLA } from '../../../shared/mods/types'
import { cleanProfileName, copyName, uniqueName, specToBundle, bundleToSpec } from '../../../shared/mods/profiles'
import { encodeShareCode, decodeShareCode } from '../../../shared/share/shareCode'
import { sharePreview, type SharePreview } from '../../../shared/share/preview'

export interface LastGood {
  buildId?: string
  at: string
  reason: string
}

export interface ProfilesState {
  // the profile that was on before "turn off all mods"
  previous?: string | null
  // targetKey -> profile id -> the last clean run
  lastGood: Record<string, Record<string, LastGood>>
}

export interface ProfileListView {
  // Vanilla first, then the game's profiles (working copies hidden)
  profiles: Array<ProfileSummary & { vanilla?: boolean; lastGood?: LastGood }>
  active: string
  // "turn mods back on" goes here
  previous: string | null
}

const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)

function writeJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  renameSync(tmp, path)
}

function readJson<T>(path: string): T | null {
  try { return JSON.parse(readFileSync(path, 'utf-8')) as T } catch { return null }
}

export class ProfileService {
  constructor(readonly gameId: string, readonly adapter: ModProfilesAdapter, readonly ctx: CoreContext) {}

  private get stateFile() { return join(this.ctx.dataDir, 'mod-profiles-state.json') }
  private snapFile(id: string, suffix = '') { return join(this.ctx.dataDir, 'last-good', `${safe(id)}${suffix}.json`) }

  state(): ProfilesState {
    const raw = readJson<Partial<ProfilesState>>(this.stateFile) || {}
    return {
      ...(raw.previous !== undefined ? { previous: raw.previous } : {}),
      lastGood: raw.lastGood && typeof raw.lastGood === 'object' ? raw.lastGood : {},
    }
  }

  private save(patch: Partial<ProfilesState>) {
    writeJson(this.stateFile, { ...this.state(), ...patch })
  }

  private async known(): Promise<ProfileSummary[]> {
    return (await this.adapter.list(this.ctx)).filter(p => !p.temporary)
  }

  private async mustExist(id: unknown): Promise<string> {
    if (typeof id !== 'string' || id === VANILLA) throw new Error('Pick a mod profile.')
    const all = await this.adapter.list(this.ctx)
    if (!all.some(p => p.id === id)) throw new Error('That profile is gone. Pick another one.')
    return id
  }

  async list(targetKey = 'client'): Promise<ProfileListView> {
    const profiles = await this.known()
    const active = (await this.adapter.active(this.ctx)) ?? VANILLA
    const st = this.state()
    const good = st.lastGood[targetKey] || {}
    return {
      profiles: [
        { id: VANILLA, name: 'Vanilla', createdAt: '', mods: 0, enabledMods: 0, vanilla: true },
        ...profiles.map(p => ({ ...p, ...(good[p.id] ? { lastGood: good[p.id] } : {}) })),
      ],
      active,
      previous: st.previous && profiles.some(p => p.id === st.previous) ? st.previous : null,
    }
  }

  async create(name: unknown): Promise<string> {
    const n = cleanProfileName(name)
    if ('error' in n) throw new Error(n.error)
    const taken = (await this.known()).map(p => p.name)
    return this.adapter.create(uniqueName(n.name, taken), this.ctx)
  }

  async rename(id: unknown, name: unknown): Promise<void> {
    const pid = await this.mustExist(id)
    const n = cleanProfileName(name)
    if ('error' in n) throw new Error(n.error)
    const taken = (await this.known()).filter(p => p.id !== pid).map(p => p.name)
    if (taken.some(t => t.toLowerCase() === n.name.toLowerCase())) throw new Error('Another profile already has that name.')
    await this.adapter.rename(pid, n.name, this.ctx)
  }

  async duplicate(id: unknown, name?: unknown): Promise<string> {
    const pid = await this.mustExist(id)
    const all = await this.known()
    const src = all.find(p => p.id === pid)!
    let target = copyName(src.name, all.map(p => p.name))
    if (name !== undefined) {
      const n = cleanProfileName(name)
      if ('error' in n) throw new Error(n.error)
      target = uniqueName(n.name, all.map(p => p.name))
    }
    return this.adapter.duplicate(pid, target, this.ctx)
  }

  async remove(id: unknown): Promise<void> {
    const pid = await this.mustExist(id)
    if ((await this.adapter.active(this.ctx)) === pid) await this.adapter.activate(null, this.ctx)
    await this.adapter.remove(pid, this.ctx)
    const st = this.state()
    for (const t of Object.values(st.lastGood)) delete t[pid]
    this.save({ lastGood: st.lastGood, ...(st.previous === pid ? { previous: null } : {}) })
    for (const f of [this.snapFile(pid), this.snapFile(pid, '.before-rollback')]) rmSync(f, { force: true })
  }

  async switchTo(id: unknown): Promise<void> {
    if (id === VANILLA || id === null) {
      const cur = await this.adapter.active(this.ctx)
      if (cur) this.save({ previous: cur })
      await this.adapter.activate(null, this.ctx)
      return
    }
    const pid = await this.mustExist(id)
    await this.adapter.activate(pid, this.ctx)
  }

  // One click: play without mods. The profile stays exactly as it was; turnBackOn returns to it
  async turnOffAll(): Promise<{ previous: string | null }> {
    const cur = await this.adapter.active(this.ctx)
    if (cur) this.save({ previous: cur })
    await this.adapter.activate(null, this.ctx)
    return { previous: cur }
  }

  async turnBackOn(): Promise<string> {
    const prev = this.state().previous
    if (!prev || !(await this.known()).some(p => p.id === prev)) throw new Error('There is no profile to go back to. Pick one from the list.')
    await this.adapter.activate(prev, this.ctx)
    return prev
  }

  // ── share codes ──

  async exportCode(id: unknown): Promise<{ code: string; mods: number }> {
    const pid = await this.mustExist(id)
    const spec = await this.adapter.exportSpec(pid, this.ctx)
    return { code: await encodeShareCode(specToBundle(this.gameId, spec)), mods: spec.mods.length }
  }

  // everything the code would add, item by item (shown before anything is installed)
  async previewCode(code: unknown): Promise<{ name: string; mods: Array<{ name: string; version?: string; enabled: boolean }>; preview: SharePreview }> {
    const { spec, bundle } = await this.decodeCode(code)
    return { name: spec.name, mods: spec.mods.map(m => ({ name: m.name || m.id, ...(m.version ? { version: m.version } : {}), enabled: m.enabled })), preview: sharePreview(bundle) }
  }

  private async specFromCode(code: unknown) {
    return (await this.decodeCode(code)).spec
  }

  private async decodeCode(code: unknown) {
    const d = await decodeShareCode(code)
    if (!d.ok) throw new Error(d.error)
    if (d.bundle.game !== this.gameId) throw new Error('That code is for a different game.')
    const r = bundleToSpec(d.bundle)
    if ('error' in r) throw new Error(r.error)
    return { spec: r.spec, bundle: d.bundle }
  }

  async importCode(code: unknown): Promise<{ id: string; notes: string[] }> {
    const spec = await this.specFromCode(code)
    const taken = (await this.known()).map(p => p.name)
    return this.adapter.importSpec({ ...spec, name: uniqueName(spec.name, taken) }, this.ctx)
  }

  // ── last working setup ──

  lastGood(targetKey: string, profileId: string): (LastGood & { snapshot: ProfileSnapshot | null }) | null {
    const g = this.state().lastGood[targetKey]?.[profileId]
    if (!g) return null
    return { ...g, snapshot: readJson<ProfileSnapshot>(this.snapFile(profileId)) }
  }

  // after a clean session: what the profile is now becomes its last working setup
  async recordGood(targetKey: string, profileId: string, buildId: string | undefined, reason: string): Promise<LastGood> {
    const snap = await this.adapter.snapshot(profileId, this.ctx)
    writeJson(this.snapFile(profileId), { ...snap, ...(buildId ? { buildId } : {}) })
    const st = this.state()
    const entry: LastGood = { ...(buildId ? { buildId } : {}), at: new Date().toISOString(), reason }
    st.lastGood[targetKey] = { ...(st.lastGood[targetKey] || {}), [profileId]: entry }
    this.save({ lastGood: st.lastGood })
    return entry
  }

  // Back to the last working setup. What's there now is kept first, so it can be undone
  async rollback(targetKey: string, profileId: string): Promise<{ notes: string[] }> {
    const g = this.lastGood(targetKey, profileId)
    if (!g?.snapshot) throw new Error("There's no working setup saved for this profile yet. One is saved after a game session that ends without problems.")
    const now = await this.adapter.snapshot(profileId, this.ctx)
    writeJson(this.snapFile(profileId, '.before-rollback'), now)
    return this.adapter.restoreSnapshot(profileId, g.snapshot, this.ctx)
  }

  canUndoRollback(profileId: string): boolean {
    return existsSync(this.snapFile(profileId, '.before-rollback'))
  }

  async undoRollback(profileId: string): Promise<{ notes: string[] }> {
    const snap = readJson<ProfileSnapshot>(this.snapFile(profileId, '.before-rollback'))
    if (!snap) throw new Error('There is no rollback to undo.')
    const r = await this.adapter.restoreSnapshot(profileId, snap, this.ctx)
    rmSync(this.snapFile(profileId, '.before-rollback'), { force: true })
    return r
  }
}
