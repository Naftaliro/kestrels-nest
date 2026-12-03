// Game update warnings and "last working setup": when a session counts as clean, and when a
// game update deserves a warning. Pure logic, used by core/main/updates.

import type { CrashReport, SessionEnd, WatchKind } from './types'

export const DEFAULT_CLEAN_MINUTES: Record<WatchKind, number> = { client: 10, server: 20 }

export interface SessionVerdict {
  clean: boolean
  // plain words, for the log and the UI ("ran 42 minutes and quit normally")
  reason: string
  minutes: number
}

// Clean = it ran long enough to have loaded everything and been played, then ended without
// a crash: the supervisor didn't see it die, and the game's log has no crash or failed mod
export function judgeSession(s: SessionEnd, kind: WatchKind, crash: CrashReport | null, minMinutes = DEFAULT_CLEAN_MINUTES[kind]): SessionVerdict {
  const minutes = Math.max(0, Math.round((s.endedAt - s.startedAt) / 60000))
  if (s.exit === 'crashed') return { clean: false, reason: `crashed after ${minutes} minute${minutes === 1 ? '' : 's'}`, minutes }
  if (crash?.crashed) return { clean: false, reason: `the log shows a problem: ${crash.summary}`, minutes }
  if (minutes < minMinutes) return { clean: false, reason: `only ran ${minutes} minute${minutes === 1 ? '' : 's'} (a clean run is ${minMinutes}+)`, minutes }
  return { clean: true, reason: `ran ${minutes} minutes and ${s.exit === 'stopped' ? 'stopped normally' : 'quit normally'}`, minutes }
}

// What the watcher remembers per target (game or server)
export interface TargetWatchState {
  // the build seen on the last check
  seenBuild?: string
  // the build before the last change, while the change hasn't been dealt with
  previousBuild?: string
  // "Play anyway": the build the user accepted
  ackBuild?: string
  // when the last change was noticed
  changedAt?: string
}

export interface UpdateWarningInput {
  currentBuild: string | undefined
  state: TargetWatchState
  // the build the active profile last ran clean on
  lastGoodBuild?: string
  // the active profile has mods on (vanilla: nothing to warn about)
  modded: boolean
}

export interface UpdateWarningDecision {
  warn: boolean
  fromBuild?: string
  toBuild?: string
}

// Warn when the game's build differs from the one the active profile last ran clean on (or,
// without a clean run yet, from the build seen before the update), mods are on, and the
// user hasn't said "play anyway" for this build
export function updateWarning(i: UpdateWarningInput): UpdateWarningDecision {
  const cur = i.currentBuild
  if (!cur || !i.modded) return { warn: false }
  if (i.state.ackBuild === cur) return { warn: false }
  const ref = i.lastGoodBuild || i.state.previousBuild
  if (!ref || ref === cur) return { warn: false }
  return { warn: true, fromBuild: ref, toBuild: cur }
}

// The state after reading the build again. `changed` is true once per new build (the
// moment to tell listeners: alerts, the window)
export function observeBuild(state: TargetWatchState, build: string | undefined, now: Date): { state: TargetWatchState; changed: boolean } {
  if (!build) return { state, changed: false }
  if (!state.seenBuild) return { state: { ...state, seenBuild: build }, changed: false }
  if (state.seenBuild === build) return { state, changed: false }
  return { state: { ...state, previousBuild: state.seenBuild, seenBuild: build, changedAt: now.toISOString() }, changed: true }
}
