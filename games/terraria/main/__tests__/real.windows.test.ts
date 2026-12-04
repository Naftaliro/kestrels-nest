// The real thing on Windows, run by hand (downloads both servers from their official sources
// and runs each for a minute or two):
//
//   set GH_REAL_TERRARIA=C:\GHTest\terraria && npx vitest run games/terraria/main/__tests__/real.windows.test.ts
//
// Expects steamcmd\ under that folder (for the Workshop download). Everything it writes goes
// under <folder>\app. The servers listen on 127.0.0.1 only (-ip), on ports 17777 and 17778.
// Only the processes this test started are stopped. Skipped unless GH_REAL_TERRARIA is set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, appendFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.GH_REAL_TERRARIA, getVersion: () => '0.1.0' }, shell: { openPath: async () => '' } }))

const ROOT = process.env.GH_REAL_TERRARIA || ''
const run = !!ROOT && process.platform === 'win32'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`

describe.skipIf(!run)('Terraria on a real Windows machine', () => {
  it('vanilla and tModLoader: install from the official sources, new world, ready, console, save, stop with exit, snapshot and restore, a Workshop mod', async () => {
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createServer, getServer } = await import('../store')
    const { terrariaServer, liveInfo, trackerOf, waitForSave, hasXna } = await import('../server')
    const { setServerHooks, snapshotList, takeSnapshot, restore, planNewWorld, serverWorlds } = await import('../saves')
    const { installTml, installVanilla, installState, realInstallDeps } = await import('../install')
    const { addWorkshopMods, serverModState } = await import('../mods')
    const { layoutOf } = await import('../../shared/storedServer')
    const { initialServerConfig } = await import('../../shared/configSchema')
    const { readWorldHeader } = await import('../../shared/worldFile')
    const { PROBLEM } = await import('../../shared/preStart')

    const base = join(ROOT, 'app')
    rmSync(base, { recursive: true, force: true })
    const dataDir = join(base, 'data')
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = { os: 'win32', dataDir, steamcmdDir: join(ROOT, 'steamcmd'), log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) } }
    const deps = realInstallDeps('gamehub-test/0.1')

    const running = new Set<string>()
    const provider = terrariaServer(id => running.has(id), () => ctx)
    const inner = provider.onState!
    provider.onState = (p, s, c, d) => { if (s === 'stopped' || s === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, s, c, d) }
    const events: Array<{ id: string; e: ServerEvent }> = []
    const states: Array<{ id: string; s: ServerState }> = []
    const controller = supervisedController(provider, () => ctx, {
      killTree: pid => platform.killTree(pid),
      onEvent: (id, e) => { events.push({ id, e }); log(`event ${id} ${JSON.stringify(e)}`) },
      onState: (id, s, d) => { states.push({ id, s }); log(`state ${id} ${s}${d ? ` (${d})` : ''}`) },
      runDir: join(dataDir, 'run'),
      preStartDir: join(dataDir, 'prestart'),
      processPath: pid => processPath(pid),
    })
    const command = async (id: string, line: string) => (await controller.command?.(id, line)) ?? false
    setServerHooks(id => running.has(id), async (id) => { const before = trackerOf(id)?.saves ?? 0; return (await command(id, 'save')) && waitForSave(id, before, 60_000) })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (Date.now() < end) { if (ok()) return; await new Promise(r => setTimeout(r, 250)) }
      throw new Error(`timed out waiting for ${what}`)
    }

    // the window's "Create server": the server, its serverconfig.txt, a new world for the first start
    const make = (variant: 'vanilla' | 'tmodloader', port: number, world: Parameters<typeof planNewWorld>[2]) => {
      let s = createServer(ctx, { name: `GH ${variant}`, variant, installDir: join(base, 'servers', variant), port, players: 4, extraArgs: ['-ip', '127.0.0.1'] })
      const l = layoutOf('win32', s)
      mkdirSync(l.worldsDir, { recursive: true })
      writeFileSync(l.configFile, initialServerConfig({ variant, motd: 'gamehub test', password: '' }))
      s = planNewWorld(ctx, s, world)
      return s
    }

    async function runOnce(id: string, label: string, during?: () => Promise<void>) {
      states.length = 0
      let t = Date.now()
      const r = await controller.start(id)
      log(`${label}: start ${JSON.stringify(r)}`)
      expect(r.success).toBe(true)
      await waitFor(`${label} ready`, () => !!liveInfo(id)?.ready, 5 * 60_000)
      log(`${label}: ready after ${secs(t)}, version ${liveInfo(id)?.version}`)
      if (during) await during()
      t = Date.now()
      const st = await controller.stop(id)
      log(`${label}: stop ${JSON.stringify(st)} after ${secs(t)}`)
      expect(st.success).toBe(true)
      expect(st.killed).toBeFalsy()
      await waitFor(`${label} stopped`, () => states.some(x => x.id === id && x.s === 'stopped'), 60_000)
    }

    // ── vanilla ──
    let t = Date.now()
    const v = make('vanilla', 17777, { name: 'GH Vanilla', size: 'small', difficulty: 'expert', evil: 'crimson', seed: '555' })
    const iv = await installVanilla('win32', v, deps, l => { if (!/Downloading/.test(l) || /100%/.test(l)) log(`vanilla install: ${l}`) })
    log(`1. vanilla install ${JSON.stringify(iv)} after ${secs(t)}`)
    expect(iv.success).toBe(true)
    expect(installState('win32', getServer(ctx, v.id)).installed).toBe(true)
    expect(installState('win32', getServer(ctx, v.id)).record).toMatchObject({ source: 'terraria.org', portable: true })

    // this PC has no XNA: the check says so and the fix switches to the portable build
    const checks = await controller.preStartChecks!(v.id)
    log(`2. vanilla checks (XNA here: ${hasXna()}): ${JSON.stringify(checks.map(c => c.id))}`)
    if (!hasXna()) {
      expect(checks.map(c => c.id)).toContain(PROBLEM.needsXna)
      expect((await controller.start(v.id)).success).toBe(false)
      const fx = await controller.fixPreStart!(v.id, PROBLEM.needsXna)
      log(`   fix: ${JSON.stringify(fx)}`)
      expect(fx.success).toBe(true)
      expect(getServer(ctx, v.id).portable).toBe(true)
    }
    expect(await controller.preStartChecks!(v.id)).toEqual([])

    const vl = layoutOf('win32', getServer(ctx, v.id))
    await runOnce(v.id, '3. vanilla first start (makes the world)', async () => {
      expect(await command(v.id, 'say hello from the app')).toBe(true)
      expect(await command(v.id, 'playing')).toBe(true)
      const snap = await takeSnapshot(ctx, v.id, 'manual', { manual: true })
      log(`   snapshot while running: ${snap?.id} (${snap?.files} files)`)
      expect(snap).toBeTruthy()
    })
    const vh = readWorldHeader(new Uint8Array(readFileSync(vl.worldPath)))
    log(`   world: ${JSON.stringify(vh)}`)
    // the game keeps the number part of a seed code; size, difficulty and evil came from the code
    expect(vh).toMatchObject({ name: 'GH Vanilla', size: 'small', difficulty: 'expert', seed: '555' })
    expect(getServer(ctx, v.id).newWorld).toBeUndefined()
    expect(events.some(x => x.id === v.id && x.e.kind === 'saved')).toBe(true)
    await waitFor('vanilla stop snapshot', () => snapshotList(ctx, v.id).some(m => m.reason === 'stop'), 60_000)
    const logText = readFileSync(join(dataDir, 'servers', v.id, 'logs', 'server.log'), 'utf-8')
    expect(logText).toMatch(/<Server> hello from the app/)
    expect(logText).toMatch(/No players connected\./)

    // restore: the world goes back, the one before is kept as an undo point
    const stopSnap = snapshotList(ctx, v.id).find(m => m.reason === 'stop')!
    const before = sha(vl.worldPath)
    await runOnce(v.id, '4. vanilla second start (loads it)')
    const rr = await restore(ctx, v.id, stopSnap.id)
    log(`5. vanilla restore ${JSON.stringify(rr)}`)
    expect(rr.success).toBe(true)
    expect(sha(vl.worldPath)).toBe(before)
    expect(snapshotList(ctx, v.id).some(m => m.undo)).toBe(true)

    // ── tModLoader ──
    t = Date.now()
    const m = make('tmodloader', 17778, { name: 'GH Modded', size: 'small', difficulty: 'classic', evil: 'corruption' })
    const it2 = await installTml('win32', m, deps, l => { if (!/Downloading/.test(l) || /100%/.test(l)) log(`tml install: ${l}`) }, join(dataDir, 'downloads'))
    log(`6. tModLoader install ${JSON.stringify(it2)} after ${secs(t)}`)
    expect(it2.success).toBe(true)
    expect(installState('win32', getServer(ctx, m.id)).record).toMatchObject({ source: 'github', dotnet: '8.0.0' })

    t = Date.now()
    const add = await addWorkshopMods(ctx, getServer(ctx, m.id), ['2565540604'], l => log(`workshop: ${l}`))
    log(`7. Workshop add ${JSON.stringify(add)} after ${secs(t)}`)
    expect(add.success).toBe(true)
    const mods = serverModState(ctx, getServer(ctx, m.id))
    log(`   mods: ${JSON.stringify(mods.mods)}`)
    expect(mods.mods).toEqual([expect.objectContaining({ name: 'AutoTrash', enabled: true, workshopId: '2565540604' })])

    const ml = layoutOf('win32', getServer(ctx, m.id))
    await runOnce(m.id, '8. tModLoader first start', async () => {
      const save = await takeSnapshot(ctx, m.id, 'manual', { manual: true })
      expect(save).toBeTruthy()
    })
    const mh = readWorldHeader(new Uint8Array(readFileSync(ml.worldPath)))
    log(`   world: ${JSON.stringify(mh)}, twld ${existsSync(ml.worldPath.replace(/\.wld$/, '.twld'))}`)
    expect(mh).toMatchObject({ name: 'GH Modded', version: 279, size: 'small' })
    expect(existsSync(ml.worldPath.replace(/\.wld$/, '.twld'))).toBe(true)
    const tlog = readFileSync(join(dataDir, 'servers', m.id, 'logs', 'server.log'), 'utf-8')
    // stdout shows the display name, tModLoader's own log the internal one
    expect(tlog).toMatch(/Adding Content: Auto Trash v0\.8\.1\.1/)
    expect(tlog.split(/\r?\n/).filter(l => /Generating world terrain/.test(l)).length).toBeLessThan(20)
    await waitFor('tml stop snapshot', () => snapshotList(ctx, m.id).some(x => x.reason === 'stop'), 60_000)
    const ms = snapshotList(ctx, m.id).find(x => x.reason === 'stop')!
    expect(ms.files).toBeGreaterThanOrEqual(3)
    const wb = sha(ml.worldPath)
    await runOnce(m.id, '9. tModLoader second start')
    const rm = await restore(ctx, m.id, ms.id)
    expect(rm.success).toBe(true)
    expect(sha(ml.worldPath)).toBe(wb)
    log(`10. worlds now: ${JSON.stringify(serverWorlds(ctx, getServer(ctx, m.id)).map(w => w.file))}`)
  }, 30 * 60_000)
})
