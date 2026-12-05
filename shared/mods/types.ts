// Mod profiles for every game: the shapes the core's profile service, the update watcher and
// "find the broken mod" share with each game's adapter (GameMain.profiles). Pure types and
// constants: no Node, Electron or DOM.
//
// A profile is a named set of mods (with on/off switches and, where the game has them,
// versions and settings files). "Vanilla" is not a stored profile: it is the id VANILLA,
// always there, and means "start the game with no mods".

import type { CoreContext, HostPlatform } from '../games/types'
import type { ModSource } from '../share/shareCode'

export const VANILLA = 'vanilla'

export interface ProfileMod {
  // the game's id for it (Thunderstore Owner-Name, a Project Zomboid mod id)
  id: string
  name: string
  version?: string
  enabled: boolean
  // ids of mods in the same profile it can't load without
  requires?: string[]
  source?: ModSource
  // Project Zomboid: the Workshop item the mod comes in
  workshopId?: string
}

export interface ProfileSummary {
  id: string
  name: string
  createdAt: string
  mods: number
  enabledMods: number
  // mods the profile has on that aren't on this PC (a profile brought over from another app or
  // PC); left out when the game can't tell
  missingMods?: number
  // a working copy made by "find the broken mod" (hidden from the normal list)
  temporary?: boolean
}

// What a profile share code carries (inside a ShareBundle, extra.kind = 'profile')
export interface ProfileSpec {
  name: string
  mods: Array<{ id: string; name?: string; version?: string; enabled: boolean; source: ModSource; workshopId?: string }>
  // client-safe config values per file, when the game shares them
  configs?: Record<string, Record<string, string>>
}

// "Last working setup": mod versions, switches and settings files as they were after a clean
// session. Restored into the same profile (the state before is kept for undo)
export interface ProfileSnapshot {
  profileId: string
  takenAt: string
  // the game's Steam build at the time
  buildId?: string
  mods: Array<{ id: string; version?: string; enabled: boolean; workshopId?: string; name?: string }>
  // settings files, relative to the profile's folder
  files: Array<{ path: string; dataBase64: string }>
}

export type WatchKind = 'client' | 'server'

// One installed thing whose Steam build the update watcher follows: the game itself, or a
// dedicated server the app manages
export interface WatchTarget {
  // 'client', or 'server:<server id>'
  key: string
  kind: WatchKind
  label: string
  appId: number
  // appmanifest_<appId>.acf
  manifestPath: string
  // the profile (or the server's mod set, as the game names it) that runs there now; null = no mods
  profileId: string | null
  modded: boolean
}

// A "likely culprit" from a game's logs
export interface Suspect {
  modId: string
  name: string
  // higher = more likely; only the order means anything
  score: number
  // plain-words reasons ("threw 12 errors while loading")
  reasons: string[]
  // the log lines behind it (trimmed)
  evidence: string[]
}

export interface CrashReport {
  // the log says the game or server crashed / a mod failed to load
  crashed: boolean
  summary: string
  suspects: Suspect[]
  // which log was read (shown behind Details)
  logFile?: string
}

export interface SessionEnd {
  targetKey: string
  profileId: string | null
  startedAt: number
  endedAt: number
  // stopped: the app stopped it or it quit normally; crashed: the supervisor saw it die;
  // exited: a game the app only watched (no exit code)
  exit: 'stopped' | 'crashed' | 'exited'
}

// What a game implements so the core can do profiles, update warnings and diagnosis for it.
// Ids are the game's own; the core never looks inside them. A game may accept ids in
// mods/setEnabled/snapshot/restoreSnapshot that aren't in list() (Valheim: 'server:<id>',
// a server's own mod set)
export interface ModProfilesAdapter {
  list(ctx: CoreContext): Promise<ProfileSummary[]>
  // the profile Play uses; null = vanilla
  active(ctx: CoreContext): Promise<string | null>
  activate(id: string | null, ctx: CoreContext): Promise<void>
  create(name: string, ctx: CoreContext): Promise<string>
  rename(id: string, name: string, ctx: CoreContext): Promise<void>
  duplicate(id: string, name: string, ctx: CoreContext, opts?: { temporary?: boolean }): Promise<string>
  remove(id: string, ctx: CoreContext): Promise<void>
  mods(id: string, ctx: CoreContext): Promise<ProfileMod[]>
  // several switches at once (mod id -> on/off)
  setEnabled(id: string, changes: Record<string, boolean>, ctx: CoreContext): Promise<void>
  exportSpec(id: string, ctx: CoreContext): Promise<ProfileSpec>
  // a new profile from a spec; may download (Thunderstore). Notes are shown to the user
  importSpec(spec: ProfileSpec, ctx: CoreContext): Promise<{ id: string; notes: string[] }>
  snapshot(id: string, ctx: CoreContext): Promise<ProfileSnapshot>
  restoreSnapshot(id: string, snap: ProfileSnapshot, ctx: CoreContext): Promise<{ notes: string[] }>

  // ── update watch and clean sessions (optional) ──
  watchTargets?(ctx: CoreContext): Promise<WatchTarget[]>
  // the game's process names, to notice when it was started and when it quit
  clientProcessNames?(os: HostPlatform): string[]
  // minutes a session has to last to count as clean (default client 10, server 20)
  cleanMinutes?: { client: number; server: number }
  // what the game's logs say about a session that just ended (null: no log to read)
  readCrash?(target: { key: string; profileId: string | null }, since: number | null, ctx: CoreContext): Promise<CrashReport | null>
  // extra lines for the update warning (how to go back to an older game version, if the game can)
  updateAdvice?(target: WatchTarget, ctx: CoreContext): string[]
}
