import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs'
import { join } from 'path'
import { tempCtx } from './fixtures'
import { createServer, getServer, updateServer, listServers } from '../store'
import { eventsOf, launchFor, startProblem, liveInfo, valheimServer, maybeSnapshot, _internals } from '../server'
import { logFileOf, saveDirOf, serverModsDir, snapshotsRoot } from '../paths'
import { listSnapshots } from '../../../../core/main/backups/snapshots'

function fakeInstall(dir: string, os: 'win32' | 'linux') {
  const files = os === 'win32' ? ['valheim_server.exe', 'UnityPlayer.dll', 'steamclient64.dll'] : ['valheim_server.x86_64', 'UnityPlayer.so', 'linux64/steamclient.so']
  for (const f of files) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), 'x') }
  mkdirSync(join(dir, 'valheim_server_Data'), { recursive: true })
}

describe('Valheim servers', () => {
  it('lists servers in the order they were made, even when made in the same millisecond', () => {
    const ctx = tempCtx('linux')
    const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six']
    for (const name of names) createServer(ctx, { name, installDir: '/srv/valheim' })
    expect(listServers(ctx).map(s => s.name)).toEqual(names)
  })

  it('a new server has crossplay on, its own port, and a full command line with its own save folder and log', () => {
    const ctx = tempCtx('win32')
    const a = createServer(ctx, { name: 'Vikings', world: 'Midgard', password: 'skal-123', installDir: 'C:\\GH\\srv' })
    const b = createServer(ctx, { name: 'Second', password: 'other-pw', installDir: 'C:\\GH\\srv' })
    expect(a.crossplay).toBe(true)
    expect(b.port).toBe(2466)
    const l = launchFor(ctx, a, {})
    expect(l.exe).toBe('C:\\GH\\srv\\valheim_server.exe')
    expect(l.args).toEqual(expect.arrayContaining(['-name', 'Vikings', '-world', 'Midgard', '-public', '0', '-crossplay', '-savedir', saveDirOf(ctx, a), '-logFile', logFileOf(ctx, a.id), '--doorstop-enabled', 'false']))
    expect(l).toMatchObject({ stop: { method: 'ctrl-c' }, needsOwnConsole: true, detachable: true, env: { SteamAppId: '892970' } })
    // a modded server loads BepInEx from its own mod set
    updateServer(ctx, a.id, { modded: true })
    expect(launchFor(ctx, getServer(ctx, a.id), {}).args.slice(-3)).toEqual(['true', '--doorstop-target-assembly', [serverModsDir(ctx, a.id), 'BepInEx', 'core', 'BepInEx.Preloader.dll'].join('\\')])
  })

  it('Linux: SIGINT to stop, the libraries path, and the loader through LD_PRELOAD when modded', () => {
    const ctx = tempCtx('linux')
    const s = createServer(ctx, { name: 'Vikings', password: 'skal-123', installDir: '/srv/vh', modded: true })
    const l = launchFor(ctx, s, { LD_LIBRARY_PATH: '/usr/lib' })
    expect(l.stop).toEqual({ method: 'sigint' })
    expect(l.needsOwnConsole).toBe(false)
    expect(l.env).toMatchObject({ DOORSTOP_ENABLED: '1', LD_PRELOAD: 'libdoorstop_x64.so', LD_LIBRARY_PATH: './doorstop_libs:./linux64:/usr/lib' })
    expect(l.env!.DOORSTOP_TARGET_ASSEMBLY).toMatch(/servers[\\/]s-[a-z0-9]+[\\/]mods\/BepInEx\/core\/BepInEx.Preloader.dll$/)
  })

  it('says why it can\'t start: not installed, a bad password, a missing mod loader, a port in use', () => {
    const ctx = tempCtx()
    const os = ctx.os as 'win32' | 'linux'
    const dir = join(ctx.dataDir, '..', 'srv')
    const s = createServer(ctx, { name: 'Vikings', password: 'skal-123', installDir: dir })
    expect(startProblem(ctx, s, [])).toMatch(/isn't installed/)
    fakeInstall(dir, os)
    expect(startProblem(ctx, s, [])).toBeNull()
    expect(startProblem(ctx, updateServer(ctx, s.id, { password: 'king' }), [])).toMatch(/password/i)
    updateServer(ctx, s.id, { password: 'skal-123' })
    expect(startProblem(ctx, updateServer(ctx, s.id, { modded: true }), [])).toMatch(/mod loader isn't installed/)
    updateServer(ctx, s.id, { modded: false })
    const other = createServer(ctx, { name: 'Other', password: 'other-pw', installDir: dir, port: 2457 })
    expect(startProblem(ctx, getServer(ctx, s.id), [other.id])).toMatch(/port 2457/)
  })

  it('turns log lines into events: ready, then joinable with the join code, players by name, saves', () => {
    const id = 's-events1'
    const lines = [
      '12/03/2026 12:00:01: Game server connected',
      '12/03/2026 12:00:09: Session "Vikings" with join code 123456 and IP 1.2.3.4:2456 is active with 0 player(s)',
      '12/03/2026 12:01:00: Got connection SteamID 76561198000000001',
      '12/03/2026 12:01:05: Got character ZDOID from Ragnar : 123:1',
      '12/03/2026 12:05:00: World saved ( 120.5ms )',
      '12/03/2026 12:09:00: Closing socket 76561198000000001',
    ]
    const events = lines.flatMap(l => eventsOf(id, l))
    expect(events.map(e => e.kind)).toContain('ready')
    expect(events).toContainEqual({ kind: 'joinable', joinCode: '123456' })
    expect(events).toContainEqual(expect.objectContaining({ kind: 'player-joined', name: 'Ragnar' }))
    expect(events).toContainEqual({ kind: 'saved' })
    expect(liveInfo(id)).toMatchObject({ ready: true, joinable: true, joinCode: '123456' })
  })

  it('says why a Linux crossplay server gets no join code (libparty.so without libpulse)', () => {
    const events = eventsOf('s-events2', 'DllNotFoundException: libParty.so assembly:<unknown assembly> type:<unknown type> member:(null)')
    expect(events).toEqual([{ kind: 'problem', message: expect.stringMatching(/libpulse0 libpulse-mainloop-glib0/) }])
  })

  it('snapshots while people play (not when nobody is on) and when the server stops', async () => {
    const ctx = tempCtx()
    const s = createServer(ctx, { name: 'Vikings', password: 'skal-123', installDir: join(ctx.dataDir, 'srv') })
    const wl = join(saveDirOf(ctx, s), 'worlds_local', s.world)
    mkdirSync(wl, { recursive: true })
    writeFileSync(join(wl, '_main.1.db2'), 'world')
    const p = valheimServer(() => true)
    await p.beforeStart!({ id: s.id } as never, ctx).catch(() => undefined)
    _internals.lastSnap.set(s.id, Date.now() - 31 * 60_000)
    _internals.playedSince.set(s.id, false)
    await maybeSnapshot(ctx, s.id)
    expect(listSnapshots(snapshotsRoot(ctx, s.id))).toHaveLength(0)
    _internals.playedSince.set(s.id, true)
    await maybeSnapshot(ctx, s.id)
    expect(listSnapshots(snapshotsRoot(ctx, s.id)).map(m => m.reason)).toEqual(['auto'])
    // too soon for another
    _internals.playedSince.set(s.id, true)
    await maybeSnapshot(ctx, s.id)
    expect(listSnapshots(snapshotsRoot(ctx, s.id))).toHaveLength(1)
    writeFileSync(join(wl, '_main.1.db2'), 'world after stop')
    p.onState!({ id: s.id } as never, 'stopped', ctx)
    await vi.waitFor(() => expect(listSnapshots(snapshotsRoot(ctx, s.id)).map(m => m.reason)).toEqual(['stop', 'auto']))
  })

  it('keeps the last run\'s log and starts the next on an empty file', async () => {
    const ctx = tempCtx()
    const dir = join(ctx.dataDir, '..', 'srv2')
    fakeInstall(dir, ctx.os as 'win32' | 'linux')
    const s = createServer(ctx, { name: 'Vikings', password: 'skal-123', installDir: dir })
    mkdirSync(join(logFileOf(ctx, s.id), '..'), { recursive: true })
    writeFileSync(logFileOf(ctx, s.id), 'Game server connected\n')
    expect(await valheimServer(() => false).beforeStart!({ id: s.id } as never, ctx)).toBeUndefined()
    expect(existsSync(logFileOf(ctx, s.id))).toBe(false)
    expect(readFileSync(logFileOf(ctx, s.id).replace(/\.log$/, '.prev.log'), 'utf-8')).toContain('connected')
    expect(listServers(ctx)).toHaveLength(1)
  })
})
