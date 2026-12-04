import { describe, expect, it } from 'vitest';
import {
  checkServerInstall,
  clientLaunch,
  clientSaveDirCandidates,
  detectClientInstalls,
  existingClientSaveDirs,
  parseAppManifest,
  parseLibraryFolders,
  parseVdf,
  protonSaveDir,
  steamCmdServerArgs,
  steamRootCandidates,
  suggestedProfilesRoot,
  toWinePath,
  type FsProbe,
} from './platform';

/** Fake directory tree: every key is a file (string content) and all parent dirs exist. */
function fakeFs(files: Record<string, string>, caseInsensitive = false): FsProbe {
  const norm = (p: string) => (caseInsensitive ? p.replace(/\//g, '\\').toLowerCase() : p);
  const map = new Map<string, string>();
  const dirs = new Set<string>();
  for (const [p, c] of Object.entries(files)) {
    map.set(norm(p), c);
    const sep = caseInsensitive ? '\\' : '/';
    const parts = norm(p).split(sep);
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join(sep));
  }
  return { exists: (p) => map.has(norm(p)) || dirs.has(norm(p).replace(/[\\/]+$/, '')), readText: (p) => map.get(norm(p)) };
}

const manifest = (installdir = 'Valheim', flags = 4) =>
  `"AppState"\n{\n\t"appid"\t\t"892970"\n\t"name"\t\t"Valheim"\n\t"StateFlags"\t\t"${flags}"\n\t"installdir"\t\t"${installdir}"\n\t"buildid"\t\t"27032950"\n}\n`;

const libVdf = (paths: string[]) =>
  `"libraryfolders"\n{\n${paths.map((p, i) => `\t"${i}"\n\t{\n\t\t"path"\t\t"${p.replace(/\\/g, '\\\\')}"\n\t\t"label"\t\t""\n\t\t"apps"\n\t\t{\n\t\t\t"892970"\t\t"1"\n\t\t}\n\t}\n`).join('')}}\n`;

describe('VDF', () => {
  it('parses nested KeyValues with escapes and comments', () => {
    expect(parseVdf('// c\n"a"\n{\n "b" "x\\\\y\\"z"\n "c" { "d" "1" }\n e f\n}')).toEqual({ a: { b: 'x\\y"z', c: { d: '1' }, e: 'f' } });
    expect(() => parseVdf('"a" {')).toThrow(/Unclosed/);
  });

  it('reads both libraryfolders.vdf formats', () => {
    expect(parseLibraryFolders(libVdf(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']))).toEqual([
      { path: 'C:\\Program Files (x86)\\Steam', apps: ['892970'] },
      { path: 'D:\\SteamLibrary', apps: ['892970'] },
    ]);
    expect(parseLibraryFolders('"LibraryFolders"\n{\n"TimeNextStatsReport" "1"\n"ContentStatsID" "2"\n"1" "/mnt/games/SteamLibrary"\n}')).toEqual([{ path: '/mnt/games/SteamLibrary', apps: [] }]);
  });

  it('reads an appmanifest (shape copied from a real SteamCMD manifest)', () => {
    expect(parseAppManifest(manifest())).toEqual({ appId: '892970', name: 'Valheim', installDir: 'Valheim', buildId: '27032950', stateFlags: 4 });
    expect(parseAppManifest('"Other" {}')).toBeNull();
  });
});

describe('Steam roots', () => {
  it('Windows: registry path first, then Program Files', () => {
    expect(steamRootCandidates('win32', { 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ProgramFiles: 'C:\\Program Files' }, 'c:/program files (x86)/steam'))
      .toEqual([
        { path: 'c:\\program files (x86)\\steam', flavor: 'windows' },
        { path: 'C:\\Program Files\\Steam', flavor: 'windows' },
      ]);
  });

  it('Linux: native, Flatpak and Snap locations', () => {
    const r = steamRootCandidates('linux', { HOME: '/home/bob' });
    expect(r.map((x) => `${x.flavor}:${x.path}`)).toEqual([
      'native:/home/bob/.local/share/Steam',
      'native:/home/bob/.steam/steam',
      'native:/home/bob/.steam/root',
      'native:/home/bob/.steam/debian-installation',
      'flatpak:/home/bob/.var/app/com.valvesoftware.Steam/.local/share/Steam',
      'flatpak:/home/bob/.var/app/com.valvesoftware.Steam/data/Steam',
      'snap:/home/bob/snap/steam/common/.local/share/Steam',
    ]);
    expect(steamRootCandidates('linux', { HOME: '/home/bob', XDG_DATA_HOME: '/data' })[0].path).toBe('/data/Steam');
    expect(() => steamRootCandidates('linux', {})).toThrow();
  });
});

describe('detectClientInstalls', () => {
  it('Windows: game in a second library listed by libraryfolders.vdf', () => {
    const fs = fakeFs({
      'C:\\Program Files (x86)\\Steam\\steam.exe': '',
      'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf': libVdf(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']),
      'D:\\SteamLibrary\\steamapps\\appmanifest_892970.acf': manifest(),
      'D:\\SteamLibrary\\steamapps\\common\\Valheim\\valheim.exe': '',
    }, true);
    const found = detectClientInstalls('win32', steamRootCandidates('win32', {}), fs);
    expect(found).toEqual([{
      steamRoot: { path: 'C:\\Program Files (x86)\\Steam', flavor: 'windows' }, library: 'D:\\SteamLibrary',
      gameDir: 'D:\\SteamLibrary\\steamapps\\common\\Valheim', exe: 'D:\\SteamLibrary\\steamapps\\common\\Valheim\\valheim.exe',
      runtime: 'windows', buildId: '27032950', fullyInstalled: true,
    }]);
  });

  it('Linux native: ~/.steam/steam and ~/.local/share/Steam are the same library, found once', () => {
    const lib = '/home/bob/.local/share/Steam';
    const files: Record<string, string> = {
      [`${lib}/steamapps/libraryfolders.vdf`]: libVdf([lib]),
      [`${lib}/steamapps/appmanifest_892970.acf`]: manifest(),
      [`${lib}/steamapps/common/Valheim/valheim.x86_64`]: '',
      // the symlink as a fake: same content under the other root
      '/home/bob/.steam/steam/steamapps/libraryfolders.vdf': libVdf([lib]),
    };
    const found = detectClientInstalls('linux', steamRootCandidates('linux', { HOME: '/home/bob' }), fakeFs(files));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ runtime: 'linux-native', exe: `${lib}/steamapps/common/Valheim/valheim.x86_64`, steamRoot: { flavor: 'native' } });
  });

  it('Linux: Proton install (Windows build in a Linux library) and Flatpak Steam side by side', () => {
    const fp = '/home/bob/.var/app/com.valvesoftware.Steam/.local/share/Steam';
    const files: Record<string, string> = {
      [`${fp}/steamapps/libraryfolders.vdf`]: libVdf([fp, '/mnt/games/SteamLibrary']),
      ['/mnt/games/SteamLibrary/steamapps/appmanifest_892970.acf']: manifest('Valheim', 6),
      ['/mnt/games/SteamLibrary/steamapps/common/Valheim/valheim.exe']: '',
      ['/home/bob/snap/steam/common/.local/share/Steam/steamapps/appmanifest_892970.acf']: manifest(),
      // snap library has a manifest but no game files: skipped
    };
    const found = detectClientInstalls('linux', steamRootCandidates('linux', { HOME: '/home/bob' }), fakeFs(files));
    expect(found).toEqual([{
      steamRoot: { path: fp, flavor: 'flatpak' }, library: '/mnt/games/SteamLibrary',
      gameDir: '/mnt/games/SteamLibrary/steamapps/common/Valheim', exe: '/mnt/games/SteamLibrary/steamapps/common/Valheim/valheim.exe',
      runtime: 'proton', buildId: '27032950', fullyInstalled: true,
    }]);
  });

  it('no Steam at all', () => {
    expect(detectClientInstalls('linux', steamRootCandidates('linux', { HOME: '/home/bob' }), fakeFs({}))).toEqual([]);
  });
});

describe('client save folders', () => {
  it('Windows: LocalLow', () => {
    expect(clientSaveDirCandidates('win32', { USERPROFILE: 'C:\\Users\\bob' })).toEqual([{ path: 'C:\\Users\\bob\\AppData\\LocalLow\\IronGate\\Valheim', kind: 'windows', verified: true }]);
  });

  it('Linux: native, Flatpak, Snap and the Proton prefix', () => {
    const proton = detectClientInstalls('linux', [{ path: '/lib', flavor: 'native' }], fakeFs({
      '/lib/steamapps/appmanifest_892970.acf': manifest(),
      '/lib/steamapps/common/Valheim/valheim.exe': '',
    }));
    const c = clientSaveDirCandidates('linux', { HOME: '/home/bob' }, proton);
    expect(c.map((x) => `${x.kind}:${x.path}`)).toEqual([
      'linux-native:/home/bob/.config/unity3d/IronGate/Valheim',
      'flatpak:/home/bob/.var/app/com.valvesoftware.Steam/.config/unity3d/IronGate/Valheim',
      'flatpak:/home/bob/.var/app/com.valvesoftware.Steam/config/unity3d/IronGate/Valheim',
      'snap:/home/bob/snap/steam/common/.config/unity3d/IronGate/Valheim',
      'proton:/lib/steamapps/compatdata/892970/pfx/drive_c/users/steamuser/AppData/LocalLow/IronGate/Valheim',
    ]);
    expect(protonSaveDir('/lib/')).toBe('/lib/steamapps/compatdata/892970/pfx/drive_c/users/steamuser/AppData/LocalLow/IronGate/Valheim');
    // custom XDG_CONFIG_HOME: both it and ~/.config are tried
    expect(clientSaveDirCandidates('linux', { HOME: '/home/bob', XDG_CONFIG_HOME: '/cfg' }).slice(0, 2).map((x) => x.path))
      .toEqual(['/cfg/unity3d/IronGate/Valheim', '/home/bob/.config/unity3d/IronGate/Valheim']);
  });

  it('keeps only folders with saves (fake trees)', () => {
    const fs = fakeFs({
      '/home/bob/.var/app/com.valvesoftware.Steam/.config/unity3d/IronGate/Valheim/worlds_local/Midgard/_main.3.ok': '',
      '/home/bob/.config/unity3d/IronGate/Valheim/prefs': '',
    });
    expect(existingClientSaveDirs(clientSaveDirCandidates('linux', { HOME: '/home/bob' }), fs, 'linux').map((c) => c.kind)).toEqual(['flatpak']);
    const wfs = fakeFs({ 'C:\\Users\\bob\\AppData\\LocalLow\\IronGate\\Valheim\\characters_local\\Bob.fch': '' }, true);
    expect(existingClientSaveDirs(clientSaveDirCandidates('win32', { USERPROFILE: 'C:\\Users\\bob' }), wfs, 'win32')).toHaveLength(1);
  });
});

describe('clientLaunch', () => {
  const win = { steamRoot: { path: 'C:\\Program Files (x86)\\Steam', flavor: 'windows' as const }, library: 'D:\\SteamLibrary', gameDir: 'D:\\SteamLibrary\\steamapps\\common\\Valheim', exe: 'x', runtime: 'windows' as const, fullyInstalled: true };
  const native = { steamRoot: { path: '/home/bob/.local/share/Steam', flavor: 'native' as const }, library: '/home/bob/.local/share/Steam', gameDir: '/g', exe: '/g/valheim.x86_64', runtime: 'linux-native' as const, fullyInstalled: true };
  const flatpak = { ...native, steamRoot: { path: '/home/bob/.var/app/com.valvesoftware.Steam/.local/share/Steam', flavor: 'flatpak' as const }, library: '/home/bob/.var/app/com.valvesoftware.Steam/.local/share/Steam' };
  const proton = { ...native, runtime: 'proton' as const, exe: '/g/valheim.exe' };

  it('Windows profile launch through steam.exe', () => {
    expect(clientLaunch(win, { modded: true, profileDir: 'C:\\Users\\bob\\AppData\\Roaming\\kestrels-nest\\profiles\\valheim\\Friends' })).toEqual({
      exe: 'C:\\Program Files (x86)\\Steam\\steam.exe',
      args: ['-applaunch', '892970', '--doorstop-enabled', 'true', '--doorstop-target-assembly', 'C:\\Users\\bob\\AppData\\Roaming\\kestrels-nest\\profiles\\valheim\\Friends\\BepInEx\\core\\BepInEx.Preloader.dll'],
      launchOptions: undefined,
      warnings: [],
    });
    expect(clientLaunch(win, { modded: false }).args).toEqual(['-applaunch', '892970', '--doorstop-enabled', 'false']);
  });

  it('Linux native needs the start_game_bepinex.sh launch option', () => {
    const s = clientLaunch(native, { modded: true, profileDir: '/home/bob/.local/share/kestrels-nest/profiles/valheim/Friends' });
    expect(s.exe).toBe('steam');
    expect(s.args).toContain('/home/bob/.local/share/kestrels-nest/profiles/valheim/Friends/BepInEx/core/BepInEx.Preloader.dll');
    expect(s.launchOptions).toBe('./start_game_bepinex.sh %command%');
    expect(clientLaunch(native, { modded: false }).launchOptions).toBeUndefined();
  });

  it('Flatpak: runs through flatpak and warns about sandboxed profile paths', () => {
    const s = clientLaunch(flatpak, { modded: true, profileDir: '/home/bob/.local/share/kestrels-nest/profiles/valheim/Friends' });
    expect(s.exe).toBe('flatpak');
    expect(s.args.slice(0, 4)).toEqual(['run', 'com.valvesoftware.Steam', '-applaunch', '892970']);
    expect(s.warnings.join(' ')).toMatch(/flatpak override --user --filesystem=/);
    const inside = suggestedProfilesRoot('linux', { HOME: '/home/bob' }, flatpak);
    expect(inside).toBe('/home/bob/.var/app/com.valvesoftware.Steam/kestrels-nest-profiles/valheim');
    expect(clientLaunch(flatpak, { modded: true, profileDir: `${inside}/Friends` }).warnings.join(' ')).not.toMatch(/cannot see/);
  });

  it('Proton: Z:\\ target path and the winhttp DLL override', () => {
    const s = clientLaunch(proton, { modded: true, profileDir: '/home/bob/p' });
    expect(s.args).toContain('Z:\\home\\bob\\p\\BepInEx\\core\\BepInEx.Preloader.dll');
    expect(s.launchOptions).toBe('WINEDLLOVERRIDES="winhttp=n,b" %command%');
    expect(toWinePath('/a/b')).toBe('Z:\\a\\b');
  });

  it('suggested profile roots per OS', () => {
    expect(suggestedProfilesRoot('win32', { USERPROFILE: 'C:\\Users\\bob' })).toBe('C:\\Users\\bob\\AppData\\Roaming\\kestrels-nest\\profiles\\valheim');
    expect(suggestedProfilesRoot('linux', { HOME: '/home/bob' })).toBe('/home/bob/.local/share/kestrels-nest/profiles/valheim');
    expect(suggestedProfilesRoot('linux', { HOME: '/home/bob' }, undefined, '/opt/gh')).toBe('/opt/gh/profiles/valheim');
  });
});

describe('dedicated server install', () => {
  it('required files per OS (lists match the real depots in C:\\GHTest\\valheim)', () => {
    const linux = new Set(['valheim_server.x86_64', 'UnityPlayer.so', 'linux64/steamclient.so', 'valheim_server_Data']);
    expect(checkServerInstall('linux', (f) => linux.has(f))).toEqual({ ok: true, missing: [] });
    expect(checkServerInstall('win32', (f) => f === 'valheim_server.exe')).toEqual({ ok: false, missing: ['UnityPlayer.dll', 'steamclient64.dll', 'valheim_server_Data'] });
  });

  it('steamcmd args (same for steamcmd.exe and steamcmd.sh)', () => {
    expect(steamCmdServerArgs('/srv/valheim', { validate: true })).toEqual(['+force_install_dir', '/srv/valheim', '+login', 'anonymous', '+app_update', '896660', 'validate', '+quit']);
    expect(steamCmdServerArgs('C:\\x', { platformOverride: 'linux' }).slice(0, 2)).toEqual(['+@sSteamCmdForcePlatformType', 'linux']);
  });
});
