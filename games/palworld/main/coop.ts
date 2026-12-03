// Bringing a co-op world (one you played in the game, hosted from your PC) onto a server:
// the world's files are copied (never moved: the game keeps its copy), its own settings file
// is left behind (it would override the server's), the server is pointed at it, and the host
// learns what happens to their character. Nothing in the save files is edited.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { executePlan } from '../../../core/main/mods/planExecutor'
import { steamLibraries } from '../../../core/main/steam/steamcmd'
import { planCoopMigration, type MigrationPlan } from '../shared/migration'
import { clientSaveRoots, detectClientInstall, joinPath, listClientAccounts, serverPaths, type ClientInstall } from '../shared/paths'
import { setDedicatedServerName, WORLD_ID } from '../shared/saves'
import type { StoredServer } from '../shared/storedServer'
import { realProbe } from './fsProbe'
import { platformOf } from './settingsFile'
import { takeSnapshot } from './saves'
import { undoDir } from './paths'

export interface CoopWorld { dir: string; worldId: string; account: string; modifiedAtMs?: number; sizeBytes: number; players: number; hasWorldOption: boolean; root: string }

// the game's own installs (Linux: Proton), for the save folders
async function clientInstalls(ctx: CoreContext): Promise<ClientInstall[]> {
  const plat = platformOf(ctx)
  const libs = await steamLibraries().catch(() => [] as string[])
  return libs.map(l => detectClientInstall(plat, l, realProbe)).filter((x): x is ClientInstall => !!x)
}

export async function coopRoots(ctx: CoreContext): Promise<string[]> {
  const plat = platformOf(ctx)
  return clientSaveRoots(plat, process.env, await clientInstalls(ctx)).map(r => r.path).filter(p => existsSync(p))
}

export async function listCoopWorlds(ctx: CoreContext): Promise<CoopWorld[]> {
  const plat = platformOf(ctx)
  const out: CoopWorld[] = []
  for (const root of await coopRoots(ctx)) {
    for (const account of listClientAccounts(root, realProbe)) {
      const accDir = joinPath(plat, root, account)
      for (const e of readdirSync(accDir, { withFileTypes: true })) {
        if (!e.isDirectory() || !WORLD_ID.test(e.name)) continue
        const dir = joinPath(plat, accDir, e.name)
        const level = joinPath(plat, dir, 'Level.sav')
        if (!existsSync(level)) continue
        const st = statSync(level)
        const players = existsSync(joinPath(plat, dir, 'Players')) ? readdirSync(joinPath(plat, dir, 'Players')).filter(n => /^[0-9A-F]{32}\.sav$/i.test(n)).length : 0
        out.push({ dir, worldId: e.name.toUpperCase(), account, modifiedAtMs: st.mtimeMs, sizeBytes: st.size, players, hasWorldOption: existsSync(joinPath(plat, dir, 'WorldOption.sav')), root })
      }
    }
  }
  return out.sort((a, b) => (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0))
}

// only worlds from the list (the window names one by its folder)
async function checkedSource(ctx: CoreContext, dir: unknown): Promise<CoopWorld> {
  const w = (await listCoopWorlds(ctx)).find(x => x.dir === dir)
  if (!w) throw new Error('Pick a world from the list.')
  return w
}

export async function planImport(ctx: CoreContext, s: StoredServer, dir: unknown, running: boolean, overwrite = false): Promise<MigrationPlan> {
  const w = await checkedSource(ctx, dir)
  const plat = platformOf(ctx)
  return planCoopMigration({ platform: plat, serverDir: s.installDir, source: { worldDir: w.dir, platform: plat }, fs: realProbe, serverRunning: running, overwrite })
}

export async function runImport(ctx: CoreContext, s: StoredServer, dir: unknown, running: boolean, overwrite: boolean): Promise<{ success: boolean; message?: string; plan?: MigrationPlan; undoId?: string }> {
  const w = await checkedSource(ctx, dir)
  const plan = await planImport(ctx, s, dir, running, overwrite)
  if (plan.blockers.length) return { success: false, message: plan.blockers[0], plan }
  // what the server has now is kept first (its current world, settings and the world it loads)
  await takeSnapshot(ctx, s.id, 'before-import', { undo: true, label: `Before bringing in co-op world ${plan.worldId.slice(0, 8)}` }).catch(() => null)
  const plat = platformOf(ctx)
  const sp = serverPaths(plat, s.installDir)
  const result = await executePlan({ target: { kind: 'game', dir: sp.saveRoot }, ops: plan.ops }, {
    allowedRoots: [sp.saveRoot], sourceRoots: [w.dir], undoDir: undoDir(ctx), label: `Co-op world ${plan.worldId}`, os: ctx.os === 'win32' ? 'windows' : 'linux',
  })
  // the server loads it from its next start
  const gus = sp.gameUserSettings
  const before = existsSync(gus) ? readFileSync(gus, 'utf-8') : ''
  mkdirSync(dirname(gus), { recursive: true })
  writeFileSync(gus, setDedicatedServerName(before, plan.setActiveWorld), 'utf-8')
  return { success: true, plan, undoId: result.undoId }
}
