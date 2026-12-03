// "Find the broken mod": the guided halving wizard for any game with a profile adapter.
//
// It never touches the user's profile. Starting makes a temporary copy, switches Play to it,
// and each step only turns mods on and off in that copy. "Restore my mods" (always there,
// also after an app restart: the session is kept in <game data>/diagnose.json) switches back
// to the profile that was on and deletes the copy. The one change it can make to the real
// profile is turning off the culprit at the end, and only when the user clicks that.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import type { CrashReport, ModProfilesAdapter, Suspect } from '../../../shared/mods/types'
import { VANILLA } from '../../../shared/mods/types'
import { startHalving, currentTest, answer as answerHalving, testsLeft, type HalvingState, type HalvingResult, type HalvingMode } from '../../../shared/mods/halving'

export interface DiagnoseSession {
  profileId: string
  profileName: string
  // what Play used before (restored at the end)
  originalActive: string | null
  // the temporary copy the tests run on
  workId: string
  startedAt: string
  names: Record<string, string>
  state: HalvingState
  history: HalvingState[]
  // what the logs said before starting
  suspects: Suspect[]
  launchedAt?: number
  // what the game's log said after the last test run (the user still answers)
  autoVerdict?: { broken: boolean; summary: string }
}

export interface DiagnoseView {
  active: boolean
  profileName?: string
  step?: number
  testsLeft?: number
  test?: { label: string; on: string[]; off: string[]; total: number } | null
  result?: { kind: HalvingResult['kind']; mods: string[]; needs: string[]; quickMiss?: boolean }
  // the quick check (fewer starts, no pair search) is on
  quick?: boolean
  suspects?: Suspect[]
  autoVerdict?: { broken: boolean; summary: string }
  canGoBack?: boolean
}

export const WORK_COPY_NAME = 'Finding the broken mod (temporary)'

export class DiagnoseService {
  constructor(readonly adapter: ModProfilesAdapter, readonly ctx: CoreContext) {}

  private get file() { return join(this.ctx.dataDir, 'diagnose.json') }

  session(): DiagnoseSession | null {
    try { return JSON.parse(readFileSync(this.file, 'utf-8')) as DiagnoseSession } catch { return null }
  }

  private save(s: DiagnoseSession | null) {
    if (!s) { rmSync(this.file, { force: true }); return }
    mkdirSync(this.ctx.dataDir, { recursive: true })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(s))
    renameSync(tmp, this.file)
  }

  get running(): boolean { return existsSync(this.file) }

  view(): DiagnoseView {
    const s = this.session()
    if (!s) return { active: false }
    const t = currentTest(s.state)
    const nameOf = (id: string) => s.names[id] || id
    const r = s.state.result
    return {
      active: true,
      profileName: s.profileName,
      step: s.state.tests + 1,
      testsLeft: testsLeft(s.state),
      test: t ? { label: t.label, on: t.enabled.map(nameOf), off: s.state.all.filter(id => !t.enabled.includes(id)).map(nameOf), total: s.state.all.length } : null,
      ...(r ? { result: {
        kind: r.kind,
        mods: (r.kind === 'one' ? [r.mod] : r.kind === 'pair' || r.kind === 'many' ? [...r.mods] : []).map(nameOf),
        needs: (r.kind === 'one' || r.kind === 'pair' ? r.needs : []).map(nameOf),
        ...(r.kind === 'many' && r.quickMiss ? { quickMiss: true } : {}),
      } } : {}),
      ...(s.state.mode === 'quick' ? { quick: true } : {}),
      suspects: s.suspects,
      ...(s.autoVerdict ? { autoVerdict: s.autoVerdict } : {}),
      canGoBack: s.history.length > 0,
    }
  }

  // mod ids in the view are the game's ids; the window gets names, this maps back
  idsOf(names: string[]): string[] {
    const s = this.session()
    if (!s) return []
    return names.map(n => Object.entries(s.names).find(([, v]) => v === n)?.[0] || n).filter(id => s.state.all.includes(id))
  }

  async start(profileId: string | null, crash: CrashReport | null, mode: HalvingMode = 'thorough'): Promise<DiagnoseView> {
    if (this.running) throw new Error('Finding the broken mod is already going on. Finish it or restore your mods first.')
    const originalActive = await this.adapter.active(this.ctx)
    const pid = profileId && profileId !== VANILLA ? profileId : originalActive
    if (!pid) throw new Error('Pick the mod profile that has the problem first (Vanilla has no mods to check).')
    const list = await this.adapter.list(this.ctx)
    const prof = list.find(p => p.id === pid && !p.temporary)
    if (!prof) throw new Error('That profile is gone.')
    const mods = (await this.adapter.mods(pid, this.ctx)).filter(m => m.enabled)
    if (!mods.length) throw new Error('That profile has no mods turned on, so there is nothing to check.')
    const on = new Set(mods.map(m => m.id))
    const state = startHalving(mods.map(m => ({ id: m.id, requires: (m.requires || []).filter(r => on.has(r)) })), mode === 'quick' ? 'quick' : 'thorough')
    const workId = await this.adapter.duplicate(pid, WORK_COPY_NAME, this.ctx, { temporary: true })
    const s: DiagnoseSession = {
      profileId: pid, profileName: prof.name, originalActive, workId, startedAt: new Date().toISOString(),
      names: Object.fromEntries(mods.map(m => [m.id, m.name || m.id])), state, history: [],
      suspects: (crash?.suspects || []).filter(x => on.has(x.modId) || mods.some(m => m.name === x.name)).slice(0, 5),
    }
    this.save(s)
    try {
      await this.adapter.activate(workId, this.ctx)
      await this.apply(s)
    } catch (e) {
      await this.restore().catch(() => undefined)
      throw e
    }
    return this.view()
  }

  // the copy's switches for the current test
  private async apply(s: DiagnoseSession) {
    const t = currentTest(s.state)
    if (!t) return
    const changes = Object.fromEntries(s.state.all.map(id => [id, t.enabled.includes(id)]))
    await this.adapter.setEnabled(s.workId, changes, this.ctx)
  }

  async answer(broken: boolean): Promise<DiagnoseView> {
    const s = this.session()
    if (!s) throw new Error('Nothing is being checked right now.')
    const next: DiagnoseSession = { ...s, history: [...s.history, s.state], state: answerHalving(s.state, broken) }
    delete next.autoVerdict
    delete next.launchedAt
    this.save(next)
    await this.apply(next)
    return this.view()
  }

  async back(): Promise<DiagnoseView> {
    const s = this.session()
    if (!s || !s.history.length) return this.view()
    const next: DiagnoseSession = { ...s, state: s.history[s.history.length - 1], history: s.history.slice(0, -1) }
    delete next.autoVerdict
    this.save(next)
    await this.apply(next)
    return this.view()
  }

  markLaunched(at = Date.now()) {
    const s = this.session()
    if (s) this.save({ ...s, launchedAt: at })
  }

  // the game quit while a test was on: what its log said, as a suggested answer
  sessionEnded(report: CrashReport | null) {
    const s = this.session()
    if (!s || s.state.result) return
    this.save({ ...s, autoVerdict: report ? { broken: report.crashed, summary: report.crashed ? report.summary : 'The log looked fine this time.' } : { broken: false, summary: 'The game closed; there was no log to read.' } })
  }

  // Back to how it was: the profile that was on, the copy deleted. `disable`: mods to turn
  // off in the real profile (the culprit, when the user asked for that)
  async restore(disable: string[] = []): Promise<void> {
    const s = this.session()
    if (!s) return
    await this.adapter.activate(s.originalActive, this.ctx).catch(async () => this.adapter.activate(null, this.ctx))
    if (disable.length) {
      const ids = disable.filter(id => s.state.all.includes(id))
      if (ids.length) await this.adapter.setEnabled(s.profileId, Object.fromEntries(ids.map(id => [id, false])), this.ctx)
    }
    await this.adapter.remove(s.workId, this.ctx).catch(e => this.ctx.log.warn(`couldn't remove the working copy: ${e instanceof Error ? e.message : e}`))
    this.save(null)
  }

  get workId(): string | null {
    return this.session()?.workId ?? null
  }
}
