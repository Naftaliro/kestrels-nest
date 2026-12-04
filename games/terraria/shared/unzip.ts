// Reading zip files (the official server zips) with nothing but zlib: the central directory,
// stored and deflated entries, sizes and CRCs checked, names checked so nothing lands outside
// the target folder. No zip64 (the files here are 60 MB). The inflate function is handed in,
// so this stays free of Node. Valheim has its own reader/writer for Thunderstore packages;
// both could move to core later.

export interface ZipItem {
  /** forward slashes, as stored */
  name: string
  dir: boolean
  method: number
  compressedSize: number
  size: number
  crc32: number
  /** local header offset */
  offset: number
  /** unix mode bits when the zip was made on a unix system (0 otherwise) */
  mode: number
}

const u16 = (d: Uint8Array, o: number) => d[o] | (d[o + 1] << 8)
const u32 = (d: Uint8Array, o: number) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function listZip(zip: Uint8Array, maxEntries = 20000): ZipItem[] {
  let eocd = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (u32(zip, i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error("That isn't a zip file (or it's cut off).")
  const count = u16(zip, eocd + 10)
  let o = u32(zip, eocd + 16)
  if (count > maxEntries) throw new Error('The zip has too many files in it.')
  const out: ZipItem[] = []
  for (let i = 0; i < count; i++) {
    if (u32(zip, o) !== 0x02014b50) throw new Error('The zip is damaged.')
    const madeBy = u16(zip, o + 4) >> 8
    const method = u16(zip, o + 10)
    const crc = u32(zip, o + 16)
    const csize = u32(zip, o + 20)
    const size = u32(zip, o + 24)
    const nlen = u16(zip, o + 28)
    const elen = u16(zip, o + 30)
    const clen = u16(zip, o + 32)
    const ext = u32(zip, o + 38)
    const off = u32(zip, o + 42)
    if (csize === 0xffffffff || size === 0xffffffff || off === 0xffffffff) throw new Error('The zip is too big for this reader (zip64).')
    const name = new TextDecoder('utf-8').decode(zip.subarray(o + 46, o + 46 + nlen)).replace(/\\/g, '/')
    out.push({ name, dir: name.endsWith('/'), method, compressedSize: csize, size, crc32: crc, offset: off, mode: madeBy === 3 ? (ext >>> 16) & 0o777 : 0 })
    o += 46 + nlen + elen + clen
  }
  return out
}

/** One entry's bytes, checked against its size and CRC. */
export function readItem(zip: Uint8Array, e: ZipItem, inflateRaw: (data: Uint8Array) => Uint8Array): Uint8Array {
  if (u32(zip, e.offset) !== 0x04034b50) throw new Error(`The zip is damaged at ${e.name}.`)
  const start = e.offset + 30 + u16(zip, e.offset + 26) + u16(zip, e.offset + 28)
  const raw = zip.subarray(start, start + e.compressedSize)
  let data: Uint8Array
  if (e.method === 0) data = raw
  else if (e.method === 8) data = inflateRaw(raw)
  else throw new Error(`${e.name} is packed in a way this reader doesn't know (method ${e.method}).`)
  if (data.length !== e.size) throw new Error(`${e.name} came out the wrong size.`)
  if (crc32(data) !== e.crc32) throw new Error(`${e.name} is damaged (checksum).`)
  return data
}

/** A zip name as a safe relative path under the target ("a/b.txt"), null for anything odd. */
export function safeRelative(name: string): string | null {
  const n = name.replace(/\\/g, '/').replace(/^\.\/+/, '')
  if (!n || n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.includes('\0')) return null
  const parts = n.split('/').filter(Boolean)
  if (parts.some(p => p === '..' || p === '.')) return null
  return parts.join('/')
}

/**
 * The files to unpack from under `prefix` ("1462/Windows/"), with their paths relative to it.
 * only: a list of relative names to keep (the portable build's few files).
 */
export function selectUnder(items: ZipItem[], prefix: string, only?: string[]): Array<{ item: ZipItem; rel: string }> {
  const out: Array<{ item: ZipItem; rel: string }> = []
  const p = prefix.replace(/\\/g, '/')
  for (const item of items) {
    if (item.dir || !item.name.startsWith(p)) continue
    const rel = safeRelative(item.name.slice(p.length))
    if (!rel) continue
    if (only && !only.includes(rel)) continue
    out.push({ item, rel })
  }
  return out
}
