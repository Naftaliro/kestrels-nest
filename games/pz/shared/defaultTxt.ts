// Zomboid/mods/default.txt: the mods the game has on at the main menu (the in-game Mods
// screen writes it; single-player and "Join" start with these). Knox never touched it: it
// only managed servers. The client mod profiles switch it, keeping everything else in the
// file (the maps block, unknown lines) as it was. Pure.
//
//   VERSION = 1,
//
//   mods
//   {
//       mod = \ModA,
//       mod = \ModB,
//   }
//
//   maps
//   {
//   }
//
// Build 41 writes bare ids (mod = ModA,), Build 42 a backslash before each id like its
// server .ini (Mods=\ModA;\ModB). An existing file's style always wins over the build's.

import type { Build } from './modCore'
import { stripId } from './modCore'

export interface DefaultTxt {
  // mod ids, in the file's order, without the backslash
  mods: string[]
  // the file used "\Id" entries (null: it had none, so it says nothing)
  backslash: boolean | null
}

const MODS_BLOCK = /(^|\n)(\s*mods\s*\r?\n?\s*\{)([\s\S]*?)(\r?\n\s*\})/i

export function parseDefaultTxt(text: string): DefaultTxt {
  const block = text.match(MODS_BLOCK)?.[3] ?? ''
  const mods: string[] = []
  let slash = 0
  let plain = 0
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^\s*mod\s*=\s*(.+?)\s*,?\s*$/i)
    if (!m) continue
    const raw = m[1].replace(/,$/, '').trim()
    if (!raw) continue
    if (raw.startsWith('\\')) slash++; else plain++
    const id = stripId(raw)
    if (id && !mods.includes(id)) mods.push(id)
  }
  return { mods, backslash: slash + plain === 0 ? null : slash >= plain }
}

const EMPTY = 'VERSION = 1,\n\nmods\n{\n}\n\nmaps\n{\n}\n'

// the file with this mod list (the rest of it kept). backslash: the style to write
export function writeDefaultTxt(existing: string | null, mods: string[], o: { backslash?: boolean | null; build?: Build } = {}): string {
  const base = existing && MODS_BLOCK.test(existing) ? existing : (existing?.trim() ? `${existing.replace(/\s*$/, '')}\n\nmods\n{\n}\n` : EMPTY)
  const eol = base.includes('\r\n') ? '\r\n' : '\n'
  const slash = o.backslash ?? parseDefaultTxt(base).backslash ?? (o.build !== 'b41')
  const lines = mods.map(stripId).filter(Boolean).map(id => `    mod = ${slash ? '\\' : ''}${id},`)
  return base.replace(MODS_BLOCK, (_all, pre: string, head: string, _body: string, close: string) =>
    `${pre}${head}${lines.length ? eol + lines.join(eol) : ''}${close}`)
}
