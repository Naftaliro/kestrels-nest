// The 7 Days to Die main side on a temp folder: servers and their serverconfig.xml (the app's
// values put back, the telnet password only with remote admin), the admin console client on a
// fake socket (save, stop, players), snapshots and restore, modlets from a zip and a folder
// (on/off, remove, undo), the Configs provider, share codes, and the firewall/diagnostics hooks.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { EventEmitter } from 'events'
import { deflateRawSync, crc32 } from 'zlib'
import type { CoreContext, GameSecrets } from '../../../../shared/games/types'

vi.mock('electron', () => ({ shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] }, app: { getPath: () => tmpdir() } }))

import { createServer, getServer, updateServer, loadSettings } from '../store'
import { ensureConfig, readConfigValues, configPathOf, setConfigValues } from '../serverConfig'
import { setSocketFactory, listPlayers, saveWorld, telnetCommand, TelnetError, timeouts } from '../telnet'
import { gracefulStop, checksFor, launchFor, eventsOf, liveInfo, stopWaits, _internals } from '../server'
import { takeSnapshot, snapshotList, restore, setServerHooks, NOTHING_YET } from '../saves'
import { installMods, inspectZip, listModsIn, setModEnabled, removeMod, serverMods, modProblemsFor, clientUserDir } from '../mods'
import { undoLatestPlan } from '../../../../core/main/mods/planExecutor'
import { sevenDaysConfigs } from '../configs'
import { exportBundle, importBundle } from '../share'
import { sevenDaysMain } from '../index'
import { decodeShareCode, encodeShareCode } from '../../../../shared/share/shareCode'

const OS: 'win32' | 'linux' = process.platform === 'win32' ? 'win32' : 'linux'

function memorySecrets(): GameSecrets {
  const m = new Map<string, string>()
  return {
    getOrCreate: (k) => { if (!m.has(k)) m.set(k, `Gen${m.size}SecretPw`); return m.get(k)! },
    get: (k) => m.get(k), set: (k, v) => { m.set(k, v) }, remove: (k) => { m.delete(k) },
    keys: (p = '') => [...m.keys()].filter(k => k.startsWith(p)), protectedByOs: () => true,
  }
}

const SHIPPED = '<?xml version="1.0"?>\r\n<ServerSettings>\r\n\t<!-- GENERAL SERVER SETTINGS -->\r\n\t<property name="ServerName"\t\tvalue="My Game Host"/>\t<!-- name -->\r\n\t<property name="ServerPort"\t\tvalue="26900"/>\r\n\t<property name="TelnetEnabled"\tvalue="true"/>\r\n\t<property name="TelnetPort"\t\tvalue="8081"/>\r\n\t<property name="TelnetPassword"\tvalue=""/>\r\n\t<property name="WebDashboardEnabled"\tvalue="false"/>\r\n\t<property name="EACEnabled"\tvalue="true"/>\r\n\t<property name="GameWorld"\tvalue="Navezgane"/>\r\n\t<property name="GameName"\tvalue="MyGame"/>\r\n\t<!-- <property name="UserDataFolder" value="absolute_path"/> -->\r\n</ServerSettings>\r\n'

let root: string
let ctx: CoreContext
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sd-main-'))
  ctx = { os: OS, dataDir: join(root, 'data'), steamcmdDir: join(root, 'kn', 'steamcmd'), log: { info() {}, warn() {}, error() {} }, secrets: memorySecrets() } as unknown as CoreContext
  setServerHooks(() => false, async () => false)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function install(dir: string) {
  const files = OS === 'win32' ? ['7DaysToDieServer.exe'] : ['7DaysToDieServer.x86_64']
  for (const f of [...files, '7DaysToDieServer_Data/Managed/Assembly-CSharp.dll']) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), 'x') }
  writeFileSync(join(dir, 'serverconfig.xml'), SHIPPED)
}

function makeZip(files: Array<{ name: string; data: string }>): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let offset = 0
  for (const f of files) {
    const data = Buffer.from(f.data); const body = deflateRawSync(data); const name = Buffer.from(f.name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16)
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42)
    parts.push(local, name, body); central.push(c, name); offset += 30 + name.length + body.length
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, cd, end])
}
const modInfo = (name: string, extra = '') => `<?xml version="1.0"?>\n<xml>\n  <Name value="${name}"/>\n  <DisplayName value="${name} mod"/>\n  <Version value="1.0"/>${extra}\n</xml>\n`

// the console as the V3.4.0 server answers (docs/SEVENDAYS.md section 3)
class FakeConsole extends EventEmitter {
  sent: string[] = []
  constructor(private o: { password?: string; players?: string[]; noSave?: boolean } = {}) { super() }
  connect() {
    setTimeout(() => this.emit('data', Buffer.from(this.o.password ? 'Please enter password:' : '*** Connected with 7DTD server.\r\n*** Server version: V 3.4.0 (b10) Compatibility Version: V 3.4.0\r\n\r\n')), 1)
    return this
  }
  write(s: string) {
    const line = s.trim()
    this.sent.push(line)
    const say = (t: string) => setTimeout(() => this.emit('data', Buffer.from(t)), 1)
    if (this.o.password && this.sent.length === 1) { say(line === this.o.password ? 'Logon successful.\r\n*** Connected with 7DTD server.\r\n' : 'Password incorrect, please enter password:\r\n'); return true }
    if (line === 'lp') say(`${(this.o.players || []).join('\r\n')}${this.o.players?.length ? '\r\n' : ''}Total of ${this.o.players?.length || 0} in the game\r\n`)
    else if (line === 'saveworld') say(this.o.noSave ? '2026-12-04T09:05:20 31.2 INF something else\r\n' : '2026-12-04T09:05:20 31.2 INF Saving 0 of chunks took 21ms\r\nWorld saved\r\n')
    else if (line === 'shutdown') { say('Shutting server down...\r\n'); setTimeout(() => this.emit('close'), 5) }
    else if (line.startsWith('say ')) say(`2026-12-04T09:05:19 30.0 INF Chat (from '-non-player-', entity id '-1', to 'Global'): 'Server': ${line.slice(5, -1)}\r\n`)
    return true
  }
  destroy() { this.removeAllListeners() }
}
let consoles: FakeConsole[] = []
function useConsole(o: ConstructorParameters<typeof FakeConsole>[0] = {}) {
  consoles = []
  setSocketFactory(() => { const c = new FakeConsole(o); consoles.push(c); return c as never })
}

describe('servers and their serverconfig.xml', () => {
  it('makes a server in its own data folder next to the shared program folder', () => {
    const s = createServer(ctx, { name: 'One' })
    expect(s.installDir).toBe(join(root, 'kn', 'servers', 'sevendays', 'game'))
    expect(s.dataDir).toBe(join(root, 'kn', 'servers', 'sevendays', s.id))
    const t = createServer(ctx, { name: 'Two' })
    expect(t.installDir).toBe(s.installDir)
    expect(t.port).toBe(26910)
    expect(createServer(ctx, { name: 'Exp', branch: 'latest_experimental' }).installDir).toMatch(/game-latest_experimental$/)
  })
  it('copies the shipped config once installed, with the app\'s values, and puts them back after a hand edit', () => {
    const s = createServer(ctx, { name: 'One' })
    ensureConfig(ctx, s, { ServerName: 'One', GameWorld: 'Pregen06k01' })
    // no program yet: a minimal file
    expect(readFileSync(configPathOf(s), 'utf-8')).not.toContain('<!--')
    install(s.installDir)
    ensureConfig(ctx, s)
    const text = readFileSync(configPathOf(s), 'utf-8')
    expect(text).toContain('<!-- GENERAL SERVER SETTINGS -->')
    const v = readConfigValues(s)
    expect(v).toMatchObject({ ServerName: 'One', GameWorld: 'Pregen06k01', ServerPort: '26900', TelnetEnabled: 'true', TelnetPort: '8081', TelnetPassword: '', WebDashboardEnabled: 'false', UserDataFolder: s.dataDir, TerminalWindowEnabled: 'false' })
    // the program's own file is untouched
    expect(readFileSync(join(s.installDir, 'serverconfig.xml'), 'utf-8')).toBe(SHIPPED)
    writeFileSync(configPathOf(s), text.replace('value="8081"', 'value="9999"'))
    setConfigValues(ctx, s, { TelnetPort: '1', ServerName: 'Renamed' })
    expect(readConfigValues(s)).toMatchObject({ TelnetPort: '8081', ServerName: 'Renamed' })
  })
  it('makes and keeps a telnet password only with admin from other PCs', () => {
    const s = createServer(ctx, { name: 'One' })
    install(s.installDir)
    ensureConfig(ctx, s)
    expect(readConfigValues(s).TelnetPassword).toBe('')
    const r = updateServer(ctx, s.id, { remoteAdmin: true })
    ensureConfig(ctx, r)
    const pw = readConfigValues(r).TelnetPassword
    expect(pw).toMatch(/Secret/)
    expect(ctx.secrets!.get(`server/${s.id}/telnet`)).toBe(pw)
  })
  it('starts the program directly with our config and log, and checks before a start', () => {
    const s = createServer(ctx, { name: 'One' })
    expect(checksFor(ctx, s, () => false).map(p => p.id)).toEqual(['not-installed'])
    install(s.installDir)
    expect(checksFor(ctx, s, () => false)).toEqual([])
    const l = launchFor(ctx, s)
    expect(l.args).toContain(`-configfile=${configPathOf(s)}`)
    expect(l.args[1]).toBe(join(ctx.dataDir, 'servers', s.id, 'logs', 'server.log'))
    expect(l.stop).toEqual({ method: 'admin-api' })
    const two = createServer(ctx, { name: 'Two', port: 26900 } as never)
    expect(checksFor(ctx, two, id => id === s.id).map(p => p.id)).toEqual(['port-clash'])
  })
})

describe('the admin console', () => {
  it('lists players, saves, and stops: warning, save, shutdown', async () => {
    useConsole({ players: ['1. id=171, Bob, pos=(1.0, 2.0, 3.0), rot=(0.0, 0.0, 0.0), remote=True, health=100, deaths=0, zombies=0, players=0, score=0, level=3, pltfmid=Steam_76561190000000001, crossid=EOS_00aa, ip=192.168.1.20, ping=9'] })
    expect((await listPlayers({ port: 8081 })).map(p => p.name)).toEqual(['Bob'])
    expect(await saveWorld({ port: 8081 })).toBe(true)
    const s = createServer(ctx, { name: 'One', shutdownWaitS: 0 } as never)
    useConsole()
    const r = await gracefulStop(ctx, s, { waitSeconds: 0 })
    expect(r).toEqual({ saved: true, shutdownAccepted: true })
    expect(consoles.map(c => c.sent[0])).toEqual(['saveworld', 'shutdown'])
  })
  it('warns players first when there is a wait', async () => {
    useConsole()
    const s = createServer(ctx, { name: 'One' })
    const r = await gracefulStop(ctx, s, { waitSeconds: 0.01 as never, message: 'Bye' })
    expect(r.saved).toBe(true)
    expect(consoles.map(c => c.sent[0])).toEqual(['say "Bye"', 'saveworld', 'shutdown'])
  })
  it('a stop while the world still loads waits for StartGame done, then saves and shuts down', async () => {
    // seen on Linux: the console is up after 3 s, but a saveworld sent during loading is never answered
    const s = createServer(ctx, { name: 'One', shutdownWaitS: 0 } as never)
    _internals.trackers.delete(s.id)
    _internals.loading.add(s.id)
    consoles = []
    const stop = gracefulStop(ctx, s, { waitSeconds: 0 })
    await new Promise(r => setTimeout(r, 600))
    expect(consoles).toHaveLength(0)
    eventsOf(s.id, '2026-12-04T20:58:43 31.736 INF StartGame done')
    expect(await stop).toEqual({ saved: true, shutdownAccepted: true })
    expect(consoles.map(c => c.sent[0])).toEqual(['saveworld', 'shutdown'])
    expect(_internals.loading.has(s.id)).toBe(false)
  })
  it('a world that never finishes loading: the stop still asks once (the stop timeout closes it)', async () => {
    const s = createServer(ctx, { name: 'One', shutdownWaitS: 0 } as never)
    _internals.loading.add(s.id)
    stopWaits.consoleMs = 300
    const r = await gracefulStop(ctx, s, { waitSeconds: 0 })
    stopWaits.consoleMs = 100_000
    _internals.loading.delete(s.id)
    expect(r).toEqual({ saved: true, shutdownAccepted: true })
  })
  it('a stop in the first seconds (console not up yet) waits for the console, then saves and shuts down', async () => {
    // the console isn't up for the first two connections (ECONNREFUSED), then answers
    let refusals = 2
    consoles = []
    setSocketFactory(() => {
      if (refusals-- > 0) {
        const r = new EventEmitter() as EventEmitter & { connect(): unknown; write(): boolean; destroy(): void }
        r.connect = () => { setTimeout(() => r.emit('error', Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8081'), { code: 'ECONNREFUSED' })), 1); return r }
        r.write = () => true
        r.destroy = () => { r.removeAllListeners() }
        return r as never
      }
      const c = new FakeConsole(); consoles.push(c); return c as never
    })
    const s = createServer(ctx, { name: 'One', shutdownWaitS: 0 } as never)
    const r = await gracefulStop(ctx, s, { waitSeconds: 0 })
    expect(r).toEqual({ saved: true, shutdownAccepted: true })
    expect(consoles.map(c => c.sent[0])).toEqual(['version', 'saveworld', 'shutdown'])
  }, 15_000)
  it('gives up waiting for a console that never comes up (the stop timeout closes the server)', async () => {
    setSocketFactory(() => {
      const r = new EventEmitter() as EventEmitter & { connect(): unknown; write(): boolean; destroy(): void }
      r.connect = () => { setTimeout(() => r.emit('error', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })), 1); return r }
      r.write = () => true
      r.destroy = () => { r.removeAllListeners() }
      return r as never
    })
    stopWaits.consoleMs = 50
    const s = createServer(ctx, { name: 'One', shutdownWaitS: 0 } as never)
    const r = await gracefulStop(ctx, s, { waitSeconds: 0 })
    stopWaits.consoleMs = 100_000
    expect(r).toMatchObject({ saved: false, shutdownAccepted: false })
  }, 15_000)
  it('says when a save was not confirmed', async () => {
    useConsole({ noSave: true })
    timeouts.saveMs = 300
    const s = createServer(ctx, { name: 'One' })
    expect(await gracefulStop(ctx, s, { waitSeconds: 0 })).toMatchObject({ saved: false, shutdownAccepted: true })
    timeouts.saveMs = 60_000
  })
  it('logs in with the app\'s password, and refuses a wrong one or none', async () => {
    useConsole({ password: 'pw1' })
    expect(await telnetCommand({ port: 8081, password: 'pw1' }, 'lp', { done: l => /^Total of/.test(l) })).toContain('Total of 0 in the game')
    useConsole({ password: 'pw1' })
    await expect(telnetCommand({ port: 8081, password: 'nope' }, 'lp')).rejects.toBeInstanceOf(TelnetError)
    useConsole({ password: 'pw1' })
    await expect(telnetCommand({ port: 8081 }, 'lp')).rejects.toThrow(/password the app doesn't have/)
    await expect(telnetCommand({ port: 8081 }, 'lp\r\nshutdown')).rejects.toThrow(/One line/)
  })
  it('follows the log into live info', () => {
    const s = createServer(ctx, { name: 'One' })
    eventsOf(s.id, '2026-12-04T09:04:48 0.000 INF Version: V 3.4.0 (b10) Compatibility Version: V 3.4.0, Build: WindowsPlayer 64 Bit')
    expect(eventsOf(s.id, '2026-12-04T09:05:15 26.3 INF StartGame done')).toEqual([{ kind: 'ready' }])
    expect(liveInfo(s.id)).toMatchObject({ ready: true, joinable: false, version: 'V 3.4.0 (b10)' })
  })
})

describe('snapshots', () => {
  it('keeps the save, the admin list and the config; restore keeps an undo point', async () => {
    const s = createServer(ctx, { name: 'One' })
    install(s.installDir)
    ensureConfig(ctx, s)
    expect(await takeSnapshot(ctx, s.id, 'manual')).toBeNull()
    expect(NOTHING_YET).toMatch(/Start it once/)
    const save = join(s.dataDir, 'Saves', 'Navezgane', 'MyGame')
    mkdirSync(join(save, 'Region'), { recursive: true })
    writeFileSync(join(save, 'main.ttw'), 'v1')
    writeFileSync(join(save, 'Region', 'r.0.0.7rg'), 'region v1')
    writeFileSync(join(s.dataDir, 'Saves', 'serveradmin.xml'), '<adminTools/>')
    const m = await takeSnapshot(ctx, s.id, 'manual', { manual: true })
    expect(m).not.toBeNull()
    expect(snapshotList(ctx, s.id)[0]).toMatchObject({ reason: 'manual', manual: true, extra: { world: 'Navezgane', game: 'MyGame' } })
    writeFileSync(join(save, 'main.ttw'), 'v2 broken')
    rmSync(join(save, 'Region'), { recursive: true })
    expect(await restore(ctx, s.id, m!.id)).toMatchObject({ success: true })
    expect(readFileSync(join(save, 'main.ttw'), 'utf-8')).toBe('v1')
    expect(readFileSync(join(save, 'Region', 'r.0.0.7rg'), 'utf-8')).toBe('region v1')
    const undo = snapshotList(ctx, s.id).find(x => x.undo)
    expect(undo).toBeTruthy()
    setServerHooks(id => id === s.id, async () => true)
    expect(await restore(ctx, s.id, m!.id)).toMatchObject({ success: false, message: expect.stringMatching(/Stop the server/) })
  })
})

describe('modlets', () => {
  it('installs every mod in a zip into its own folder, then off, on, remove and undo', async () => {
    const s = createServer(ctx, { name: 'One' })
    install(s.installDir)
    ensureConfig(ctx, s)
    const zip = join(root, 'pack.zip')
    writeFileSync(zip, makeZip([
      { name: 'Pack/Stacks/ModInfo.xml', data: modInfo('KN_Stacks') },
      { name: 'Pack/Stacks/Config/items.xml', data: '<configs/>' },
      { name: 'Pack/Guns/modinfo.xml', data: modInfo('KN_Guns') },
      { name: 'Pack/Guns/Guns.dll', data: 'MZ' },
      { name: 'Pack/Old/ModInfo.xml', data: '<ModInfo><Name value="Old"/></ModInfo>' },
      { name: '../evil/ModInfo.xml', data: modInfo('Evil') },
    ]))
    const look = inspectZip(zip)
    expect(look.found.map(f => f.info.name)).toEqual(['KN_Guns', 'KN_Stacks'].sort((a, b) => look.found.findIndex(f => f.info.name === a) - look.found.findIndex(f => f.info.name === b)))
    expect(look.skipped[0]).toMatch(/Pack\/Old: .*old format/)
    const r = await installMods(s.dataDir, { zip }, join(ctx.dataDir, 'undo'), 'test')
    expect(r.installed.map(i => i.folder).sort()).toEqual(['KN_Guns', 'KN_Stacks'])
    expect(existsSync(join(s.dataDir, 'Mods', 'KN_Guns', 'ModInfo.xml'))).toBe(true)
    expect(existsSync(join(root, 'evil'))).toBe(false)
    const mods = serverMods(s)
    expect(mods.map(m => [m.folder, m.verdict.playersNeedIt, m.verdict.needsEacOff])).toEqual([['KN_Guns', true, true], ['KN_Stacks', false, false]])
    expect(modProblemsFor(ctx, s).map(p => p.id)).toEqual(['eac-dll-mods'])
    setConfigValues(ctx, s, { EACEnabled: 'false' })
    expect(modProblemsFor(ctx, s)).toEqual([])
    await setModEnabled(s.dataDir, 'KN_Guns', false, join(ctx.dataDir, 'undo'))
    expect(existsSync(join(s.dataDir, 'Mods.disabled-by-kestrels-nest', 'KN_Guns'))).toBe(true)
    expect(listModsIn(s.dataDir).find(m => m.folder === 'KN_Guns')?.enabled).toBe(false)
    await setModEnabled(s.dataDir, 'KN_Guns', true, join(ctx.dataDir, 'undo'))
    const undoId = await removeMod(s.dataDir, 'KN_Stacks', join(ctx.dataDir, 'undo'))
    expect(existsSync(join(s.dataDir, 'Mods', 'KN_Stacks'))).toBe(false)
    await undoLatestPlan(join(ctx.dataDir, 'undo'), undoId)
    expect(existsSync(join(s.dataDir, 'Mods', 'KN_Stacks', 'Config', 'items.xml'))).toBe(true)
    await expect(setModEnabled(s.dataDir, '../x', false, join(ctx.dataDir, 'undo'))).rejects.toThrow(/Pick a mod/)
  })
  it('installs from a folder, replacing an older copy', async () => {
    const s = createServer(ctx, { name: 'One' })
    const src = join(root, 'dl', 'MyMod')
    mkdirSync(join(src, 'Config'), { recursive: true })
    writeFileSync(join(src, 'ModInfo.xml'), modInfo('KN_Folder'))
    writeFileSync(join(src, 'Config', 'blocks.xml'), '<configs/>')
    await installMods(s.dataDir, { folder: src }, join(ctx.dataDir, 'undo'), 'a')
    writeFileSync(join(src, 'Config', 'blocks.xml'), '<configs v="2"/>')
    const r = await installMods(s.dataDir, { folder: src }, join(ctx.dataDir, 'undo'), 'b')
    expect(r.installed[0]).toMatchObject({ folder: 'KN_Folder', replaced: true })
    expect(readFileSync(join(s.dataDir, 'Mods', 'KN_Folder', 'Config', 'blocks.xml'), 'utf-8')).toBe('<configs v="2"/>')
  })
  it('knows where the player\'s own game keeps mods on each system', () => {
    expect(clientUserDir({ os: 'win32' } as CoreContext, { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' })).toBe(join('C:\\Users\\a\\AppData\\Roaming', '7DaysToDie'))
    expect(clientUserDir({ os: 'linux' } as CoreContext, { HOME: '/home/a' })).toBe(join('/home/a', '.local', 'share', '7DaysToDie'))
    expect(clientUserDir({ os: 'darwin' } as CoreContext, {})).toBeNull()
  })
})

describe('configs, share codes and the core hooks', () => {
  it('checks rules between fields and keeps the server name in step', async () => {
    const s = createServer(ctx, { name: 'One' })
    install(s.installDir)
    const p = sevenDaysConfigs(() => false)
    expect(await p.resolve('serverconfig', s.id, ctx)).toBe(configPathOf(s))
    expect(await p.check!('serverconfig', s.id, { GameName: 'a/b' }, ctx)).toHaveProperty('GameName')
    expect(await p.check!('serverconfig', s.id, { ServerName: 'Fine' }, ctx)).toEqual({})
    await p.afterWrite!('serverconfig', s.id, { ServerName: 'Renamed here' }, ctx)
    expect(getServer(ctx, s.id).name).toBe('Renamed here')
  })
  it('shares the mods players need and never the passwords; a friend gets them listed', async () => {
    const s = createServer(ctx, { name: 'One' })
    install(s.installDir)
    ensureConfig(ctx, s, { ServerPassword: 'joinpw' })
    updateServer(ctx, s.id, { remoteAdmin: true })
    ensureConfig(ctx, getServer(ctx, s.id))
    const src = join(root, 'dl', 'Guns')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'ModInfo.xml'), modInfo('KN_Guns', '\n  <Author value="Me"/>\n  <Website value="https://example.com/g"/>'))
    writeFileSync(join(src, 'Guns.dll'), 'MZ')
    await installMods(s.dataDir, { folder: src }, join(ctx.dataDir, 'undo'), 'a')
    const b = await exportBundle(ctx, { profileId: s.id, address: '203.0.113.7' })
    const text = JSON.stringify(b)
    expect(text).not.toContain('joinpw')
    expect(text).not.toContain(ctx.secrets!.get(`server/${s.id}/telnet`)!)
    expect(b.mods).toEqual([{ source: 'custom', id: 'KN_Guns', side: 'both', name: 'KN_Guns mod', version: '1.0' }])
    const withPw = await exportBundle(ctx, { profileId: s.id, address: '203.0.113.7', includePassword: true })
    expect(withPw.server?.password).toBe('joinpw')
    const decoded = await decodeShareCode(await encodeShareCode(b))
    expect(decoded.ok).toBe(true)
    const friendCtx = { ...ctx, dataDir: join(root, 'friend') } as CoreContext
    const r = await importBundle(friendCtx, decoded.ok ? decoded.bundle : b)
    expect(r.message).toMatch(/Install the mod it needs/)
    expect(loadSettings(friendCtx).friends[0]).toMatchObject({ address: '203.0.113.7', port: 26900, mods: [{ id: 'KN_Guns', name: 'KN_Guns mod', author: 'Me', website: 'https://example.com/g' }] })
  })
  it('opens only the game ports in the firewall and scrubs passwords from diagnostics', async () => {
    const s = createServer(ctx, { name: 'One' })
    install(s.installDir)
    ensureConfig(ctx, s, { ServerPassword: 'joinpw' })
    const fw = sevenDaysMain.firewallEntries!(ctx)
    if (OS === 'win32') expect(fw).toEqual([{ program: join(s.installDir, '7DaysToDieServer.exe'), ports: [26900, 26901, 26902, 26903], tcpPorts: [26900] }])
    else expect(fw).toEqual([])
    const d = await sevenDaysMain.diagnostics!(ctx)
    expect(d.secrets).toContain('joinpw')
    expect(d.lines.join('\n')).not.toContain('joinpw')
    expect(sevenDaysMain.allowedFolders!(ctx).config).toEqual([s.dataDir])
  })
})
