// The window's view of mod profiles, update warnings and "find the broken mod"
// (window.hub.profiles / updates / diagnose, from core/main/mods/hub.ts). Shapes mirror the
// main side; kept here so the screens don't import main-process code.

import type { Suspect } from '../../../shared/mods/types'

export interface Result { success: boolean; message?: string }

export interface ProfileRow {
  id: string
  name: string
  mods: number
  enabledMods: number
  // on in the profile but not on this PC (shared/mods/types.ts ProfileSummary)
  missingMods?: number
  vanilla?: boolean
  lastGood?: { buildId?: string; at: string; reason: string }
}

export interface ProfilesView extends Result {
  profiles: ProfileRow[]
  active: string
  previous: string | null
  diagnosing: boolean
}

export interface UpdateWarning {
  gameId: string
  targetKey: string
  kind: 'client' | 'server'
  label: string
  fromBuild: string
  toBuild: string
  profileId: string | null
  profileName: string | null
  canRollback: boolean
  lastGoodAt?: string
  canUndoRollback: boolean
  advice: string[]
}

export interface DiagnoseView {
  active: boolean
  profileName?: string
  step?: number
  testsLeft?: number
  test?: { label: string; on: string[]; off: string[]; total: number } | null
  result?: { kind: 'one' | 'pair' | 'many' | 'not-mods'; mods: string[]; needs: string[]; quickMiss?: boolean }
  quick?: boolean
  suspects?: Suspect[]
  autoVerdict?: { broken: boolean; summary: string }
  canGoBack?: boolean
}

type Hub = {
  profiles: Record<string, (...a: any[]) => Promise<any>> & { onChanged(cb: (gameId: string) => void): () => void }
  updates: Record<string, (...a: any[]) => Promise<any>>
  diagnose: Record<string, (...a: any[]) => Promise<any>>
}

const hub = () => window.hub as unknown as Hub

export const profilesApi = {
  list: (g: string): Promise<ProfilesView> => hub().profiles.list(g),
  create: (g: string, name: string): Promise<Result & { id: string }> => hub().profiles.create(g, name),
  rename: (g: string, id: string, name: string): Promise<Result> => hub().profiles.rename(g, id, name),
  duplicate: (g: string, id: string): Promise<Result & { id: string }> => hub().profiles.duplicate(g, id),
  remove: (g: string, id: string): Promise<Result> => hub().profiles.remove(g, id),
  switchTo: (g: string, id: string): Promise<Result> => hub().profiles.switchTo(g, id),
  turnOff: (g: string): Promise<Result> => hub().profiles.turnOff(g),
  turnOn: (g: string): Promise<Result> => hub().profiles.turnOn(g),
  exportCode: (g: string, id: string): Promise<Result & { code: string; mods: number }> => hub().profiles.exportCode(g, id),
  previewCode: (g: string, code: string): Promise<Result & { name: string; mods: Array<{ name: string; version?: string; enabled: boolean }> }> => hub().profiles.previewCode(g, code),
  importCode: (g: string, code: string): Promise<Result & { id: string; notes?: string[] }> => hub().profiles.importCode(g, code),
  onChanged: (cb: (gameId: string) => void) => hub().profiles.onChanged(cb),
}

export const updatesApi = {
  status: (g: string): Promise<Result & { warnings: UpdateWarning[] }> => hub().updates.status(g),
  // launch: also start the game with the active profile (client warnings only)
  playAnyway: (g: string, key: string, launch = false): Promise<Result & { launched?: boolean; launchMessage?: string }> => hub().updates.playAnyway(g, key, launch),
  rollback: (g: string, key: string): Promise<Result & { notes?: string[] }> => hub().updates.rollback(g, key),
  undoRollback: (g: string, profileId: string): Promise<Result> => hub().updates.undoRollback(g, profileId),
  check: (g?: string): Promise<Result> => hub().updates.check(g),
}

export const diagnoseApi = {
  view: (g: string): Promise<Result & { view: DiagnoseView }> => hub().diagnose.view(g),
  suspects: (g: string, profileId?: string): Promise<Result & { report: { crashed: boolean; summary: string; suspects: Suspect[]; logFile?: string } | null }> => hub().diagnose.suspects(g, profileId),
  start: (g: string, profileId?: string, mode: 'thorough' | 'quick' = 'thorough'): Promise<Result & { view: DiagnoseView }> => hub().diagnose.start(g, profileId, mode),
  answer: (g: string, broken: boolean): Promise<Result & { view: DiagnoseView }> => hub().diagnose.answer(g, broken),
  back: (g: string): Promise<Result & { view: DiagnoseView }> => hub().diagnose.back(g),
  launch: (g: string): Promise<Result> => hub().diagnose.launch(g),
  restore: (g: string, disableCulprit?: boolean): Promise<Result> => hub().diagnose.restore(g, disableCulprit),
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

// "3 mods", "1 mod"
export const modsText = (n: number) => `${n} mod${n === 1 ? '' : 's'}`

// a Steam build id is a long number; people only need to see it changed
export const shortBuild = (b: string) => (b.length > 8 ? `…${b.slice(-6)}` : b)

export function whenText(iso: string | undefined, now = Date.now()): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const mins = Math.round((now - t) / 60000)
  if (mins < 2) return 'just now'
  if (mins < 60) return `${mins} minutes ago`
  const h = Math.round(mins / 60)
  if (h < 36) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}
