import { describe, expect, it } from 'vitest';
import {
  buildLaunch,
  buildServerArgs,
  defaultServerProfile,
  hasErrors,
  redactArgs,
  serverPorts,
  validatePassword,
  validateServerProfile,
  validateWorldName,
} from './serverArgs';

const good = defaultServerProfile({ name: 'Vikings of Midgard', world: 'Midgard', password: 'skal-123' });

describe('validatePassword', () => {
  it('accepts a 5+ char password that is not in the name', () => {
    expect(validatePassword('hunter2', 'Viking Hall', true)).toEqual([]);
  });
  it('rejects passwords shorter than 5', () => {
    expect(hasErrors(validatePassword('abcd', 'Viking Hall', true))).toBe(true);
  });
  it('rejects a password contained in the server name, case-insensitively', () => {
    expect(hasErrors(validatePassword('viking', 'Viking Hall', true))).toBe(true);
    expect(hasErrors(validatePassword('HALL1', 'Viking Hall1', false))).toBe(true);
  });
  it('requires a password for public servers but only warns for private ones', () => {
    expect(hasErrors(validatePassword('', 'x', true))).toBe(true);
    const priv = validatePassword('', 'x', false);
    expect(hasErrors(priv)).toBe(false);
    expect(priv[0].level).toBe('warning');
  });
  it('rejects quotes and newlines', () => {
    expect(hasErrors(validatePassword('ab"cdef', 'x', true))).toBe(true);
    expect(hasErrors(validatePassword('abc\ndef', 'x', true))).toBe(true);
  });
});

describe('validateWorldName', () => {
  it('accepts normal names', () => {
    expect(validateWorldName('Midgard 2')).toEqual([]);
  });
  it('rejects empty, path chars, reserved names and _backup_', () => {
    for (const w of ['', '  ', 'a/b', 'a\\b', 'w:1', 'CON', 'x.', 'World_backup_auto-1']) {
      expect(hasErrors(validateWorldName(w)), w).toBe(true);
    }
  });
});

describe('validateServerProfile', () => {
  it('passes a sane profile', () => {
    expect(hasErrors(validateServerProfile(good))).toBe(false);
  });
  it('checks port range (port+1 must fit)', () => {
    expect(hasErrors(validateServerProfile({ ...good, port: 65535 }))).toBe(true);
    expect(hasErrors(validateServerProfile({ ...good, port: 80 }))).toBe(true);
    expect(hasErrors(validateServerProfile({ ...good, port: 2456.5 }))).toBe(true);
    expect(hasErrors(validateServerProfile({ ...good, port: 2466 }))).toBe(false);
  });
  it('requires absolute savedir/logfile', () => {
    expect(hasErrors(validateServerProfile({ ...good, saveDir: 'relative/dir' }))).toBe(true);
    expect(hasErrors(validateServerProfile({ ...good, saveDir: 'C:\\GHTest\\valheim\\save' }))).toBe(false);
    expect(hasErrors(validateServerProfile({ ...good, logFile: '/srv/valheim/log.txt' }))).toBe(false);
  });
  it('validates numeric backup settings', () => {
    expect(hasErrors(validateServerProfile({ ...good, backups: -1 }))).toBe(true);
    expect(hasErrors(validateServerProfile({ ...good, saveIntervalSec: 10 }))).toBe(true);
    const w = validateServerProfile({ ...good, saveIntervalSec: 120 });
    expect(hasErrors(w)).toBe(false);
    expect(w.some((i) => i.field === 'saveIntervalSec' && i.level === 'warning')).toBe(true);
  });
  it('validates modifiers and keys', () => {
    expect(hasErrors(validateServerProfile({ ...good, modifierMode: 'apply', modifiers: { combat: 'hard' } }))).toBe(false);
    expect(hasErrors(validateServerProfile({ ...good, modifierMode: 'apply', modifiers: { combat: 'most' as never } }))).toBe(true);
    expect(hasErrors(validateServerProfile({ ...good, modifierMode: 'apply', setKeys: ['godmode' as never] }))).toBe(true);
    expect(hasErrors(validateServerProfile({ ...good, modifierMode: 'apply', preset: 'brutal' as never }))).toBe(true);
  });
  it('warns when modifiers are set but mode is keep', () => {
    const i = validateServerProfile({ ...good, modifiers: { raids: 'none' } });
    expect(i.some((x) => x.field === 'modifierMode')).toBe(true);
  });
  it('rejects managed args in extraArgs', () => {
    expect(hasErrors(validateServerProfile({ ...good, extraArgs: ['-port', '9999'] }))).toBe(true);
  });
});

describe('buildServerArgs', () => {
  it('builds the shipped-script equivalent', () => {
    expect(buildServerArgs({ ...good, crossplay: true })).toEqual([
      '-nographics', '-batchmode', '-name', 'Vikings of Midgard', '-port', '2456', '-world', 'Midgard',
      '-password', 'skal-123', '-public', '0', '-crossplay',
    ]);
  });
  it('adds savedir, logfile, backups and instance id', () => {
    const a = buildServerArgs({
      ...good, saveDir: 'C:\\s', logFile: 'C:\\l.txt', backups: 2, backupShortSec: 600, backupLongSec: 3600,
      saveIntervalSec: 900, instanceId: 'two', crossplay: true, public: true,
    });
    expect(a.join(' ')).toContain('-public 1 -savedir C:\\s -logFile C:\\l.txt -crossplay -instanceid two -saveinterval 900 -backups 2 -backupshort 600 -backuplong 3600');
  });
  it('emits modifiers only in apply mode, reset first, preset before modifiers', () => {
    const keep = buildServerArgs({ ...good, preset: 'hard', modifiers: { raids: 'none' } });
    expect(keep).not.toContain('-preset');
    const a = buildServerArgs({
      ...good, modifierMode: 'apply', preset: 'casual', modifiers: { raids: 'none', combat: 'normal', portals: 'casual' }, setKeys: ['nomap', 'passivemobs'],
    });
    const s = a.join(' ');
    expect(s).toContain('-resetmodifiers -preset casual -modifier raids none -modifier portals casual -setkey nomap -setkey passivemobs');
    expect(s).not.toContain('combat');
  });
  it('omits -password when empty (private server)', () => {
    expect(buildServerArgs({ ...good, password: '' })).not.toContain('-password');
  });
});

describe('buildLaunch', () => {
  it('windows: exe path, SteamAppId, own console, ctrl-c stop', () => {
    const l = buildLaunch(good, { platform: 'win32', serverDir: 'C:\\GHTest\\valheim\\server\\' });
    expect(l.exe).toBe('C:\\GHTest\\valheim\\server\\valheim_server.exe');
    expect(l.cwd).toBe('C:\\GHTest\\valheim\\server');
    expect(l.env).toEqual({ SteamAppId: '892970' });
    expect(l.needsOwnConsole).toBe(true);
    expect(l.stop.method).toBe('ctrl-c');
  });
  it('windows vanilla run passes the doorstop disable switch', () => {
    const l = buildLaunch(good, { platform: 'win32', serverDir: 'C:\\s', modded: false });
    expect(l.args.slice(-2)).toEqual(['--doorstop-enabled', 'false']);
  });
  it('linux: LD_LIBRARY_PATH and doorstop env when modded', () => {
    const plain = buildLaunch(good, { platform: 'linux', serverDir: '/srv/vh', baseEnv: { LD_LIBRARY_PATH: '/usr/lib' } });
    expect(plain.exe).toBe('/srv/vh/valheim_server.x86_64');
    expect(plain.env.LD_LIBRARY_PATH).toBe('./linux64:/usr/lib');
    expect(plain.env.LD_PRELOAD).toBeUndefined();
    expect(plain.stop.method).toBe('sigint');
    const modded = buildLaunch(good, { platform: 'linux', serverDir: '/srv/vh', modded: true });
    expect(modded.env).toMatchObject({
      DOORSTOP_ENABLED: '1',
      DOORSTOP_TARGET_ASSEMBLY: './BepInEx/core/BepInEx.Preloader.dll',
      LD_LIBRARY_PATH: './doorstop_libs:./linux64',
      LD_PRELOAD: 'libdoorstop_x64.so',
    });
  });
  it('loads BepInEx from a mod profile folder, so the server install stays vanilla', () => {
    const win = buildLaunch(good, { platform: 'win32', serverDir: 'C:\\srv', modded: true, profileDir: 'C:\\data\\servers\\s1\\mods\\' });
    expect(win.args.slice(-4)).toEqual(['--doorstop-enabled', 'true', '--doorstop-target-assembly', 'C:\\data\\servers\\s1\\mods\\BepInEx\\core\\BepInEx.Preloader.dll']);
    const off = buildLaunch(good, { platform: 'win32', serverDir: 'C:\\srv', modded: false, profileDir: 'C:\\data\\p' });
    expect(off.args.slice(-2)).toEqual(['--doorstop-enabled', 'false']);
    const lin = buildLaunch(good, { platform: 'linux', serverDir: '/srv/vh', modded: true, profileDir: '/home/me/.local/share/gamehub/s1/mods/' });
    expect(lin.env.DOORSTOP_TARGET_ASSEMBLY).toBe('/home/me/.local/share/gamehub/s1/mods/BepInEx/core/BepInEx.Preloader.dll');
    expect(lin.env.LD_PRELOAD).toBe('libdoorstop_x64.so');
    expect(lin.args).not.toContain('--doorstop-enabled');
  });
  it('throws on invalid profile', () => {
    expect(() => buildLaunch({ ...good, password: 'Midgard' }, { platform: 'win32', serverDir: 'C:\\s' })).toThrow(/password/);
  });
});

describe('helpers', () => {
  it('redacts the password', () => {
    expect(redactArgs(['-name', 'x', '-password', 'secret1'])).toEqual(['-name', 'x', '-password', '********']);
  });
  it('lists ports; crossplay needs no forwarding', () => {
    expect(serverPorts({ port: 2456, crossplay: false }).map((p) => [p.port, p.forwardNeeded])).toEqual([[2456, true], [2457, true]]);
    expect(serverPorts({ port: 2466, crossplay: true }).every((p) => !p.forwardNeeded)).toBe(true);
  });
});
