import { describe, expect, it } from 'vitest';
import {
  detectLoader,
  doorstopArgs,
  installedFromPluginFolders,
  isDisabledFileSet,
  planLoaderInstall,
  planModInstall,
  toggleOps,
  type InstallOp,
} from './planner';
import { BEPINEX_ROUTES, type ThunderstoreCommunity } from './community';

// Valheim's community (its routes add BepInEx/SlimVML)
const VH: Pick<ThunderstoreCommunity, 'loader' | 'routes'> = {
  loader: { fullName: 'denikson-BepInExPack_Valheim', rootFolder: 'BepInExPack_Valheim' },
  routes: [...BEPINEX_ROUTES, { route: 'BepInEx/SlimVML', extensions: [], subdir: true }],
};

// Entry names of denikson-BepInExPack_Valheim-5.4.2360.zip (unzip -l, 2026-12-03).
const BEP_ENTRIES = [
  'CHANGELOG.md', 'README.md', 'icon.png', 'BepInExPack_Valheim/', 'BepInExPack_Valheim/.doorstop_version', 'BepInExPack_Valheim/changelog.txt',
  'BepInExPack_Valheim/doorstop_config.ini', 'BepInExPack_Valheim/start_game_bepinex.sh', 'BepInExPack_Valheim/start_server_bepinex.sh',
  'BepInExPack_Valheim/winhttp.dll', 'BepInExPack_Valheim/BepInEx/', 'BepInExPack_Valheim/BepInEx/config/', 'BepInExPack_Valheim/BepInEx/config/BepInEx.cfg',
  'BepInExPack_Valheim/BepInEx/core/', 'BepInExPack_Valheim/BepInEx/core/0Harmony.dll', 'BepInExPack_Valheim/BepInEx/core/BepInEx.Preloader.dll',
  'BepInExPack_Valheim/BepInEx/core/BepInEx.dll', 'BepInExPack_Valheim/doorstop_libs/', 'BepInExPack_Valheim/doorstop_libs/libdoorstop_x64.dylib',
  'BepInExPack_Valheim/doorstop_libs/libdoorstop_x64.so', 'manifest.json',
];

const copies = (ops: InstallOp[]) => ops.filter((o) => o.op === 'copy').map((o) => (o.op === 'copy' ? `${o.from} -> ${o.to}${o.overwrite === 'ifMissing' ? ' (keep)' : ''}` : ''));

describe('planLoaderInstall', () => {
  it('windows server, in place: proxy + BepInEx, no linux bits, config kept if present', () => {
    const p = planLoaderInstall(VH, BEP_ENTRIES, { target: 'server', platform: 'win32', mode: 'inPlace' });
    expect(copies(p.gameOps)).toEqual([
      'BepInExPack_Valheim/.doorstop_version -> .doorstop_version',
      'BepInExPack_Valheim/changelog.txt -> changelog.txt',
      'BepInExPack_Valheim/doorstop_config.ini -> doorstop_config.ini',
      'BepInExPack_Valheim/winhttp.dll -> winhttp.dll',
      'BepInExPack_Valheim/BepInEx/config/BepInEx.cfg -> BepInEx/config/BepInEx.cfg (keep)',
      'BepInExPack_Valheim/BepInEx/core/0Harmony.dll -> BepInEx/core/0Harmony.dll',
      'BepInExPack_Valheim/BepInEx/core/BepInEx.Preloader.dll -> BepInEx/core/BepInEx.Preloader.dll',
      'BepInExPack_Valheim/BepInEx/core/BepInEx.dll -> BepInEx/core/BepInEx.dll',
    ]);
    expect(p.profileOps).toEqual([]);
    expect(p.gameOps.filter((o) => o.op === 'mkdir').map((o) => o.to)).toEqual(['BepInEx/plugins', 'BepInEx/config', 'BepInEx/patchers']);
    expect(p.warnings).toEqual([]);
  });

  it('linux server: doorstop libs + start_server script made executable, no winhttp', () => {
    const p = planLoaderInstall(VH, BEP_ENTRIES, { target: 'server', platform: 'linux', mode: 'inPlace' });
    const c = copies(p.gameOps).join('\n');
    expect(c).toContain('-> start_server_bepinex.sh');
    expect(c).toContain('-> doorstop_libs/libdoorstop_x64.so');
    expect(c).not.toContain('winhttp');
    expect(c).not.toContain('start_game_bepinex.sh');
    expect(p.gameOps).toContainEqual({ op: 'chmod', to: 'start_server_bepinex.sh', mode: 0o755 });
  });

  it('windows client profile mode: only proxy files in the game folder', () => {
    const p = planLoaderInstall(VH, BEP_ENTRIES, { target: 'client', platform: 'win32', mode: 'profile' });
    expect(p.gameFiles).toEqual(['.doorstop_version', 'changelog.txt', 'doorstop_config.ini', 'winhttp.dll']);
    expect(copies(p.profileOps)).toContain('BepInExPack_Valheim/BepInEx/core/BepInEx.dll -> BepInEx/core/BepInEx.dll');
    expect(doorstopArgs('C:\\Hub\\profiles\\Friends\\', 'win32')).toEqual(['--doorstop-enabled', 'true', '--doorstop-target-assembly', 'C:\\Hub\\profiles\\Friends\\BepInEx\\core\\BepInEx.Preloader.dll']);
  });

  it('linux client profile mode: start_game script + doorstop libs in the game folder, BepInEx in the profile', () => {
    const p = planLoaderInstall(VH, BEP_ENTRIES, { target: 'client', platform: 'linux', mode: 'profile' });
    expect(p.gameFiles).toEqual(['.doorstop_version', 'changelog.txt', 'start_game_bepinex.sh', 'doorstop_libs/libdoorstop_x64.so']);
    expect(p.gameOps).toContainEqual({ op: 'chmod', to: 'start_game_bepinex.sh', mode: 0o755 });
    expect(copies(p.profileOps)).toContain('BepInExPack_Valheim/BepInEx/core/BepInEx.Preloader.dll -> BepInEx/core/BepInEx.Preloader.dll');
    expect(doorstopArgs('/home/bob/.local/share/gamehub/profiles/valheim/Friends/', 'linux'))
      .toEqual(['--doorstop-enabled', 'true', '--doorstop-target-assembly', '/home/bob/.local/share/gamehub/profiles/valheim/Friends/BepInEx/core/BepInEx.Preloader.dll']);
  });

  it('warns when the zip is not the BepInEx pack', () => {
    expect(planLoaderInstall(VH, ['x/y.dll'], { target: 'server', platform: 'win32', mode: 'inPlace' }).warnings[0]).toMatch(/Preloader/);
  });
});

describe('planModInstall (r2modman rules)', () => {
  it('flat package: everything into BepInEx/plugins/Owner-Name', () => {
    const p = planModInstall(VH, 'JereKuusela-Server_devcommands', ['manifest.json', 'icon.png', 'README.md', 'CHANGELOG.md', 'ServerDevcommands.dll']);
    expect(copies(p.ops)).toEqual([
      'manifest.json -> BepInEx/plugins/JereKuusela-Server_devcommands/manifest.json',
      'icon.png -> BepInEx/plugins/JereKuusela-Server_devcommands/icon.png',
      'README.md -> BepInEx/plugins/JereKuusela-Server_devcommands/README.md',
      'CHANGELOG.md -> BepInEx/plugins/JereKuusela-Server_devcommands/CHANGELOG.md',
      'ServerDevcommands.dll -> BepInEx/plugins/JereKuusela-Server_devcommands/ServerDevcommands.dll',
    ]);
    expect(p.ownedDirs).toEqual(['BepInEx/plugins/JereKuusela-Server_devcommands']);
    expect(p.looseFiles).toEqual([]);
  });

  it('plugins/ and config/ folders keep structure; config is shared and not overwritten', () => {
    const p = planModInstall(VH, 'Owner-Mod', ['manifest.json', 'plugins/', 'plugins/Mod.dll', 'plugins/Assets/mod.bundle', 'config/owner.mod.cfg']);
    expect(copies(p.ops)).toEqual([
      'manifest.json -> BepInEx/plugins/Owner-Mod/manifest.json',
      'plugins/Mod.dll -> BepInEx/plugins/Owner-Mod/Mod.dll',
      'plugins/Assets/mod.bundle -> BepInEx/plugins/Owner-Mod/Assets/mod.bundle',
      'config/owner.mod.cfg -> BepInEx/config/owner.mod.cfg (keep)',
    ]);
    expect(p.looseFiles).toEqual(['BepInEx/config/owner.mod.cfg']);
  });

  it('BepInEx/ root folder, patchers, monomod and nested unknown folders', () => {
    const p = planModInstall(VH, 'Owner-Big', [
      'BepInEx/plugins/Big/Big.dll', 'BepInEx/patchers/BigPatcher.dll', 'Extra.mm.dll', 'Assets/Textures/a.png', '../../evil.dll', 'C:/abs.dll',
    ]);
    expect(copies(p.ops)).toEqual([
      'Extra.mm.dll -> BepInEx/monomod/Owner-Big/Extra.mm.dll',
      'BepInEx/plugins/Big/Big.dll -> BepInEx/plugins/Owner-Big/Big/Big.dll',
      'BepInEx/patchers/BigPatcher.dll -> BepInEx/patchers/Owner-Big/BigPatcher.dll',
      'Assets/Textures/a.png -> BepInEx/plugins/Owner-Big/a.png',
    ]);
    expect(p.ownedDirs).toEqual(['BepInEx/monomod/Owner-Big', 'BepInEx/patchers/Owner-Big', 'BepInEx/plugins/Owner-Big']);
    expect(p.warnings.filter((w) => /unsafe/.test(w))).toHaveLength(2);
  });

  it('warns about collisions and dll-less packages; rejects the loader and bad names', () => {
    expect(planModInstall(VH, 'A-B', ['x/readme.txt', 'y/readme.txt']).warnings.join(' ')).toMatch(/both go to.*later one wins/);
    expect(planModInstall(VH, 'A-Pack', ['manifest.json', 'icon.png', 'README.md']).warnings.join(' ')).toMatch(/no files besides its metadata/);
    expect(() => planModInstall(VH, 'denikson-BepInExPack_Valheim', [])).toThrow();
    expect(() => planModInstall(VH, '../x', [])).toThrow();
  });
});

describe('enable/disable and detection', () => {
  it('toggles with .old like r2modman', () => {
    const files = ['BepInEx/plugins/A-B/A.dll', 'BepInEx/plugins/A-B/manifest.json'];
    const off = toggleOps(files, false);
    expect(off).toEqual([
      { from: 'BepInEx/plugins/A-B/A.dll', to: 'BepInEx/plugins/A-B/A.dll.old' },
      { from: 'BepInEx/plugins/A-B/manifest.json', to: 'BepInEx/plugins/A-B/manifest.json.old' },
    ]);
    const disabled = off.map((o) => o.to);
    expect(isDisabledFileSet(disabled)).toBe(true);
    expect(toggleOps(disabled, true).map((o) => o.to)).toEqual(files);
    expect(toggleOps(files, true)).toEqual([]);
  });

  it('detects loader state per platform', () => {
    const have = new Set(['winhttp.dll', 'BepInEx/core/BepInEx.Preloader.dll']);
    expect(detectLoader((p) => have.has(p), 'win32')).toEqual({ state: 'partial', missing: ['doorstop_config.ini'] });
    expect(detectLoader(() => false, 'linux').state).toBe('none');
    expect(detectLoader(() => true, 'linux').state).toBe('installed');
  });

  it('reads installed mods from plugin folders', () => {
    expect(installedFromPluginFolders([
      { name: 'JereKuusela-Server_devcommands', manifestJson: '\uFEFF{"name":"Server_devcommands","version_number":"1.117.0"}', files: ['a.dll'] },
      { name: 'HandInstalled', files: ['x.dll.old'] },
      { name: 'Broken-Thing', manifestJson: '{not json' },
    ])).toEqual([
      { fullName: 'JereKuusela-Server_devcommands', version: '1.117.0', enabled: true, managed: true },
      { fullName: 'HandInstalled', version: 'unknown', enabled: false, managed: false },
      { fullName: 'Broken-Thing', version: 'unknown', enabled: true, managed: false },
    ]);
  });
});
