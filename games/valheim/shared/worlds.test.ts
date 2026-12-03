import { describe, expect, it } from 'vitest';
import type { DirEntry } from './types';
import {
  charactersDir,
  defaultSaveDir,
  discoverWorlds,
  planWorldUpload,
  serverDataPaths,
  steamCloudDirs,
  worldPaths,
  worldsDir,
} from './worlds';

const f = (name: string, size = 1, mtimeMs = 1): DirEntry => ({ name, isDirectory: false, size, mtimeMs });
const d = (name: string): DirEntry => ({ name, isDirectory: true });

// Real layout of C:\GHTest\valheim\save-run\worlds_local\GHTestWorld after save 3 (2026-12-03).
const REAL_FOLDER = [f('00_00__0_1.chunk', 1504, 10), f('_main.3.chunks', 21, 20), f('_main.3.db2', 144869, 20), f('_main.3.fwl2', 243, 20), f('_main.3.ok', 4, 21)];

describe('discoverWorlds', () => {
  it('reads a real 1.0 folder world', () => {
    const w = discoverWorlds([d('GHTestWorld')], () => REAL_FOLDER);
    expect(w).toEqual([{
      name: 'GHTestWorld', format: 'folder', entries: ['GHTestWorld'], saveNumber: 3, complete: true,
      sizeBytes: 1504 + 21 + 144869 + 243 + 4, lastModifiedMs: 21, backups: [], notes: [],
    }]);
  });

  it('a freshly created folder world (only _main.0.fwl2) is not complete', () => {
    const w = discoverWorlds([d('New')], () => [f('_main.0.fwl2', 57)]);
    expect(w[0].complete).toBe(false);
    expect(w[0].saveNumber).toBeUndefined();
    expect(w[0].notes[0]).toMatch(/never saved/);
  });

  it('picks the highest complete save and notes leftovers (crash mid-save)', () => {
    const files = [f('_main.4.fwl2'), f('_main.4.db2'), f('_main.4.chunks'), f('_main.4.ok'), f('_main.5.fwl2'), f('_main.5.db2')];
    const w = discoverWorlds([d('W')], () => files)[0];
    expect(w.saveNumber).toBe(4);
    expect(w.notes.join(' ')).toMatch(/Leftover files from other saves: 5/);
  });

  it('reads legacy pairs, .old files, auto and migration backups, and ignores unrelated entries', () => {
    const entries = [
      f('Midgard.fwl'), f('Midgard.db', 300000), f('Midgard.fwl.old'), f('Midgard.db.old'),
      f('Midgard_backup_auto-20250214203000.fwl'), f('Midgard_backup_auto-20250214203000.db'),
      f('Midgard_backup_20260906-115918.fwl'), f('Midgard_backup_20260906-115918.db'),
      f('Unsaved.fwl'), f('notes.txt'), d('emptydir'),
    ];
    const w = discoverWorlds(entries, () => []);
    expect(w.map((x) => x.name)).toEqual(['Midgard', 'Unsaved']);
    const m = w[0];
    expect(m).toMatchObject({ format: 'legacy', complete: true, entries: ['Midgard.fwl', 'Midgard.db'], sizeBytes: 300001 });
    expect(m.backups).toEqual([
      { entries: ['Midgard_backup_20260906-115918.fwl', 'Midgard_backup_20260906-115918.db'], kind: 'migration', timestamp: '2026-09-06 11:59:18', format: 'legacy' },
      { entries: ['Midgard_backup_auto-20250214203000.fwl', 'Midgard_backup_auto-20250214203000.db'], kind: 'auto', timestamp: '2025-02-14 20:30:00', format: 'legacy' },
      { entries: ['Midgard.fwl.old', 'Midgard.db.old'], kind: 'old', format: 'legacy' },
    ]);
    expect(w[1]).toMatchObject({ complete: false });
    expect(w[1].notes[0]).toMatch(/never saved/);
  });

  it('a migrated world: 1.0 folder plus the legacy backup pair', () => {
    const w = discoverWorlds([d('Midgard'), f('Midgard_backup_20260906-115918.db'), f('Midgard_backup_20260906-115918.fwl')], () => REAL_FOLDER);
    expect(w).toHaveLength(1);
    expect(w[0].format).toBe('folder');
    expect(w[0].backups[0]).toMatchObject({ kind: 'migration', format: 'legacy' });
  });

  it('backup folders in the 1.0 format attach to their world', () => {
    const w = discoverWorlds([d('W'), d('W_backup_auto-20261203-140000')], () => REAL_FOLDER);
    expect(w).toHaveLength(1);
    expect(w[0].backups).toEqual([{ entries: ['W_backup_auto-20261203-140000'], kind: 'auto', timestamp: '2026-12-03 14:00:00', format: 'folder' }]);
  });
});

describe('paths', () => {
  it('default save dirs per platform', () => {
    expect(defaultSaveDir('win32', { USERPROFILE: 'C:\\Users\\bob' })).toBe('C:\\Users\\bob\\AppData\\LocalLow\\IronGate\\Valheim');
    expect(defaultSaveDir('linux', { HOME: '/home/bob' })).toBe('/home/bob/.config/unity3d/IronGate/Valheim');
    expect(defaultSaveDir('linux', { HOME: '/home/bob', XDG_CONFIG_HOME: '/cfg' })).toBe('/cfg/unity3d/IronGate/Valheim');
    expect(defaultSaveDir('darwin', { HOME: '/Users/bob' })).toBe('/Users/bob/Library/Application Support/IronGate/Valheim');
    expect(() => defaultSaveDir('win32', {})).toThrow();
  });
  it('derived folders', () => {
    expect(worldsDir('C:\\GHTest\\valheim\\save-run\\', 'win32')).toBe('C:\\GHTest\\valheim\\save-run\\worlds_local');
    expect(charactersDir('/srv/vh', 'linux')).toBe('/srv/vh/characters_local');
    expect(steamCloudDirs('C:\\Program Files (x86)\\Steam', '12345', 'win32').worlds).toBe('C:\\Program Files (x86)\\Steam\\userdata\\12345\\892970\\remote\\worlds');
    expect(serverDataPaths('/srv/vh', 'linux')).toEqual(['/srv/vh/worlds_local', '/srv/vh/adminlist.txt', '/srv/vh/bannedlist.txt', '/srv/vh/permittedlist.txt']);
    expect(worldPaths('/srv/vh', { entries: ['A.fwl', 'A.db'] }, 'linux')).toEqual(['/srv/vh/worlds_local/A.fwl', '/srv/vh/worlds_local/A.db']);
  });
});

describe('planWorldUpload', () => {
  const folderWorld = discoverWorlds([d('Midgard')], () => REAL_FOLDER)[0];
  const legacyWorld = discoverWorlds([f('Old.fwl'), f('Old.db')], () => [])[0];

  it('copies a 1.0 world folder whole and reports replacement', () => {
    const p = planWorldUpload(folderWorld, 'C:\\Users\\bob\\AppData\\LocalLow\\IronGate\\Valheim', 'C:\\srv\\save', [d('Midgard')], 'win32');
    expect(p).toEqual({
      worldArg: 'Midgard',
      ops: [{ kind: 'dir', from: 'C:\\Users\\bob\\AppData\\LocalLow\\IronGate\\Valheim\\worlds_local\\Midgard', to: 'C:\\srv\\save\\worlds_local\\Midgard' }],
      replaces: ['Midgard'],
      warnings: [],
    });
  });

  it('copies a legacy pair with rename and warns about conflicts', () => {
    const p = planWorldUpload(legacyWorld, '/home/bob/v', '/srv/v', [d('NewName')], 'linux', 'NewName');
    expect(p.ops).toEqual([
      { kind: 'file', from: '/home/bob/v/worlds_local/Old.fwl', to: '/srv/v/worlds_local/NewName.fwl' },
      { kind: 'file', from: '/home/bob/v/worlds_local/Old.db', to: '/srv/v/worlds_local/NewName.db' },
    ]);
    expect(p.worldArg).toBe('NewName');
    expect(p.warnings.join(' ')).toMatch(/1.0 folder named NewName/);
    const p2 = planWorldUpload(folderWorld, '/a', '/b', [f('Midgard.fwl')], 'linux');
    expect(p2.warnings.join(' ')).toMatch(/legacy Midgard.fwl/);
  });
});
