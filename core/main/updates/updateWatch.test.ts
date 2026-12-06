import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import type { WatchTarget } from '../../../shared/mods/types'
import { ProfileService } from '../mods/profileService'
import { DiagnoseService } from '../mods/diagnose'
import { memoryAdapter, mod } from '../mods/testAdapter'
import { UpdateWatcher, type WatchedGame } from './updateWatch'
import type { ModEvent } from './events'
import { parseTasklistCsv, anyRunning, tasklistRuns } from './processes'

// an appmanifest as Steam writes it (trimmed)
const acf = (appId: number, build: string, dir = 'Valheim') => `"AppState"
{
\t"appid"\t\t"${appId}"
\t"universe"\t\t"1"
\t"name"\t\t"Valheim"
\t"StateFlags"\t\t"4"
\t"installdir"\t\t"${dir}"
\t"LastUpdated"\t\t"1764763200"
\t"buildid"\t\t"${build}"
\t"UserConfig"
\t{
\t\t"language"\t\t"english"
\t}
\t"MountedConfig"
\t{
\t\t"language"\t\t"english"
\t}
}
`

let root: string
let ctx: CoreContext
let alertsOut: unknown[] = []
let lib: string
let clock: number
let procs: string[]
// the names each process look asked about
let asked: string[][]
let events: ModEvent[]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gh-watch-'))
  lib = join(root, 'SteamLibrary')
  mkdirSync(join(lib, 'steamapps'), { recursive: true })
  alertsOut = []
  ctx = { os: 'win32', dataDir: join(root, 'data'), steamcmdDir: '', log: { info() {}, warn() {}, error() {} }, notify: a => { alertsOut.push(a) } }
  clock = Date.UTC(2026, 11, 3, 12)
  procs = []
  asked = []
  events = []
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const setBuild = (b: string) => writeFileSync(join(lib, 'steamapps', 'appmanifest_892970.acf'), acf(892970, b))

function setup(o: { serverTargets?: WatchTarget[]; crash?: boolean } = {}) {
  const a = memoryAdapter([{ id: 'p-a', name: 'Friends', createdAt: '', mods: [mod('Owner-A'), mod('Owner-B')], files: { 'cfg/a.cfg': 'x=1' } }])
  a.clientProcessNames = () => ['valheim.exe']
  a.watchTargets = async () => o.serverTargets || []
  a.readCrash = async () => (o.crash ? { crashed: true, summary: 'Owner-B failed to load', suspects: [{ modId: 'Owner-B', name: 'B', score: 5, reasons: ['failed to load'], evidence: [] }] } : { crashed: false, summary: '', suspects: [] })
  a.updateAdvice = () => ["Valheim can't be rolled back on Steam."]
  const service = new ProfileService('valheim', a, ctx)
  const diagnose = new DiagnoseService(a, ctx)
  const g: WatchedGame = { id: 'valheim', name: 'Valheim', appId: 892970, ctx, adapter: a, service, diagnose, install: async () => ({ dir: join(lib, 'steamapps', 'common', 'Valheim'), library: lib }) }
  const changed: string[] = []
  const w = new UpdateWatcher({
    games: () => [g],
    readText: p => { try { return readFileSync(p, 'utf-8') } catch { return null } },
    emit: e => events.push(e),
    now: () => new Date(clock),
    processNames: async (wanted) => { asked.push(wanted); return procs },
    onChanged: id => changed.push(id),
  })
  return { a, service, diagnose, w, changed, g }
}

async function playSession(w: UpdateWatcher, minutes: number) {
  procs = ['explorer.exe', 'valheim.exe']
  await w.pollClients()
  clock += minutes * 60000
  procs = ['explorer.exe']
  await w.pollClients()
}

describe('update watcher', () => {
  it('reads the build from the appmanifest and stays quiet until it changes', async () => {
    const { w, a, g } = setup()
    await a.activate('p-a', ctx)
    setBuild('20000001')
    await w.check()
    expect(await w.status('valheim')).toEqual([])
    expect(events).toEqual([])
    const [client] = await w.targets(g)
    expect(client).toMatchObject({ key: 'client', profileId: 'p-a', modded: true, manifestPath: join(lib, 'steamapps', 'appmanifest_892970.acf') })
    expect(w.buildOf(client)).toBe('20000001')
    // the same build again: nothing new
    await w.check()
    expect(events).toEqual([])
  })

  it('warns after an update when the active profile has mods, with the actions it needs', async () => {
    const { w, a, service } = setup()
    await a.activate('p-a', ctx)
    setBuild('20000001')
    await w.check()
    await playSession(w, 30)
    expect(service.lastGood('client', 'p-a')).toMatchObject({ buildId: '20000001' })
    setBuild('20000002')
    await w.check()
    const upd = events.find(e => e.type === 'game-updated')
    expect(upd).toMatchObject({ gameId: 'valheim', targetKey: 'client', fromBuild: '20000001', toBuild: '20000002', modded: true })
    // one alert per new build for the alert bus
    expect(alertsOut).toEqual([{ kind: 'update-available', what: 'game', names: ['Valheim'], version: 'build 20000002' }])
    await w.check()
    expect(alertsOut).toHaveLength(1)
    const [warn] = await w.status('valheim')
    expect(warn).toMatchObject({ label: 'Valheim', fromBuild: '20000001', toBuild: '20000002', profileName: 'Friends', canRollback: true, advice: ["Valheim can't be rolled back on Steam."] })
    // "Play anyway"
    w.ack('valheim', 'client')
    expect(await w.status('valheim')).toEqual([])
  })

  it('says nothing for Vanilla', async () => {
    const { w } = setup()
    setBuild('1')
    await w.check()
    setBuild('2')
    await w.check()
    expect(events.filter(e => e.type === 'game-updated')).toHaveLength(1)
    expect(await w.status('valheim')).toEqual([])
  })

  it('a clean session on the new build saves a new working setup and ends the warning', async () => {
    const { w, a } = setup()
    await a.activate('p-a', ctx)
    setBuild('1')
    await w.check()
    await playSession(w, 30)
    setBuild('2')
    await w.check()
    expect(await w.status('valheim')).toHaveLength(1)
    await playSession(w, 45)
    expect(await w.status('valheim')).toEqual([])
    const saved = events.filter(e => e.type === 'last-good-saved')
    expect(saved.map(e => (e as { buildId?: string }).buildId)).toEqual(['1', '2'])
  })

  it('short or crashed sessions never become the working setup', async () => {
    const { w, a, service } = setup({ crash: true })
    await a.activate('p-a', ctx)
    setBuild('1')
    await w.check()
    await playSession(w, 60)
    expect(service.lastGood('client', 'p-a')).toBeNull()
    const ended = events.find(e => e.type === 'session-ended')
    expect(ended).toMatchObject({ clean: false, reason: 'the log shows a problem: Owner-B failed to load', minutes: 60 })
    expect(alertsOut).toContainEqual({ kind: 'mod-problem', detail: 'Valheim: Owner-B failed to load. The log points at B; "Find the broken mod" can check for sure.', mod: 'B' })
  })

  it('rolls the profile back to the last working setup from the warning', async () => {
    const { w, a } = setup()
    await a.activate('p-a', ctx)
    setBuild('1')
    await w.check()
    await playSession(w, 30)
    a.profiles.get('p-a')!.mods[0].version = '9.9.9'
    setBuild('2')
    await w.check()
    await w.rollback('valheim', 'client')
    expect(a.profiles.get('p-a')!.mods[0].version).toBe('1.0.0')
    expect((await w.status('valheim'))[0]).toMatchObject({ canUndoRollback: true })
  })

  it('follows a dedicated server the app runs, from its own appmanifest', async () => {
    const srvDir = join(root, 'servers', 'valheim')
    mkdirSync(join(srvDir, 'steamapps'), { recursive: true })
    const manifest = join(srvDir, 'steamapps', 'appmanifest_896660.acf')
    writeFileSync(manifest, acf(896660, '27032955', 'Valheim dedicated server'))
    const target: WatchTarget = { key: 'server:s-1', kind: 'server', label: 'Valheim server "Friday"', appId: 896660, manifestPath: manifest, profileId: 'p-a', modded: true }
    const { w } = setup({ serverTargets: [target] })
    await w.check()
    await w.serverState('valheim', 's-1', 'running')
    clock += 25 * 60000
    await w.serverState('valheim', 's-1', 'stopped')
    writeFileSync(manifest, acf(896660, '27100000', 'Valheim dedicated server'))
    await w.check()
    const warns = await w.status('valheim')
    expect(warns).toEqual([expect.objectContaining({ targetKey: 'server:s-1', kind: 'server', fromBuild: '27032955', toBuild: '27100000', canRollback: true })])
    // a crash is never clean
    await w.serverState('valheim', 's-1', 'running')
    clock += 60 * 60000
    await w.serverState('valheim', 's-1', 'crashed')
    expect(events.filter(e => e.type === 'session-ended').map(e => (e as { clean: boolean }).clean)).toEqual([true, false])
  })

  it('a test run of "find the broken mod" gives a suggested answer, not a working setup', async () => {
    const { w, a, diagnose, service } = setup({ crash: true })
    await a.activate('p-a', ctx)
    setBuild('1')
    await diagnose.start('p-a', null)
    await playSession(w, 30)
    expect(diagnose.view().autoVerdict).toEqual({ broken: true, summary: 'Owner-B failed to load' })
    expect(service.lastGood('client', diagnose.workId!)).toBeNull()
  })
})

describe('process names', () => {
  it('reads tasklist CSV and matches names without case, and Linux short names', () => {
    const text = '"System Idle Process","0","Services","0","8 K"\r\n"valheim.exe","4321","Console","1","1,234,567 K"\r\n'
    expect(parseTasklistCsv(text)).toEqual(['System Idle Process', 'valheim.exe'])
    expect(anyRunning(['Valheim.exe'], ['valheim.exe'])).toBe(true)
    expect(anyRunning(['ProjectZomboid6'], ['ProjectZomboid64'])).toBe(true)
    expect(anyRunning(['ProjectZomboid'], ['ProjectZomboid64'])).toBe(false)
  })

  it('looks only for the programs it watches: one filtered tasklist per name', () => {
    expect(tasklistRuns()).toEqual([['/FO', 'CSV', '/NH']])
    expect(tasklistRuns([])).toEqual([])
    // the same name twice (any case) is one look; a space in a name is fine (no shell)
    expect(tasklistRuns(['valheim.exe', 'Valheim.EXE', 'Lethal Company.exe'])).toEqual([
      ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq valheim.exe'],
      ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq Lethal Company.exe'],
    ])
    // a name that can't go in a filter: the full list, like before
    expect(tasklistRuns(['a"b.exe'])).toEqual([['/FO', 'CSV', '/NH']])
    expect(tasklistRuns(['val*'])).toEqual([['/FO', 'CSV', '/NH']])
  })

  it('the watcher asks for the names of the games it watches', async () => {
    const { w } = setup()
    await w.pollClients()
    expect(asked).toEqual([['valheim.exe']])
  })
})
