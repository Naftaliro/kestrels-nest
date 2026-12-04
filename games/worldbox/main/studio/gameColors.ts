// Kingdom colors. A kingdom's color_id is an index into the game's own color library
// ("colors/colors_general", a JSON text asset inside worldbox_Data/resources.assets). The app
// doesn't ship the game's data: it reads the library from the player's own install and caches it.

export interface GameColor {
  index: number
  id: string
  /** #RRGGBB of the kingdom's territory */
  main: string
  main2: string
  banner: string
}

const NAME = 'colors_general'

function parseLibrary(json: string): GameColor[] | null {
  let doc: unknown
  try {
    doc = JSON.parse(json)
  } catch {
    return null
  }
  const list = (doc as { list?: unknown })?.list
  if (!Array.isArray(list)) return null
  const out: GameColor[] = []
  const hex = (v: unknown) => (typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v) ? v.toUpperCase() : '')
  for (const e of list) {
    if (!e || typeof e !== 'object') continue
    const r = e as Record<string, unknown>
    if (typeof r.index_id !== 'number' || !hex(r.color_main)) continue
    out.push({ index: r.index_id, id: String(r.id ?? ''), main: hex(r.color_main), main2: hex(r.color_main_2) || hex(r.color_main), banner: hex(r.color_banner) || hex(r.color_main) })
  }
  return out.length ? out.sort((a, b) => a.index - b.index) : null
}

/**
 * Find the current colors_general text asset in a Unity serialized file. A TextAsset is stored as
 * int32 name length, the name, padding to 4 bytes, int32 script length, the script. Older
 * versions of the library ship next to it under versioned names (colors_general_0_21_1, ...);
 * the exact name is the one the game uses now.
 */
export function findColorLibrary(buf: Buffer): GameColor[] | null {
  const needle = Buffer.alloc(4 + NAME.length)
  needle.writeInt32LE(NAME.length, 0)
  needle.write(NAME, 4, 'latin1')
  for (let at = buf.indexOf(needle); at >= 0; at = buf.indexOf(needle, at + 1)) {
    let p = at + needle.length
    p += (4 - (NAME.length % 4)) % 4
    if (p + 4 > buf.length) break
    const len = buf.readInt32LE(p)
    p += 4
    if (len <= 0 || len > 4 * 1024 * 1024 || p + len > buf.length) continue
    const lib = parseLibrary(buf.toString('utf8', p, p + len))
    if (lib) return lib
  }
  return null
}
