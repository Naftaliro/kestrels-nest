// Which asset ids does this setup actually have? Used by "Check & repair" to find saves that name
// creatures, items or buildings the game can't build any more (usually from a mod that's off).
//
// The game defines its assets in code (`id = "human"`, `id = "sword"`, ...), so every built-in id
// is a string constant in the player's own Assembly-CSharp.dll. Constants live in the .NET
// metadata's #US ("user strings") heap, which is simple to read: no game data is shipped with the
// app, it's read from the installed game at runtime the way gameColors reads resources.assets.
// Mods get the same treatment from their C# source (NeoModLoader compiles Code/*.cs at startup), so
// an id a mod registers is a literal in that mod's code.

import { promises as fs } from 'fs'
import path from 'path'
import type { GameInstall } from './detect'
import type { FoundMod } from './discovery'

/** Every string constant in a .NET assembly (its #US heap). Throws if the file isn't a .NET assembly. */
export function readUserStrings(buf: Buffer): Set<string> {
  const u32 = (o: number) => buf.readUInt32LE(o)
  const u16 = (o: number) => buf.readUInt16LE(o)
  if (buf.length < 0x40 || u16(0) !== 0x5a4d) throw new Error('not a PE file')
  const pe = u32(0x3c)
  if (u32(pe) !== 0x00004550) throw new Error('not a PE file')
  const coff = pe + 4
  const sections = u16(coff + 2)
  const optSize = u16(coff + 16)
  const opt = coff + 20
  const magic = u16(opt)
  const dirs = opt + (magic === 0x20b ? 112 : 96)
  const cliRva = u32(dirs + 14 * 8)
  if (!cliRva) throw new Error('not a .NET assembly')
  const secTable = opt + optSize
  const toOffset = (rva: number): number => {
    for (let i = 0; i < sections; i++) {
      const s = secTable + i * 40
      const va = u32(s + 12)
      const size = Math.max(u32(s + 8), u32(s + 16))
      if (rva >= va && rva < va + size) return rva - va + u32(s + 20)
    }
    throw new Error('bad RVA')
  }
  const cli = toOffset(cliRva)
  const meta = toOffset(u32(cli + 8))
  if (u32(meta) !== 0x424a5342) throw new Error('no metadata')
  const verLen = u32(meta + 12)
  let p = meta + 16 + verLen + 2 // flags
  const streams = u16(p)
  p += 2
  let usOff = -1
  let usSize = 0
  for (let i = 0; i < streams; i++) {
    const off = u32(p)
    const size = u32(p + 4)
    p += 8
    let end = p
    while (buf[end] !== 0) end++
    const name = buf.toString('latin1', p, end)
    p = (end + 4) & ~3 // name is zero-terminated and padded to 4 bytes
    if (name === '#US') {
      usOff = meta + off
      usSize = size
    }
  }
  const out = new Set<string>()
  if (usOff < 0) return out
  let q = usOff + 1 // the heap starts with an empty entry
  const stop = usOff + usSize
  while (q < stop) {
    const b = buf[q]
    let len: number
    if ((b & 0x80) === 0) { len = b; q += 1 }
    else if ((b & 0xc0) === 0x80) { len = ((b & 0x3f) << 8) | buf[q + 1]; q += 2 }
    else { len = ((b & 0x1f) << 24) | (buf[q + 1] << 16) | (buf[q + 2] << 8) | buf[q + 3]; q += 4 }
    if (len === 0) continue
    // UTF-16LE text plus one flag byte
    if (len > 1 && q + len <= stop) out.add(buf.toString('utf16le', q, q + len - 1))
    q += len
  }
  return out
}

/** The built-in asset ids of the installed game, or null when Assembly-CSharp.dll can't be read */
export async function gameAssetIds(install: GameInstall): Promise<Set<string> | null> {
  try {
    return readUserStrings(await fs.readFile(path.join(install.managedDir, 'Assembly-CSharp.dll')))
  } catch {
    return null
  }
}

const ID_LIKE = /^[A-Za-z0-9_.-]{2,80}$/
const LITERAL = /@?"((?:[^"\\\r\n]|\\.)*)"/g
/** `const string X = "…"`, `static readonly string X = "…"`, `id = "…"` right before a literal */
const DECLARES = /(?:\bconst\s+string\s+\w+|\breadonly\s+string\s+\w+|\bid)\s*=\s*$/
/** How much one declaration outweighs plain mentions when deciding which mod owns an id */
export const DECLARATION_WEIGHT = 1000

/** Id-like string literals in a mod's C# source (Code/**\/*.cs), with how often each appears */
export async function modAssetIds(modDir: string, maxFiles = 400): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  let files = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 6 || files >= maxFiles) return
    let entries: import('fs').Dirent[]
    try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) await walk(full, depth + 1)
      else if (e.isFile() && e.name.toLowerCase().endsWith('.cs') && files++ < maxFiles) {
        let src: string
        try { src = await fs.readFile(full, 'utf8') } catch { continue }
        for (const m of src.matchAll(LITERAL)) {
          if (!ID_LIKE.test(m[1])) continue
          // A literal that names a constant or an asset's id is the mod declaring it; anything else
          // is a use (another mod's tanks in a spawner list). Declarations decide who owns an id.
          const before = src.slice(Math.max(0, (m.index ?? 0) - 80), m.index)
          const weight = DECLARES.test(before) ? DECLARATION_WEIGHT : 1
          out.set(m[1], (out.get(m[1]) ?? 0) + weight)
        }
      }
    }
  }
  await walk(path.join(modDir, 'Code'), 0)
  return out
}

export interface ModAssets {
  name: string
  uid: string
  enabled: boolean
  /** Id-like literals in the mod's code and how often each appears */
  ids: Map<string, number>
}

/** Asset ids mentioned by every installed mod that has code, with whether NML will load it */
export async function installedModAssets(mods: FoundMod[]): Promise<ModAssets[]> {
  const out: ModAssets[] = []
  for (const m of mods) {
    if (!m.hasCode || m.error || m.shadowedBy) continue
    const ids = await modAssetIds(m.declDir)
    if (ids.size) out.push({ name: m.decl?.name || m.folder, uid: m.uid, enabled: m.enabled, ids })
  }
  return out
}
