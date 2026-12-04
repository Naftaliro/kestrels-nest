import { describe, expect, it } from 'vitest';
import { JOINABLE_PATTERN, READY_PATTERN, ServerStateTracker, parseLogLine, splitLines } from './logParser';

// Lines copied verbatim from a real run (C:\GHTest\valheim, build 27032955, 2026-12-03).
const REAL_STARTUP = [
  '12/03/2026 12:02:42: Setting -savedir to: C:\\GHTest\\valheim\\save',
  '12/03/2026 12:02:42: Setting -logfile to: C:\\GHTest\\valheim\\logs\\explore.log',
  '12/03/2026 12:02:42: Valheim version: 1.0.32 (network version 42)',
  '12/03/2026 12:02:43: isModded: False',
  '12/03/2026 12:02:45: Load world: ExploreWorld (ExploreWorld)',
  '12/03/2026 12:02:49: Game server connected',
  '12/03/2026 12:02:49: Loading: Generating locations',
  '12/03/2026 12:03:05: Opened Steam server',
  '12/03/2026 12:03:05: Loading: Done. Total seconds sinze ZNet start: 20.2539029, Genloc duration: 16157.2187 ms, (Total genloc time: 00:00:16.2787570, locations: 183, iterations: 0)',
];
const REAL_SHUTDOWN = [
  '12/03/2026 12:03:24: Game - OnApplicationQuit',
  '12/03/2026 12:03:24: Shutting down',
  '12/03/2026 12:03:24: World save (1/5) Cloud & Backup checks done [0ms] => Save number 1',
  '12/03/2026 12:03:24: World save (5/5) done. Total time [52ms]',
  '12/03/2026 12:03:24: Skipping backup. World session not long enough.',
  '12/03/2026 12:03:26: Net scene destroyed',
];

describe('parseLogLine', () => {
  it('strips timestamp and recognises startup lines', () => {
    const evs = REAL_STARTUP.map((l) => parseLogLine(l));
    expect(evs[0]).toMatchObject({ timestamp: '12/03/2026 12:02:42', event: { type: 'savedir', path: 'C:\\GHTest\\valheim\\save' } });
    expect(evs[2].event).toEqual({ type: 'version', version: '1.0.32', network: 42 });
    expect(evs[3].event).toEqual({ type: 'modded', value: false });
    expect(evs[4].event).toEqual({ type: 'worldLoading', world: 'ExploreWorld', requested: 'ExploreWorld' });
    expect(evs[5].event).toEqual({ type: 'ready' });
    expect(evs[6].event).toEqual({ type: 'worldGenerating' });
    expect(evs[7].event).toEqual({ type: 'listening', backend: 'steam' });
    expect(evs[8].event).toEqual({ type: 'worldLoaded', seconds: 20.2539029 });
  });

  it('does not treat the early scene "Loading: Done, Total time" as world loaded', () => {
    expect(parseLogLine('12/03/2026 12:02:41: Loading: Done, Total time: -4.5896195').event).toBeUndefined();
  });

  it('recognises shutdown and save lines', () => {
    const evs = REAL_SHUTDOWN.map((l) => parseLogLine(l).event);
    expect(evs[1]).toEqual({ type: 'shutdown' });
    expect(evs[3]).toEqual({ type: 'worldSaved', ms: 52 });
    expect(evs[4]).toEqual({ type: 'backupSkipped', reason: 'World session not long enough.' });
    expect(evs[5]).toEqual({ type: 'stopped' });
  });

  it('parses legacy (pre-1.0) save line', () => {
    expect(parseLogLine('02/14/2025 20:00:00: World saved ( 312.345ms )').event).toEqual({ type: 'worldSaved', ms: 312.345 });
  });

  it('parses player lines (Steam backend)', () => {
    expect(parseLogLine('02/14/2025 20:00:01: Got connection SteamID 76561198000000001').event).toEqual({ type: 'playerConnecting', id: '76561198000000001' });
    expect(parseLogLine('02/14/2025 20:00:02: Got handshake from client 76561198000000001').event).toEqual({ type: 'handshake', id: '76561198000000001' });
    expect(parseLogLine('02/14/2025 20:00:09: Got character ZDOID from Ragnar Lothbrok : -1928374:1').event).toEqual({ type: 'playerSpawned', name: 'Ragnar Lothbrok', zdoid: '-1928374:1' });
    expect(parseLogLine('02/14/2025 20:10:00: Got character ZDOID from Ragnar Lothbrok : 0:0').event).toEqual({ type: 'playerDied', name: 'Ragnar Lothbrok' });
    expect(parseLogLine('02/14/2025 20:30:00: Closing socket 76561198000000001').event).toEqual({ type: 'playerDisconnected', id: '76561198000000001' });
    expect(parseLogLine('02/14/2025 20:00:02: Peer 76561198000000002 has wrong password').event).toEqual({ type: 'wrongPassword', id: '76561198000000002' });
    expect(parseLogLine('02/14/2025 20:00:02: Peer 76561198000000003 has incompatible version, mine:42 remote 41').event)
      .toEqual({ type: 'incompatibleVersion', id: '76561198000000003', detail: 'mine:42 remote 41' });
  });

  it('parses real crossplay lines (IP replaced with a documentation address)', () => {
    expect(parseLogLine('12/03/2026 12:32:16: Opened PlayFab server').event).toEqual({ type: 'listening', backend: 'playfab' });
    expect(parseLogLine('12/03/2026 12:32:16: New session server "GHTest Valheim" that has join code , now 0 player(s)').event)
      .toEqual({ type: 'playerCount', count: 0, source: 'playfab' });
    expect(parseLogLine('12/03/2026 12:32:18: Session "GHTest Valheim" registered with join code 340930').event)
      .toEqual({ type: 'joinCode', code: '340930', players: 0 });
    expect(parseLogLine('12/03/2026 12:32:18: Session "GHTest Valheim" with join code 340930 and IP 203.0.113.7:2456 is active with 0 player(s)').event)
      .toEqual({ type: 'joinCode', code: '340930', address: '203.0.113.7:2456', players: 0 });
    expect(JOINABLE_PATTERN.test('12/03/2026 12:32:16: Opened PlayFab server')).toBe(true);
  });

  it('parses crossplay session and player count lines', () => {
    expect(parseLogLine('12/03/2026 12:00:00: Session "Vikings" with join code 123456 and IP 203.0.113.5:2456 is active with 2 player(s)').event)
      .toEqual({ type: 'joinCode', code: '123456', address: '203.0.113.5:2456', players: 2 });
    expect(parseLogLine('12/03/2026 12:00:00: Player joined server "Vikings" that has join code 123456, now 3 player(s)').event)
      .toEqual({ type: 'playerCount', count: 3, source: 'playfab' });
    expect(parseLogLine('12/03/2026 12:00:00: Player connection lost server "Vikings" that has join code 123456, now 2 player(s)').event)
      .toEqual({ type: 'playerCount', count: 2, source: 'playfab' });
    expect(parseLogLine('12/03/2026 12:00:00:  Connections 1 ZDOS:130588  sent:0 recv:422').event)
      .toEqual({ type: 'playerCount', count: 1, source: 'connections' });
  });

  it('handles BepInEx-prefixed lines', () => {
    const l = parseLogLine('[Info   : Unity Log] 12/03/2026 12:02:49: Game server connected');
    expect(l).toMatchObject({ level: 'Info', source: 'Unity Log', event: { type: 'ready' } });
    expect(parseLogLine('[Message:   BepInEx] BepInEx 5.4.23.6 - valheim_server (12/3/2026 12:30:00 PM)').event)
      .toEqual({ type: 'bepinex', version: '5.4.23.6', process: 'valheim_server' });
    // Real lines from C:\GHTest\valheim\server\BepInEx\LogOutput.log (BepInExPack 5.4.2360 + Cron_Job 1.14.0).
    expect(parseLogLine('[Info   :   BepInEx] Loading [Cron Job 1.14] (cron_job)').event)
      .toEqual({ type: 'pluginLoaded', name: 'Cron Job', version: '1.14', guid: 'cron_job' });
    expect(parseLogLine('[Info   :   BepInEx] Loading [YamlDotNet Detector 1.0.0] (com.ValheimModding.YamlDotNetDetector)').event)
      .toEqual({ type: 'pluginLoaded', name: 'YamlDotNet Detector', version: '1.0.0', guid: 'com.ValheimModding.YamlDotNetDetector' });
    expect(parseLogLine('[Info   :   BepInEx] Loading [Old Style 2.0.0]').event).toEqual({ type: 'pluginLoaded', name: 'Old Style', version: '2.0.0' });
    expect(parseLogLine('[Message:   BepInEx] Chainloader startup complete (2 loaded, 0 skipped, 0 failed)').event)
      .toEqual({ type: 'chainloaderDone', loaded: 2, skipped: 0, failed: 0 });
    expect(parseLogLine('[Message:   BepInEx] Chainloader startup complete').event).toEqual({ type: 'chainloaderDone' });
    expect(parseLogLine('[Message:   BepInEx] User is running BepInExPack Valheim version 5.4.2360').event)
      .toEqual({ type: 'bepinexPackVersion', version: '5.4.2360' });
    expect(parseLogLine('[Info   : Unity Log] 12/03/2026 12:26:46: isModded: True').event).toEqual({ type: 'modded', value: true });
    expect(parseLogLine('[Info   :   BepInEx] 3 plugins to load').event).toEqual({ type: 'pluginsFound', count: 3 });
  });

  it('handles CRLF and unknown lines', () => {
    expect(parseLogLine('12/03/2026 12:02:49: Game server connected\r').event).toEqual({ type: 'ready' });
    expect(parseLogLine('Unloading 4 Unused Serialized files (Serialized files now loaded: 7)').event).toBeUndefined();
  });

  it('flags world load errors and legacy migration', () => {
    expect(parseLogLine('x 1/1/2026 1:00:00: nothing').event).toBeUndefined();
    expect(parseLogLine('12/03/2026 12:00:00: World load error, saving disabled! Recover your .old file or backups!').event?.type).toBe('worldLoadError');
    expect(parseLogLine('09/06/2026 11:59:18: Moved old World save into backup!').event).toEqual({ type: 'legacyWorldMigrated' });
  });

  it('flags crossplay failing to load on Linux (real line, Ubuntu 26.04 without libpulse0)', () => {
    expect(parseLogLine('DllNotFoundException: libParty.so assembly:<unknown assembly> type:<unknown type> member:(null)').event).toEqual({ type: 'crossplayUnavailable', library: 'libParty.so' });
    expect(parseLogLine('12/03/2026 23:36:48: Sending PlayFab login request (attempt 1)').event).toBeUndefined();
  });
});

describe('patterns', () => {
  it('READY_PATTERN and JOINABLE_PATTERN match real lines', () => {
    expect(READY_PATTERN.test(REAL_STARTUP[5])).toBe(true);
    expect(JOINABLE_PATTERN.test(REAL_STARTUP[5])).toBe(false);
    expect(JOINABLE_PATTERN.test(REAL_STARTUP[7])).toBe(true);
    expect(JOINABLE_PATTERN.test('12/03/2026 12:02:41: Loading: Done, Total time: -4.5')).toBe(false);
  });
  it('splitLines keeps the partial tail', () => {
    expect(splitLines('a\r\nb\nc')).toEqual({ lines: ['a', 'b'], rest: 'c' });
  });
});

describe('ServerStateTracker', () => {
  it('tracks readiness, players, names, deaths and shutdown', () => {
    let t = 1000;
    const tr = new ServerStateTracker(() => t);
    for (const l of REAL_STARTUP) tr.feedLine(l);
    expect(tr.state).toMatchObject({ ready: true, joinable: true, version: '1.0.32', network: 42, modded: false });

    tr.feedLine('1/1/2026 1:00:00: Got connection SteamID 111');
    tr.feedLine('1/1/2026 1:00:00: Got handshake from client 111');
    t = 2000;
    tr.feedLine('1/1/2026 1:00:00: Got connection SteamID 222');
    tr.feedLine('1/1/2026 1:00:01: Got character ZDOID from Astrid : 55:1');
    tr.feedLine('1/1/2026 1:00:02: Got character ZDOID from Bjorn : 66:1');
    tr.feedLine('1/1/2026 1:00:03: Got character ZDOID from Astrid : 0:0');
    tr.feedLine('1/1/2026 1:00:04: Got character ZDOID from Astrid : 55:2');
    expect(tr.state.players).toEqual([
      { id: '111', name: 'Astrid', connectedAt: 1000, deaths: 1 },
      { id: '222', name: 'Bjorn', connectedAt: 2000, deaths: 0 },
    ]);
    expect(tr.playerCount).toBe(2);
    tr.feedLine('1/1/2026 1:00:05: Closing socket 111');
    expect(tr.state.players.map((p) => p.name)).toEqual(['Bjorn']);
    tr.feedLine('1/1/2026 1:00:05:  Connections 5 ZDOS:1  sent:0 recv:0');
    expect(tr.playerCount).toBe(5);

    for (const l of REAL_SHUTDOWN) tr.feedLine(l);
    expect(tr.state).toMatchObject({ stopping: true, stopped: true, joinable: false, lastSaveAt: 2000 });
  });

  it('tracks BepInEx load results', () => {
    const tr = new ServerStateTracker();
    tr.feedLine('[Message:   BepInEx] BepInEx 5.4.23.6 - valheim_server (12/3/2026 12:01:07 PM)');
    tr.feedLine('[Message:   BepInEx] User is running BepInExPack Valheim version 5.4.2360');
    tr.feedLine('[Info   :   BepInEx] Loading [Cron Job 1.14] (cron_job)');
    tr.feedLine('[Message:   BepInEx] Chainloader startup complete (1 loaded, 0 skipped, 1 failed)');
    expect(tr.state).toMatchObject({ bepinexVersion: '5.4.23.6', bepinexPackVersion: '5.4.2360', plugins: [{ name: 'Cron Job', version: '1.14' }], pluginLoadResult: { loaded: 1, skipped: 0, failed: 1 } });
    expect(tr.state.errors).toEqual(['1 BepInEx plugin(s) failed to load']);
  });

  it('records join code for crossplay', () => {
    const tr = new ServerStateTracker();
    tr.feedLine('1/1/2026 1:00:00: Session "V" with join code 987654 and IP 198.51.100.1:2456 is active with 0 player(s)');
    expect(tr.state).toMatchObject({ joinable: true, joinCode: '987654', publicAddress: '198.51.100.1:2456', reportedPlayerCount: 0 });
  });
});
