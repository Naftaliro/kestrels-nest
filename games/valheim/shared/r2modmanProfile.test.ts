import { describe, expect, it } from 'vitest';
import {
  PROFILE_API,
  buildExportR2x,
  buildProfileZip,
  decodeProfilePayload,
  encodeProfilePayload,
  exportProfileCode,
  importProfileCode,
  isExportableProfileFile,
  isProfileKey,
  parseExportR2x,
  profileToRoots,
  readProfileZip,
  type ProfileHttp,
} from './r2modmanProfile';
import { listZip, writeZip } from './zip';

const enc = new TextEncoder();
const dec = new TextDecoder();

// What r2modman's yaml.stringify(new ExportFormat(...)) produces.
const R2MODMAN_YAML = `profileName: Friends Saturday
mods:
  - name: denikson-BepInExPack_Valheim
    version:
      major: 5
      minor: 4
      patch: 2360
    enabled: true
  - name: RandyKnapp-EpicLoot
    version:
      major: 0
      minor: 16
      patch: 1
    enabled: false
`;

describe('export.r2x', () => {
  it('parses r2modman output', () => {
    expect(parseExportR2x(R2MODMAN_YAML)).toEqual({
      name: 'Friends Saturday',
      mods: [
        { fullName: 'denikson-BepInExPack_Valheim', version: '5.4.2360', enabled: true },
        { fullName: 'RandyKnapp-EpicLoot', version: '0.16.1', enabled: false },
      ],
    });
  });

  it('our writer produces the same text r2modman does, and round-trips', () => {
    const p = parseExportR2x(R2MODMAN_YAML);
    expect(buildExportR2x(p.name, p.mods)).toBe(R2MODMAN_YAML);
    expect(parseExportR2x(buildExportR2x('a: "weird" name', p.mods)).name).toBe('a: "weird" name');
    expect(buildExportR2x('Empty', [])).toBe('profileName: Empty\nmods: []\n');
    expect(parseExportR2x('profileName: Empty\nmods: []\n')).toEqual({ name: 'Empty', mods: [] });
  });

  it('accepts other YAML layouts, CRLF, quotes, comments, missing enabled and JSON', () => {
    const y = "# exported\r\nprofileName: 'It''s ours'\r\nmods:\r\n- name: \"sinai-dev-UnityExplorer\"\r\n  version:\r\n    major: 4\r\n    minor: 8\r\n    patch: 2\r\n  extra: ignored\r\n";
    expect(parseExportR2x(y)).toEqual({ name: "It's ours", mods: [{ fullName: 'sinai-dev-UnityExplorer', version: '4.8.2', enabled: true }] });
    const j = JSON.stringify({ profileName: 'J', mods: [{ name: 'A-B', version: { major: 1, minor: 2, patch: 3 }, enabled: false }] });
    expect(parseExportR2x(j).mods).toEqual([{ fullName: 'A-B', version: '1.2.3', enabled: false }]);
  });

  it('rejects broken files', () => {
    expect(() => parseExportR2x('mods: []\n')).toThrow(/profileName/);
    expect(() => parseExportR2x('profileName: x\n')).toThrow(/mods/);
    expect(() => parseExportR2x('profileName: x\nmods:\n  - name: ../evil\n    version:\n      major: 1\n')).toThrow(/Bad mod name/);
  });
});

describe('.r2z zip', () => {
  const profile = {
    name: 'Friends',
    mods: [{ fullName: 'Advize-PlantEverything', version: '1.21.4', enabled: true }, { fullName: 'Off-Mod', version: '1.0.0', enabled: false }],
    files: [
      { path: 'BepInEx/config/advize.PlantEverything.cfg', data: enc.encode('[General]\nEnabled = true\n') },
      { path: 'BepInEx/plugins/Advize-PlantEverything/manifest.json', data: enc.encode('{}') },
      { path: 'BepInEx/plugins/Some-Mod/settings.yml', data: enc.encode('a: 1') },
      { path: 'BepInEx/plugins/Some-Mod/Some.dll', data: enc.encode('MZ') },
      { path: 'mods.yml', data: enc.encode('x') },
    ],
  };

  it('builds an export like r2modman (config/ folder, no dlls, no plugin manifests)', () => {
    const zip = buildProfileZip(profile);
    expect(listZip(zip).map((e) => e.name)).toEqual(['export.r2x', 'config/advize.PlantEverything.cfg', 'BepInEx/plugins/Some-Mod/settings.yml']);
    const back = readProfileZip(zip);
    expect(back.name).toBe('Friends');
    expect(back.mods).toEqual(profile.mods);
    expect(back.files.map((f) => f.path)).toEqual(['BepInEx/config/advize.PlantEverything.cfg', 'BepInEx/plugins/Some-Mod/settings.yml']);
    expect(dec.decode(back.files[0].data)).toBe('[General]\nEnabled = true\n');
    expect(profileToRoots(back)).toEqual(['Advize-PlantEverything-1.21.4']);
  });

  it('import skips executables, unsafe and non-config files', () => {
    const zip = writeZip([
      { name: 'export.r2x', data: enc.encode('profileName: X\nmods: []\n') },
      { name: 'config/ok.cfg', data: enc.encode('a') },
      { name: 'BepInEx/plugins/evil/evil.dll', data: enc.encode('MZ') },
      { name: 'run.bat', data: enc.encode('x') },
      { name: 'image.png', data: enc.encode('x') },
    ]);
    const r = readProfileZip(zip);
    expect(r.files.map((f) => f.path)).toEqual(['BepInEx/config/ok.cfg']);
    expect(r.skipped).toEqual([
      { entry: 'BepInEx/plugins/evil/evil.dll', reason: 'blocked file type' },
      { entry: 'run.bat', reason: 'blocked file type' },
      { entry: 'image.png', reason: 'not a config file' },
    ]);
    expect(() => readProfileZip(writeZip([{ name: 'a.cfg', data: enc.encode('') }]))).toThrow(/export.r2x/);
  });

  it('exportable filter', () => {
    expect(isExportableProfileFile('BepInEx/config/x.cfg')).toBe(true);
    expect(isExportableProfileFile('_state/x-state.yml')).toBe(false);
    expect(isExportableProfileFile('BepInEx/plugins/A-B/manifest.json')).toBe(false);
    expect(isExportableProfileFile('BepInEx/plugins/A-B/data/items.json')).toBe(true);
  });
});

describe('profile codes', () => {
  const zip = buildProfileZip({ name: 'P', mods: [{ fullName: 'A-B', version: '1.0.0', enabled: true }], files: [] });

  it('payload is "#r2modman\\n" + base64(zip)', () => {
    const text = encodeProfilePayload(zip);
    expect(text.startsWith('#r2modman\n')).toBe(true);
    expect(decodeProfilePayload(text)).toEqual(zip);
    expect(decodeProfilePayload('#r2modman' + Buffer.from(zip).toString('base64'))).toEqual(zip);
    expect(() => decodeProfilePayload('PK...')).toThrow(/header/);
    expect(() => decodeProfilePayload('#r2modman\n!!notbase64!!')).toThrow(/base64/);
    expect(() => encodeProfilePayload(new Uint8Array(20_000_001))).toThrow(/limited/);
  });

  it('keys are UUIDs', () => {
    expect(isProfileKey('018c5d3a-7b2e-4f00-9a1b-0123456789ab')).toBe(true);
    expect(isProfileKey('not-a-key')).toBe(false);
    expect(PROFILE_API.get('018c5d3a-7b2e-4f00-9a1b-0123456789ab')).toBe('https://thunderstore.io/api/experimental/legacyprofile/get/018c5d3a-7b2e-4f00-9a1b-0123456789ab/');
  });

  it('import and export go through the injected http (no real network in tests)', async () => {
    const key = '018c5d3a-7b2e-4f00-9a1b-0123456789ab';
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: unknown }> = [];
    const store = new Map<string, string>();
    const http: ProfileHttp = async (url, init) => {
      calls.push({ url, ...init });
      if (init.method === 'POST') { store.set(key, init.body as string); return { status: 200, body: enc.encode(JSON.stringify({ key })) }; }
      const k = url.split('/').at(-2)!;
      const v = store.get(k);
      return v ? { status: 200, body: enc.encode(v) } : { status: 404, body: new Uint8Array() };
    };
    const code = await exportProfileCode(http, { name: 'P', mods: [{ fullName: 'A-B', version: '1.0.0', enabled: true }], files: [] }, 'gamehub-test');
    expect(code).toBe(key);
    expect(calls[0]).toMatchObject({ url: PROFILE_API.create, method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'User-Agent': 'gamehub-test' } });
    const imported = await importProfileCode(http, ` ${key} `, 'gamehub-test');
    expect(imported.mods).toEqual([{ fullName: 'A-B', version: '1.0.0', enabled: true }]);
    await expect(importProfileCode(http, '018c5d3a-7b2e-4f00-9a1b-000000000000', 'x')).rejects.toThrow(/not found/);
    await expect(importProfileCode(http, 'garbage', 'x')).rejects.toThrow(/does not look/);
  });
});
