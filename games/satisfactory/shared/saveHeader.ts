// The uncompressed header at the start of a .sav file: enough to tell which world (session) a
// save belongs to, when it was made and how long the world has been played, without the server.
// Layout (header version 14, save version 60, game 1.2.5; checked on real saves):
//   int32 headerVersion, int32 saveVersion, int32 buildVersion,
//   FString saveName (v14+), FString mapName, FString mapOptions, FString sessionName,
//   int32 playDurationSeconds, int64 saveDateTime (.NET ticks, UTC), int8 sessionVisibility,
//   int32 editorObjectVersion, FString modMetadata, int32 isModdedSave, FString saveIdentifier, ...
// FString: int32 length including the trailing 0; negative = UTF-16 with -length characters.
// Pure.

export interface SaveFileHeader {
  headerVersion: number
  saveVersion: number
  buildVersion: number
  saveName?: string
  mapName: string
  mapOptions: string
  sessionName: string
  playDurationSeconds: number
  /** ms since 1970 (UTC) */
  savedAtMs: number
  modded?: boolean
}

class Reader {
  at = 0
  constructor(private b: Uint8Array, private v = new DataView(b.buffer, b.byteOffset, b.byteLength)) {}
  need(n: number) { if (this.at + n > this.b.length) throw new Error('short') }
  i32() { this.need(4); const x = this.v.getInt32(this.at, true); this.at += 4; return x }
  i8() { this.need(1); return this.v.getInt8(this.at++) }
  i64() { this.need(8); const x = this.v.getBigInt64(this.at, true); this.at += 8; return x }
  str(): string {
    const n = this.i32()
    if (n === 0) return ''
    if (n > 0) {
      if (n > 4096) throw new Error('long')
      this.need(n)
      const s = new TextDecoder('latin1').decode(this.b.subarray(this.at, this.at + n - 1))
      this.at += n
      return s
    }
    const chars = -n
    if (chars > 4096) throw new Error('long')
    this.need(chars * 2)
    const s = new TextDecoder('utf-16le').decode(this.b.subarray(this.at, this.at + (chars - 1) * 2))
    this.at += chars * 2
    return s
  }
}

// .NET ticks (100 ns since 0001-01-01) to Unix ms
const TICKS_AT_EPOCH = 621355968000000000n
export const ticksToMs = (t: bigint) => Number((t - TICKS_AT_EPOCH) / 10000n)

/** The header, or null when the bytes aren't a save the app knows how to read. */
export function readSaveHeader(bytes: Uint8Array): SaveFileHeader | null {
  try {
    const r = new Reader(bytes)
    const headerVersion = r.i32()
    if (headerVersion < 5 || headerVersion > 40) return null
    const saveVersion = r.i32()
    const buildVersion = r.i32()
    const saveName = headerVersion >= 14 ? r.str() : undefined
    const mapName = r.str()
    const mapOptions = r.str()
    const sessionName = r.str()
    const playDurationSeconds = r.i32()
    const savedAtMs = ticksToMs(r.i64())
    let modded: boolean | undefined
    if (headerVersion >= 8) {
      r.i8() // session visibility
      r.i32() // editor object version
      r.str() // mod metadata
      modded = r.i32() !== 0
    }
    if (!sessionName || playDurationSeconds < 0) return null
    return { headerVersion, saveVersion, buildVersion, ...(saveName !== undefined ? { saveName } : {}), mapName, mapOptions, sessionName, playDurationSeconds, savedAtMs, ...(modded !== undefined ? { modded } : {}) }
  } catch {
    return null
  }
}
