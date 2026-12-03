// "Which mod broke it" for the Project Zomboid game (not the server): Zomboid/console.txt,
// which the game rewrites on every start. The attribution is Knox's server log reader
// (serverLogCheck.ts: "| MOD: name" on Lua stack lines, Workshop and mods folder paths, mod
// ids in the line, the usual harmless noise skipped); this turns its groups into suspects.
// Pure.

import type { CrashReport, Suspect } from '../../../shared/mods/types'
import { scanServerLog, UNATTRIBUTED, type LogMod } from './serverLogCheck'

export interface ClientLogMod {
  id: string
  name: string
  workshopId?: string
  folder?: string
}

// the game itself went down (on top of the server's fatal lines Knox already knows)
const CLIENT_FATAL = [
  /java\.lang\.OutOfMemoryError/,
  /Exception in thread "main"/,
  /EXCEPTION_ACCESS_VIOLATION/,
  /GameWindow\.uncaughtException/,
]

// The game prints a Lua error's stack (with "| MOD: <name>" on each frame) right AFTER the
// "Exception thrown" line, where Knox's reader looks before it (server logs). So the first
// mod named below each exception is written into the exception's line, and the stack lines
// lose their markers (else two frames read together would make one long bogus "name")
export function tagExceptions(lines: string[]): string[] {
  const out = [...lines]
  for (let i = 0; i < out.length; i++) {
    if (!/Exception thrown/.test(out[i])) continue
    for (let j = i + 1; j < Math.min(out.length, i + 25) && !/^ERROR:/.test(out[j]); j++) {
      const named = out[j].match(/\|\s*MOD:\s*(.+?)\s*$/)?.[1]
      if (named) { out[i] = `${out[i]} [MOD: ${named}|]`; break }
    }
  }
  return out.map(l => (/^ERROR:/.test(l)
    // B42's frame and time counters differ on every line; without them the same error groups
    ? l.replace(/^(ERROR:\s*\w+)\s+f:\d+,\s*t:\d+(?:,\s*st:[\d,]+)?>\s*/, '$1 ')
    : l.replace(/\s*\|\s*MOD:.*$/, '')))
}

// an error line as the window shows it: no log prefix, no tag
const shown = (t: string) => t.replace(/^ERROR:\s*\w+\s+/, '').replace(/ \[MOD: [^|\]]*\|\]/, '')

export function readClientConsole(text: string, mods: ClientLogMod[]): CrashReport {
  const lines = tagExceptions(text.split(/\r?\n/))
  const logMods: LogMod[] = mods.map(m => ({
    label: m.id, ids: [m.id], names: [m.name],
    ...(m.workshopId ? { workshopId: m.workshopId } : {}), folders: [m.folder || m.id],
  }))
  const r = scanServerLog(lines, { mods: logMods })
  const fatalLine = lines.find(l => CLIENT_FATAL.some(p => p.test(l)))
  const suspects: Suspect[] = r.groups.filter(g => g.mod !== UNATTRIBUTED).map(g => {
    const known = mods.find(m => m.id === g.mod)
    const errors = g.errors.reduce((n, e) => n + e.count, 0)
    const reasons: string[] = []
    if (g.exceptions) reasons.push(`threw ${g.exceptions} script error${g.exceptions === 1 ? '' : 's'}`)
    if (errors > g.exceptions) reasons.push(`logged ${errors - g.exceptions} other error${errors - g.exceptions === 1 ? '' : 's'}`)
    return {
      modId: known?.id || g.mod, name: known?.name || g.mod,
      score: g.exceptions * 2 + Math.min(3, (errors - g.exceptions) * 0.5),
      reasons, evidence: g.errors.slice(0, 3).map(e => (e.count > 1 ? `${shown(e.text)} (x${e.count})` : shown(e.text))),
    }
  }).sort((a, b) => b.score - a.score)
  const crashed = !!(fatalLine || r.fatal)
  const parts: string[] = []
  if (fatalLine) parts.push(/OutOfMemoryError/.test(fatalLine) ? 'the game ran out of memory' : 'the game crashed')
  else if (r.fatal) parts.push('the world failed to load')
  if (suspects.length) parts.push(`${suspects.length} mod${suspects.length === 1 ? '' : 's'} logged errors`)
  return { crashed, summary: parts.join(', ') || 'No mod problems in the log.', suspects }
}
