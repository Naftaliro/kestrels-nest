import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { crc32, listZip, readZip, readZipEntry, safeRelativePath, writeZip } from './zip';

const enc = new TextEncoder();
const dec = new TextDecoder();

describe('zip', () => {
  it('crc32 matches the known value', () => {
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
  });

  it('round-trips stored and deflated entries with utf-8 names', () => {
    const big = enc.encode('x'.repeat(10000));
    const zip = writeZip([
      { name: 'export.r2x', data: enc.encode('profileName: Test\n') },
      { name: 'config/Mod Ä.cfg', data: big },
      { name: 'empty.txt', data: new Uint8Array() },
    ]);
    const entries = listZip(zip);
    expect(entries.map((e) => [e.name, e.method])).toEqual([['export.r2x', 0], ['config/Mod Ä.cfg', 8], ['empty.txt', 0]]);
    const m = readZip(zip);
    expect(dec.decode(m.get('export.r2x'))).toBe('profileName: Test\n');
    expect(m.get('config/Mod Ä.cfg')).toEqual(big);
    expect(m.get('empty.txt')?.length).toBe(0);
  });

  it('detects corruption', () => {
    const zip = writeZip([{ name: 'a.txt', data: enc.encode('hello hello hello') }]);
    const e = listZip(zip)[0];
    const bad = zip.slice();
    bad[30 + 5] ^= 0xff; // flip a byte of the stored data
    expect(() => readZipEntry(bad, e)).toThrow();
    const stored = writeZip([{ name: "b.bin", data: new Uint8Array([1, 2, 3, 4]) }]);
    const s2 = stored.slice();
    s2[30 + 5] ^= 0xff;
    expect(() => readZipEntry(s2, listZip(s2)[0])).toThrow(/CRC/);
    expect(() => listZip(enc.encode('not a zip at all, definitely not'))).toThrow(/Not a zip/);
  });

  it('enforces limits', () => {
    const zip = writeZip([{ name: 'a', data: new Uint8Array(1000) }, { name: 'b', data: new Uint8Array(1000) }]);
    expect(() => listZip(zip, { maxTotalBytes: 1500 })).toThrow(/too large/);
    expect(() => listZip(zip, { maxEntries: 1 })).toThrow(/Too many/);
  });

  it('safeRelativePath rejects traversal and absolute paths', () => {
    expect(safeRelativePath('BepInEx\\plugins\\a.dll')).toBe('BepInEx/plugins/a.dll');
    expect(safeRelativePath('./a//b')).toBe('a/b');
    for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'C:/Windows/x', 'C:x', '', '.', 'a\u0000b']) expect(safeRelativePath(bad), bad).toBeNull();
    expect(() => writeZip([{ name: '../evil', data: new Uint8Array() }])).toThrow();
  });

  it('reads the real BepInExPack_Valheim zip when available', () => {
    const p = 'C:\\GHTest\\valheim\\ts\\dl\\bep.zip';
    if (!existsSync(p)) return;
    const zip = new Uint8Array(readFileSync(p));
    const entries = listZip(zip);
    expect(entries.length).toBe(36);
    const manifest = entries.find((e) => e.name === 'manifest.json')!;
    expect(JSON.parse(dec.decode(readZipEntry(zip, manifest))).name).toBe('BepInExPack_Valheim');
    const all = readZip(zip);
    expect(all.get('BepInExPack_Valheim/winhttp.dll')?.length).toBe(26624);
  });
});
