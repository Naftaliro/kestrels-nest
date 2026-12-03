// Minimal ZIP reader/writer (store + deflate) on node:zlib, so the module
// needs no npm dependency. Enough for Thunderstore packages and r2modman
// profile exports. No zip64, no encryption, no multi-disk.

import { deflateRawSync, inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** Forward-slash path as stored (backslashes normalized). Directories end with "/". */
  name: string;
  isDirectory: boolean;
  method: number;
  compressedSize: number;
  size: number;
  crc32: number;
  /** Offset of the local header. */
  offset: number;
}

export interface ZipLimits {
  /** Max total uncompressed bytes (zip bomb guard). Default 2 GiB. */
  maxTotalBytes?: number;
  /** Max entries. Default 20000. */
  maxEntries?: number;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function view(b: Uint8Array): DataView {
  return new DataView(b.buffer, b.byteOffset, b.byteLength);
}

/** Lists entries from the central directory. Throws on malformed/unsupported archives. */
export function listZip(zip: Uint8Array, limits: ZipLimits = {}): ZipEntry[] {
  const dv = view(zip);
  const maxEntries = limits.maxEntries ?? 20000;
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file (no end of central directory)');
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('zip64 archives are not supported');
  if (count > maxEntries) throw new Error(`Too many entries (${count})`);
  if (cdOffset + cdSize > zip.length) throw new Error('Corrupt zip (central directory out of range)');
  const out: ZipEntry[] = [];
  let p = cdOffset;
  const dec = new TextDecoder('utf-8');
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Corrupt zip (bad central directory entry)');
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const offset = dv.getUint32(p + 42, true);
    const name = dec.decode(zip.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/');
    out.push({ name, isDirectory: name.endsWith('/'), method, compressedSize: csize, size: usize, crc32: crc, offset });
    p += 46 + nlen + xlen + clen;
  }
  const total = out.reduce((a, e) => a + e.size, 0);
  if (total > (limits.maxTotalBytes ?? 2 * 1024 ** 3)) throw new Error(`Archive too large when extracted (${total} bytes)`);
  return out;
}

/** Reads one entry's bytes, verifying size and CRC. */
export function readZipEntry(zip: Uint8Array, e: ZipEntry): Uint8Array {
  if (e.isDirectory) return new Uint8Array();
  const dv = view(zip);
  if (dv.getUint32(e.offset, true) !== 0x04034b50) throw new Error(`Corrupt zip (bad local header for ${e.name})`);
  const nlen = dv.getUint16(e.offset + 26, true);
  const xlen = dv.getUint16(e.offset + 28, true);
  const start = e.offset + 30 + nlen + xlen;
  const raw = zip.subarray(start, start + e.compressedSize);
  let data: Uint8Array;
  if (e.method === 0) data = raw;
  else if (e.method === 8) data = new Uint8Array(inflateRawSync(raw, { maxOutputLength: Math.max(1, e.size) }));
  else throw new Error(`Unsupported compression method ${e.method} for ${e.name}`);
  if (data.length !== e.size) throw new Error(`Size mismatch for ${e.name}`);
  if (crc32(data) !== e.crc32) throw new Error(`CRC mismatch for ${e.name}`);
  return data;
}

export function readZip(zip: Uint8Array, limits?: ZipLimits): Map<string, Uint8Array> {
  const m = new Map<string, Uint8Array>();
  for (const e of listZip(zip, limits)) if (!e.isDirectory) m.set(e.name, readZipEntry(zip, e));
  return m;
}

/**
 * Returns a safe relative path ("a/b.txt") or null if the entry would escape
 * the target folder (absolute, drive letter, "..", empty segments, NUL).
 */
export function safeRelativePath(name: string): string | null {
  const n = name.replace(/\\/g, '/');
  if (!n || n.includes('\u0000') || n.startsWith('/') || /^[A-Za-z]:/.test(n)) return null;
  const parts = n.split('/').filter((s) => s !== '' && s !== '.');
  if (!parts.length || parts.some((s) => s === '..')) return null;
  return parts.join('/');
}

export interface ZipWriteEntry {
  name: string;
  data: Uint8Array;
  mtime?: Date;
}

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Writes a zip (deflate when it helps, store otherwise). Names must be relative forward-slash paths. */
export function writeZip(entries: ZipWriteEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const safe = safeRelativePath(e.name);
    if (!safe) throw new Error(`Unsafe zip entry name: ${e.name}`);
    const name = enc.encode(safe);
    const crc = crc32(e.data);
    const deflated = new Uint8Array(deflateRawSync(e.data));
    const useDeflate = deflated.length < e.data.length;
    const body = useDeflate ? deflated : e.data;
    const { time, date } = dosTime(e.mtime ?? new Date(2026, 0, 1));
    const lh = new Uint8Array(30 + name.length);
    const l = view(lh);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true); // UTF-8 names
    l.setUint16(8, useDeflate ? 8 : 0, true);
    l.setUint16(10, time, true);
    l.setUint16(12, date, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, body.length, true);
    l.setUint32(22, e.data.length, true);
    l.setUint16(26, name.length, true);
    lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length);
    const c = view(ch);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, useDeflate ? 8 : 0, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, e.data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    ch.set(name, 46);
    locals.push(lh, body);
    centrals.push(ch);
    offset += lh.length + body.length;
  }
  const cdSize = centrals.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array(22);
  const ev = view(end);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...locals, ...centrals, end];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let p = 0;
  for (const part of all) { out.set(part, p); p += part.length; }
  return out;
}
