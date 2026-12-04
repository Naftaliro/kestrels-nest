// Mod profiles ("Classic Medieval", "Modern Warfare", the player's own) and which profile each
// world uses. Profiles store NML UIDs. Built-in profiles only decide the suite's own mods and
// leave third-party mods alone; profiles the player saves from the current state decide all.

import type { BundledMod, FoundMod } from './discovery'
import { SUITE_UID_PREFIX } from './discovery'

export interface ModProfile {
  name: string
  /** UIDs that should be on */
  mods: string[]
  /** true: every mod not listed is switched off. false: only suite mods are decided. */
  exclusive: boolean
  builtIn?: boolean
  description?: string
}

export interface ProfilesState {
  version: 1
  profiles: ModProfile[]
  /** world key -> profile name. Keys: "slot:save5" for game slots, "file:<abs path>" otherwise. */
  worldProfiles: Record<string, string>
}

export const CLASSIC_PROFILE = 'Classic Medieval'
export const MODERN_PROFILE = 'Modern Warfare'

export function builtInProfiles(bundled: BundledMod[]): ModProfile[] {
  const core = bundled.filter(b => b.tier === 'core').map(b => b.decl.uid)
  const all = bundled.map(b => b.decl.uid)
  return [
    { name: CLASSIC_PROFILE, mods: core, exclusive: false, builtIn: true, description: 'The core pack: no firearms or modern units.' },
    { name: MODERN_PROFILE, mods: all, exclusive: false, builtIn: true, description: 'Core pack plus the ModernAge expansion.' },
  ]
}

export function defaultProfilesState(bundled: BundledMod[]): ProfilesState {
  return { version: 1, profiles: builtInProfiles(bundled), worldProfiles: {} }
}

/** Refresh built-ins from the current bundle (the mod list can change between releases). */
export function normalizeProfilesState(state: Partial<ProfilesState> | null | undefined, bundled: BundledMod[]): ProfilesState {
  const builtIns = builtInProfiles(bundled)
  const custom = (state?.profiles ?? []).filter(p => p && typeof p.name === 'string' && !builtIns.some(b => b.name === p.name))
    .map(p => ({ name: p.name, mods: Array.isArray(p.mods) ? p.mods.filter(m => typeof m === 'string') : [], exclusive: p.exclusive !== false, description: p.description }))
  const worldProfiles: Record<string, string> = {}
  for (const [k, v] of Object.entries(state?.worldProfiles ?? {})) if (typeof v === 'string') worldProfiles[k] = v
  return { version: 1, profiles: [...builtIns, ...custom], worldProfiles }
}

export function saveProfileFromCurrent(state: ProfilesState, name: string, mods: FoundMod[]): ProfilesState {
  const n = name.trim()
  if (!n) throw new Error('Give the profile a name')
  if (state.profiles.some(p => p.builtIn && p.name.toLowerCase() === n.toLowerCase())) throw new Error(`"${n}" is a built-in profile; pick another name`)
  const enabled = [...new Set(mods.filter(m => m.enabled && !m.shadowedBy && !m.error).map(m => m.uid))]
  const profile: ModProfile = { name: n, mods: enabled, exclusive: true }
  return { ...state, profiles: [...state.profiles.filter(p => p.name !== n), profile] }
}

export function deleteProfile(state: ProfilesState, name: string): ProfilesState {
  const p = state.profiles.find(x => x.name === name)
  if (!p || p.builtIn) return state
  const worldProfiles = Object.fromEntries(Object.entries(state.worldProfiles).filter(([, v]) => v !== name))
  return { ...state, profiles: state.profiles.filter(x => x.name !== name), worldProfiles }
}

export function bindWorld(state: ProfilesState, worldKey: string, profileName: string | null): ProfilesState {
  const worldProfiles = { ...state.worldProfiles }
  if (profileName === null) delete worldProfiles[worldKey]
  else {
    if (!state.profiles.some(p => p.name === profileName)) throw new Error(`No profile called "${profileName}"`)
    worldProfiles[worldKey] = profileName
  }
  return { ...state, worldProfiles }
}

export interface ProfilePlan {
  enable: string[]
  disable: string[]
  /** Listed in the profile but not installed; installable from the bundle */
  installFromBundle: string[]
  /** Listed but not installed and not something we ship */
  missing: string[]
}

/** What applying a profile would change. */
export function planProfile(profile: ModProfile, mods: FoundMod[], bundled: BundledMod[]): ProfilePlan {
  const plan: ProfilePlan = { enable: [], disable: [], installFromBundle: [], missing: [] }
  const wanted = new Set(profile.mods)
  const suiteUids = new Set(bundled.map(b => b.decl.uid))
  const live = new Map<string, FoundMod>()
  for (const m of mods) {
    if (m.error || m.shadowedBy) continue
    const prev = live.get(m.uid)
    // a copy in Mods beats one left in Mods_Disabled
    if (!prev || (prev.source === 'legacy-disabled' && m.source !== 'legacy-disabled')) live.set(m.uid, m)
  }
  for (const uid of wanted) {
    const m = live.get(uid)
    if (!m) (suiteUids.has(uid) ? plan.installFromBundle : plan.missing).push(uid)
    else if (!m.enabled) plan.enable.push(uid)
  }
  for (const [uid, m] of live) {
    if (wanted.has(uid) || !m.enabled) continue
    const decides = profile.exclusive || suiteUids.has(uid) || uid.startsWith(SUITE_UID_PREFIX)
    if (decides) plan.disable.push(uid)
  }
  return plan
}

// ---------- importing the old Python Studio's config ----------

export interface LegacyStudioConfig {
  saves_dir?: string
  output_dir?: string
  game_streaming_assets?: string
  worldbox_slots_dir?: string
  player_log_path?: string
  auto_update?: boolean
  profiles?: Record<string, string[]>
  world_profiles?: Record<string, string>
}

export interface LegacyImport {
  state: ProfilesState
  /** Folder names in old profiles we couldn't match to a mod */
  unresolved: string[]
  /** Old setting values worth carrying over (game folder, extra save folders) */
  settings: { gameDir?: string; extraSaveDirs: string[] }
}

/**
 * Convert %LOCALAPPDATA%\WorldBoxSuite\local\studio_config.json. Old profiles listed mod folder
 * names; we map them to UIDs using installed mods and the bundle. Old world keys were
 * "<bucket>:<file>" with bucket saves/slots/output.
 */
export function importLegacyStudioConfig(raw: unknown, current: ProfilesState, mods: FoundMod[], bundled: BundledMod[]): LegacyImport {
  const cfg = (raw && typeof raw === 'object' ? raw : {}) as LegacyStudioConfig
  const folderToUid = new Map<string, string>()
  for (const b of bundled) folderToUid.set(b.folder.toLowerCase(), b.decl.uid)
  for (const m of mods) if (!m.error) folderToUid.set(m.folder.toLowerCase(), m.uid)
  const unresolved = new Set<string>()
  let state = current
  const builtInNames = new Set(state.profiles.filter(p => p.builtIn).map(p => p.name))

  for (const [name, folders] of Object.entries(cfg.profiles ?? {})) {
    if (!Array.isArray(folders) || builtInNames.has(name)) continue
    const uids: string[] = []
    for (const f of folders) {
      if (typeof f !== 'string') continue
      const uid = folderToUid.get(f.toLowerCase())
      if (uid) uids.push(uid)
      else unresolved.add(f)
    }
    const profile: ModProfile = { name, mods: [...new Set(uids)], exclusive: true }
    state = { ...state, profiles: [...state.profiles.filter(p => p.name !== name), profile] }
  }

  const worldProfiles = { ...state.worldProfiles }
  for (const [key, prof] of Object.entries(cfg.world_profiles ?? {})) {
    if (typeof prof !== 'string' || !state.profiles.some(p => p.name === prof)) continue
    const newKey = convertLegacyWorldKey(key, cfg)
    if (newKey && !(newKey in worldProfiles)) worldProfiles[newKey] = prof
  }
  state = { ...state, worldProfiles }

  const extraSaveDirs = [cfg.saves_dir, cfg.output_dir].filter((d): d is string => typeof d === 'string' && d.trim() !== '')
  return { state, unresolved: [...unresolved], settings: { gameDir: cfg.game_streaming_assets || undefined, extraSaveDirs } }
}

/** "slots:save5_map.wbox" -> "slot:save5"; "saves:x.wbox" -> "file:<saves_dir>/x.wbox" */
export function convertLegacyWorldKey(key: string, cfg: LegacyStudioConfig): string | null {
  const m = key.match(/^(saves|slots|output):(.+)$/)
  if (!m) return null
  const [, bucket, name] = m
  if (bucket === 'slots') {
    const slot = name.match(/^(save\d+)_map\.wbox$/)
    if (slot) return `slot:${slot[1]}`
    return cfg.worldbox_slots_dir ? `file:${joinLike(cfg.worldbox_slots_dir, name)}` : null
  }
  const dir = bucket === 'saves' ? cfg.saves_dir : cfg.output_dir
  return dir ? `file:${joinLike(dir, name)}` : null
}

function joinLike(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/'
  return dir.replace(/[\\/]+$/, '') + sep + name
}
