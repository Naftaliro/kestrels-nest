// Applies and undoes our Proton mod-loader fix (shared/mods/thunderstore/protonFix.ts) on the
// game's own Proton prefix: steamapps/compatdata/<appid>/pfx/user.reg. Never Steam's files.
//
// Safety: refused while the game runs (Wine writes user.reg back when it exits, which would
// undo the change or lose ours); the file before our first change is kept once next to it
// (user.reg.kestrels-nest-backup); what was there before is remembered (<game data>/proton-fix.json)
// so undo puts back exactly that, and only if the value is still ours.

import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { dllOverride, loadsNativeFirst, looksLikeUserReg, removeDllOverride, setDllOverride, NATIVE_FIRST } from '../../../../shared/mods/thunderstore/protonFix'
import { readJson, writeJsonAtomic } from './modSets'

export interface ProtonFixTarget {
  // <library>/steamapps/compatdata/<appid>/pfx, or null when the game isn't installed for Proton
  prefix: string | null
  // the game's own data folder (where the app remembers what it changed)
  dataDir: string
  gameName: string
  // is the game running now?
  running(): Promise<boolean>
}

interface FixState { userReg: string; previous: string | null; at: string }

const stateFile = (t: ProtonFixTarget) => join(t.dataDir, 'proton-fix.json')

export type ProtonFixStatus = 'no-prefix' | 'on' | 'off' | 'on-by-user'

// What the prefix says now: our fix on, someone else's same override on, or nothing
export function protonFixStatus(t: Pick<ProtonFixTarget, 'prefix' | 'dataDir'>): ProtonFixStatus {
  const reg = t.prefix ? join(t.prefix, 'user.reg') : null
  if (!reg || !existsSync(reg)) return 'no-prefix'
  const v = dllOverride(readFileSync(reg, 'utf-8'))
  if (!loadsNativeFirst(v)) return 'off'
  return readJson<FixState>(stateFile(t as ProtonFixTarget)) ? 'on' : 'on-by-user'
}

function writeAtomic(path: string, text: string) {
  const tmp = `${path}.kestrels-nest.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
}

export async function applyProtonFix(t: ProtonFixTarget): Promise<{ success: boolean; message?: string }> {
  const reg = t.prefix ? join(t.prefix, 'user.reg') : null
  if (!reg || !existsSync(reg)) {
    return { success: false, message: `${t.gameName} hasn't been started through Proton on this PC yet, so there's nothing to change. Start it once from Steam, close it, then turn this on again.` }
  }
  if (await t.running()) return { success: false, message: `Close ${t.gameName} first: Proton saves its settings when the game closes and would undo this.` }
  const text = readFileSync(reg, 'utf-8')
  if (!looksLikeUserReg(text)) return { success: false, message: "The game's Proton settings file doesn't look right, so it was left alone." }
  const previous = dllOverride(text) ?? null
  if (loadsNativeFirst(previous ?? undefined)) {
    // already set (by the user or protontricks): nothing to change, nothing to undo later
    return { success: true, message: 'This was already set up on this PC; nothing was changed.' }
  }
  const backup = `${reg}.kestrels-nest-backup`
  if (!existsSync(backup)) copyFileSync(reg, backup)
  writeAtomic(reg, setDllOverride(text, NATIVE_FIRST))
  writeJsonAtomic(stateFile(t), { userReg: reg, previous, at: new Date().toISOString() } satisfies FixState)
  return { success: true, message: 'Done. Mods load the next time the game starts from here.' }
}

export async function undoProtonFix(t: ProtonFixTarget): Promise<{ success: boolean; message?: string }> {
  const st = readJson<FixState>(stateFile(t))
  if (!st) return { success: true, message: 'Nothing of ours to undo.' }
  if (!existsSync(st.userReg)) { writeFileSync(stateFile(t), 'null'); return { success: true } }
  if (await t.running()) return { success: false, message: `Close ${t.gameName} first.` }
  const text = readFileSync(st.userReg, 'utf-8')
  const now = dllOverride(text)
  // someone changed it since: leave their value alone
  if (now === NATIVE_FIRST) {
    writeAtomic(st.userReg, st.previous ? setDllOverride(text, st.previous) : removeDllOverride(text))
  }
  // forget it (a "null" file reads as no state)
  writeFileSync(stateFile(t), 'null')
  return { success: true, message: now === NATIVE_FIRST ? 'Undone.' : "Undone. The setting had been changed since, so it was left as it is." }
}
