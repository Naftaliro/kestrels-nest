// Game update warnings and the last working setup, for every game with a profile adapter.
//
// - Builds: Steam's appmanifest_<appid>.acf says which build is installed (buildid), for the
//   game and for each dedicated server the app manages (SteamCMD writes one into the server
//   folder's steamapps). Read on app start, every 15 minutes, and after a session ends.
// - Sessions: a game started through Steam isn't the app's child, so the app looks for its
//   process every 20 s; a server the app runs reports its state. A session that ran long
//   enough and ended without a crash (and whose log the game says is fine) is clean: the
//   profile as it is then becomes its "last working setup".
// - A warning shows when the build moved since the active profile last ran clean.
//
// State per game in <game data>/update-watch.json. Events (typed, see events.ts) for alerts.

import { join } from 'path'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import type { CoreContext, GameInstall } from '../../../shared/games/types'
import type { ModProfilesAdapter, WatchTarget } from '../../../shared/mods/types'
import { parseAcf } from '../../../shared/steam/acf'
import { judgeSession, observeBuild, updateWarning, DEFAULT_CLEAN_MINUTES, type TargetWatchState } from '../../../shared/mods/watch'
import type { ProfileService } from '../mods/profileService'
import type { DiagnoseService } from '../mods/diagnose'
import type { ModEvent } from './events'
import { anyRunning } from './processes'

export interface WatchedGame {
  id: string
  name: string
  appId?: number
  ctx: CoreContext
  adapter: ModProfilesAdapter
  service: ProfileService
  diagnose?: DiagnoseService
  install(): Promise<GameInstall | null>
}

export interface WatchDeps {
  games(): WatchedGame[]
  readText(path: string): string | null
  emit(e: ModEvent): void
  now(): Date
  // the programs running now; `wanted`: the names asked about (a look on Windows only asks for those)
  processNames(wanted: string[]): Promise<string[]>
  // something the window shows changed for this game (warnings, last working setup)
  onChanged?(gameId: string): void
}

export interface UpdateWarningView {
  gameId: string
  targetKey: string
  kind: 'client' | 'server'
  label: string
  fromBuild: string
  toBuild: string
  profileId: string | null
  profileName: string | null
  // a last working setup exists to go back to
  canRollback: boolean
  lastGoodAt?: string
  canUndoRollback: boolean
  advice: string[]
}

interface WatchFile { targets: Record<string, TargetWatchState> }

export class UpdateWatcher {
  // gameId -> when its client process was first seen, with the profile on at the time
  private clients = new Map<string, { startedAt: number; profileId: string | null }>()
  private servers = new Map<string, { startedAt: number }>()
  private timers: NodeJS.Timeout[] = []

  constructor(private d: WatchDeps) {}

  private file(g: WatchedGame) { return join(g.ctx.dataDir, 'update-watch.json') }

  private load(g: WatchedGame): WatchFile {
    try {
      const raw = JSON.parse(readFileSync(this.file(g), 'utf-8')) as Partial<WatchFile>
      return { targets: raw.targets && typeof raw.targets === 'object' ? raw.targets : {} }
    } catch { return { targets: {} } }
  }

  private store(g: WatchedGame, f: WatchFile) {
    mkdirSync(g.ctx.dataDir, { recursive: true })
    const tmp = `${this.file(g)}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(f, null, 2))
    renameSync(tmp, this.file(g))
  }

  private game(id: string): WatchedGame | undefined {
    return this.d.games().find(g => g.id === id)
  }

  // the game itself (from Steam's library) plus whatever the game adds (its servers)
  async targets(g: WatchedGame): Promise<WatchTarget[]> {
    const out: WatchTarget[] = []
    const extra = (await g.adapter.watchTargets?.(g.ctx).catch(() => [])) || []
    if (!extra.some(t => t.key === 'client') && g.appId) {
      const install = await g.install().catch(() => null)
      if (install?.library) {
        const active = await g.adapter.active(g.ctx)
        const p = active ? (await g.adapter.list(g.ctx)).find(x => x.id === active) : undefined
        out.push({
          key: 'client', kind: 'client', label: g.name, appId: g.appId,
          manifestPath: join(install.library, 'steamapps', `appmanifest_${g.appId}.acf`),
          profileId: active, modded: !!p && p.enabledMods > 0,
        })
      }
    }
    return [...out, ...extra]
  }

  buildOf(t: WatchTarget): string | undefined {
    const text = this.d.readText(t.manifestPath)
    return text ? parseAcf(text)?.buildId : undefined
  }

  async check(gameId?: string): Promise<void> {
    for (const g of this.d.games()) {
      if (gameId && g.id !== gameId) continue
      const f = this.load(g)
      let dirty = false
      for (const t of await this.targets(g)) {
        const build = this.buildOf(t)
        const r = observeBuild(f.targets[t.key] || {}, build, this.d.now())
        if (r.state !== f.targets[t.key]) { f.targets[t.key] = r.state; dirty = true }
        if (r.changed) {
          this.d.emit({
            type: 'game-updated', gameId: g.id, gameName: g.name, targetKey: t.key, kind: t.kind, label: t.label,
            fromBuild: r.state.previousBuild!, toBuild: r.state.seenBuild!, modded: t.modded, at: this.d.now().toISOString(),
          })
          // the alert bus (tray, toasts, Discord per the user's settings): once per new build
          try { g.ctx.notify?.({ kind: 'update-available', what: t.kind === 'server' ? 'server' : 'game', names: [t.kind === 'server' ? t.label : g.name], version: `build ${r.state.seenBuild}` }) } catch { /* alerts are best effort */ }
        }
      }
      if (dirty) { this.store(g, f); this.d.onChanged?.(g.id) }
    }
  }

  async status(gameId: string): Promise<UpdateWarningView[]> {
    const g = this.game(gameId)
    if (!g) return []
    const f = this.load(g)
    const out: UpdateWarningView[] = []
    const list = await g.adapter.list(g.ctx).catch(() => [])
    for (const t of await this.targets(g)) {
      const st = f.targets[t.key] || {}
      const good = t.profileId ? g.service.lastGood(t.key, t.profileId) : null
      const dec = updateWarning({ currentBuild: st.seenBuild, state: st, ...(good?.buildId ? { lastGoodBuild: good.buildId } : {}), modded: t.modded })
      if (!dec.warn) continue
      out.push({
        gameId, targetKey: t.key, kind: t.kind, label: t.label, fromBuild: dec.fromBuild!, toBuild: dec.toBuild!,
        profileId: t.profileId, profileName: list.find(p => p.id === t.profileId)?.name ?? null,
        canRollback: !!good?.snapshot, ...(good?.at ? { lastGoodAt: good.at } : {}),
        canUndoRollback: !!t.profileId && g.service.canUndoRollback(t.profileId),
        advice: g.adapter.updateAdvice?.(t, g.ctx) || [],
      })
    }
    return out
  }

  // "Play anyway": no warning for this build of this target again
  ack(gameId: string, targetKey: string) {
    const g = this.game(gameId)
    if (!g) return
    const f = this.load(g)
    const st = f.targets[targetKey]
    if (!st?.seenBuild) return
    f.targets[targetKey] = { ...st, ackBuild: st.seenBuild }
    this.store(g, f)
    this.d.onChanged?.(gameId)
  }

  async rollback(gameId: string, targetKey: string): Promise<{ notes: string[] }> {
    const g = this.game(gameId)
    if (!g) throw new Error("That game isn't here.")
    const t = (await this.targets(g)).find(x => x.key === targetKey)
    if (!t?.profileId) throw new Error('No mods are on there, so there is nothing to roll back.')
    const r = await g.service.rollback(targetKey, t.profileId)
    this.d.onChanged?.(gameId)
    return r
  }

  // ── sessions ──

  // a server the app runs changed state (from the core's supervised controller)
  async serverState(gameId: string, serverId: string, state: string) {
    const key = `${gameId}:${serverId}`
    if (state === 'running' || state === 'starting') {
      if (!this.servers.has(key)) this.servers.set(key, { startedAt: this.d.now().getTime() })
      return
    }
    if (state !== 'stopped' && state !== 'crashed') return
    const s = this.servers.get(key)
    if (!s) return
    this.servers.delete(key)
    const g = this.game(gameId)
    if (!g) return
    const t = (await this.targets(g)).find(x => x.key === `server:${serverId}`)
    await this.endSession(g, t || null, `server:${serverId}`, t?.profileId ?? null, s.startedAt, state === 'crashed' ? 'crashed' : 'stopped')
  }

  // which watched games' processes run now; start and end their sessions
  async pollClients(): Promise<void> {
    const games = this.d.games().filter(g => g.adapter.clientProcessNames?.(g.ctx.os).length)
    if (!games.length) return
    const names = await this.d.processNames(games.flatMap(g => g.adapter.clientProcessNames!(g.ctx.os)))
    for (const g of games) {
      const up = anyRunning(names, g.adapter.clientProcessNames!(g.ctx.os))
      const cur = this.clients.get(g.id)
      if (up && !cur) this.clients.set(g.id, { startedAt: this.d.now().getTime(), profileId: await g.adapter.active(g.ctx) })
      if (!up && cur) {
        this.clients.delete(g.id)
        const t = (await this.targets(g)).find(x => x.key === 'client') || null
        await this.endSession(g, t, 'client', cur.profileId, cur.startedAt, 'exited')
      }
    }
  }

  // the app started the game itself (Play): the session starts now even if the process
  // takes a while to show up
  clientLaunched(gameId: string, profileId: string | null) {
    if (!this.clients.has(gameId)) this.clients.set(gameId, { startedAt: this.d.now().getTime(), profileId })
  }

  private async endSession(g: WatchedGame, t: WatchTarget | null, key: string, profileId: string | null, startedAt: number, exit: 'stopped' | 'crashed' | 'exited') {
    const endedAt = this.d.now().getTime()
    const kind = key === 'client' ? 'client' : 'server'
    const crash = await g.adapter.readCrash?.({ key, profileId }, startedAt, g.ctx).catch(() => null) ?? null
    const min = g.adapter.cleanMinutes?.[kind] ?? DEFAULT_CLEAN_MINUTES[kind]
    const v = judgeSession({ targetKey: key, profileId, startedAt, endedAt, exit }, kind, crash, min)
    const at = this.d.now().toISOString()
    this.d.emit({ type: 'session-ended', gameId: g.id, targetKey: key, profileId, clean: v.clean, reason: v.reason, minutes: v.minutes, at })
    g.ctx.log.info(`session on ${key} ended: ${v.reason}`)
    const diag = g.diagnose?.session()
    if (diag && profileId === diag.workId) {
      // a test run of "find the broken mod": its log is a suggested answer, never a working setup
      g.diagnose!.sessionEnded(crash)
    } else if (crash?.crashed && crash.suspects.length) {
      try { g.ctx.notify?.({ kind: 'mod-problem', detail: `${g.name}: ${crash.summary}. The log points at ${crash.suspects[0].name}; "Find the broken mod" can check for sure.`, mod: crash.suspects[0].name }) } catch { /* best effort */ }
    }
    if (!(diag && profileId === diag.workId) && v.clean && profileId) {
      const build = t ? this.buildOf(t) : undefined
      await g.service.recordGood(key, profileId, build, v.reason)
      this.d.emit({ type: 'last-good-saved', gameId: g.id, targetKey: key, profileId, ...(build ? { buildId: build } : {}), at })
    }
    await this.check(g.id)
    this.d.onChanged?.(g.id)
  }

  start(intervals = { builds: 15 * 60_000, processes: 20_000 }) {
    this.stop()
    void this.check().catch(e => console.error('[updates] check failed', e))
    void this.pollClients().catch(() => undefined)
    this.timers.push(setInterval(() => { void this.check().catch(() => undefined) }, intervals.builds))
    this.timers.push(setInterval(() => { void this.pollClients().catch(() => undefined) }, intervals.processes))
    for (const t of this.timers) t.unref?.()
  }

  stop() {
    for (const t of this.timers) clearInterval(t)
    this.timers = []
  }
}
