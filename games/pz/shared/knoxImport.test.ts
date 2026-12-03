import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  knoxDataCandidates, knoxDefaultSteamcmdDir, knoxProfileToHub, planImport, offerSummary, planCounts, mergeRecord, emptyRecord,
  parseRecord, settingsToRevert, humanSize, type KnoxSnapshot, type HubState,
} from './knoxImport'

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'knox', name), 'utf-8').split('%KNOX_SERVER%').join('C:\\\\PZServer').split('%KNOX_TOOLS%').join('C:\\\\Tools\\\\steamcmd').split('%KNOX_SERVER_LC%').join('c:\\\\pzserver'))
const ENV = { USERPROFILE: 'C:\\Users\\Me', APPDATA: 'C:\\Users\\Me\\AppData\\Roaming' }

function snapshot(over: Partial<KnoxSnapshot> = {}): KnoxSnapshot {
  return {
    dir: 'C:\\Users\\Me\\AppData\\Roaming\\pz-server-manager', settings: fixture('settings.json'), profiles: fixture('profiles.json'), unreadable: [],
    playServers: fixture('play-servers.json'), gameBuilds: fixture('game-builds.json'),
    servers: [{ id: '6f1c2a4e-1b7d-4c55-9a7e-2f0d3c9b8a11', dataDir: 'C:\\Users\\Me\\Zomboid\\Knox servers\\Cozy_Friends', dataExists: true, worldExists: true, backups: 14, unreadableBackups: 1, backupBytes: 3 * 1024 ** 3 }],
    steamcmdDir: 'C:\\Tools\\steamcmd', steamcmdFound: true, ...over,
  }
}

const hub = (over: Partial<HubState> = {}): HubState => ({
  profiles: [], pzSettings: {}, core: { steamcmdDir: 'C:\\GameHub\\steamcmd', steamcmdFound: false, playitEnabled: false }, playServers: [], gameBuilds: {}, ...over,
})

describe("where Knox's files are", () => {
  it('Windows: %APPDATA% (from the environment), package name first', () => {
    expect(knoxDataCandidates('windows', ENV)).toEqual(['C:\\Users\\Me\\AppData\\Roaming\\pz-server-manager', 'C:\\Users\\Me\\AppData\\Roaming\\Knox Launcher'])
    expect(knoxDataCandidates('windows', { USERPROFILE: 'D:\\U' })[0]).toBe('D:\\U\\AppData\\Roaming\\pz-server-manager')
    expect(knoxDataCandidates('windows', {})).toEqual([])
  })
  it('Linux: XDG_CONFIG_HOME or ~/.config', () => {
    expect(knoxDataCandidates('linux', { HOME: '/home/me' })[0]).toBe('/home/me/.config/pz-server-manager')
    expect(knoxDataCandidates('linux', { HOME: '/home/me', XDG_CONFIG_HOME: '/cfg' })[1]).toBe('/cfg/Knox Launcher')
    expect(knoxDefaultSteamcmdDir('linux', { HOME: '/home/me' })).toBe('/home/me/.local/share/knox-launcher/steamcmd')
    expect(knoxDefaultSteamcmdDir('windows', ENV)).toBe('C:\\PZServerManager\\steamcmd')
  })
})

describe("a Knox server in GameHub's format", () => {
  const [cozy, old, future] = fixture('profiles.json')
  it("runs Knox's load-time fixes on the copy and takes Discord out", () => {
    const r = knoxProfileToHub(cozy)
    if ('error' in r) throw new Error(r.error)
    expect(r.profile.mods).toHaveLength(3)
    expect(r.webhook).toMatch(/^https:\/\/discord\.com\/api\/webhooks\//)
    expect(r.playerEvents).toBe(true)
    expect(r.startedWithApp).toBe(true)
    expect(r.profile.startWithApp).toBe(false)
    expect('discordWebhook' in r.profile).toBe(false)
    // the input isn't changed
    expect(cozy.discordWebhook).toBeTruthy()
  })
  it('migrates old sandbox values (version 1) and locks the server name', () => {
    const r = knoxProfileToHub(old)
    if ('error' in r) throw new Error(r.error)
    expect(r.profile.serverName).toBe('Old_Muldraugh')
    expect(r.profile.sandboxSettingsVersion).toBe(2)
    expect(r.profile.sandboxSettings).toEqual({ DayLength: 2, ZombieConfig: { Strength: 1 } })
  })
  it('leaves a newer format alone, and junk', () => {
    expect(knoxProfileToHub(future)).toMatchObject({ error: expect.stringMatching(/newer Knox/) })
    expect(knoxProfileToHub({ id: '../x', name: 'a' })).toHaveProperty('error')
    expect(knoxProfileToHub(null)).toHaveProperty('error')
  })
})

describe('the plan', () => {
  it('lists what comes over, what stays and why', () => {
    const plan = planImport(snapshot(), hub(), { os: 'windows', env: ENV })
    const by = (k: string) => plan.items.find(i => i.key === k)
    expect(plan.profiles.map(p => p.name)).toEqual(['Cozy Friends', 'Old Muldraugh'])
    expect(by('backups:6f1c2a4e-1b7d-4c55-9a7e-2f0d3c9b8a11')?.detail).toMatch(/^14 backups \(3\.0 GB\) stay where they are.*1 backup made by a newer Knox/)
    expect(by('tools')).toMatchObject({ status: 'add' })
    expect(by('firewall')).toMatchObject({ status: 'stays' })
    expect(by('autostart')?.detail).toMatch(/Cozy Friends keeps starting with Knox/)
    expect(by('friends')?.detail).toMatch(/1 server you joined with Knox.*1 couldn't be read/)
    expect(plan.core.map(c => c.key).sort()).toEqual(['hidePublicIp', 'playitEnabled', 'steamApiKey', 'steamcmdDir'])
    expect(plan.discord).toHaveLength(1)
    expect(Object.keys(plan.gameBuilds)).toEqual(['26486687', '27000001'])
    expect(offerSummary(plan.items)).toBe("2 servers, 14 backups, settings, Discord alerts and friends' servers")
    expect(planCounts(plan.items).add).toBeGreaterThan(4)
    // nothing secret in what the window is shown
    expect(JSON.stringify(plan.items)).not.toMatch(/abcdefghijklmnop|0123456789ABCDEF|pw-for-dave/)
  })

  it("SteamCMD: GameHub's own copy wins, Knox's is only referenced when there's none", () => {
    expect(planImport(snapshot(), hub({ core: { steamcmdDir: 'C:\\GameHub\\steamcmd', steamcmdFound: true, playitEnabled: false } }), { os: 'windows', env: ENV }).items.find(i => i.key === 'tools')?.status).toBe('stays')
    expect(planImport(snapshot(), hub({ core: { steamcmdDir: 'c:\\tools\\steamcmd\\', steamcmdFound: true, playitEnabled: false } }), { os: 'windows', env: ENV }).items.find(i => i.key === 'tools')?.status).toBe('already')
  })

  it('a bad Discord link stays behind, with what to do', () => {
    const profiles = fixture('profiles.json')
    profiles[0].discordWebhook = 'https://evil.example.com/api/webhooks/1/x'
    const plan = planImport(snapshot({ profiles }), hub(), { os: 'windows', env: ENV })
    expect(plan.discord).toHaveLength(0)
    expect(plan.items.find(i => i.area === 'discord')).toMatchObject({ status: 'skip', detail: expect.stringMatching(/Settings > Alerts/) })
  })

  it("same server already in GameHub: by id, or by name and world", () => {
    const already = hub({ profiles: [{ id: 'other', name: 'Old one', serverName: 'old_muldraugh', worldSavePath: '%USERPROFILE%\\Zomboid' }, { id: '6f1c2a4e-1b7d-4c55-9a7e-2f0d3c9b8a11', name: 'Cozy Friends' }] })
    const plan = planImport(snapshot(), already, { os: 'windows', env: ENV })
    expect(plan.profiles).toHaveLength(0)
    expect(plan.items.filter(i => i.area === 'server').map(i => i.status)).toEqual(['already', 'already', 'skip'])
    expect(offerSummary(plan.items)).toBe("settings and friends' servers")
  })

  it("a setting the app only filled in with its default counts as not set; one the user picked stays", () => {
    const byDefault = planImport(snapshot(), hub({ pzSettings: { serverInstallPath: 'C:\\PZServer', setupComplete: true }, pzDefaults: { serverInstallPath: 'C:\\PZServer' } }), { os: 'windows', env: ENV })
    expect(byDefault.pzSettings.find(c => c.key === 'serverInstallPath')).toBeUndefined()
    const knoxElsewhere = fixture('settings.json')
    knoxElsewhere.serverInstallPath = 'E:\\Servers\\PZ'
    const taken = planImport(snapshot({ settings: knoxElsewhere }), hub({ pzSettings: { serverInstallPath: 'C:\\PZServer' }, pzDefaults: { serverInstallPath: 'C:\\PZServer' } }), { os: 'windows', env: ENV })
    expect(taken.pzSettings.find(c => c.key === 'serverInstallPath')).toEqual({ key: 'serverInstallPath', before: 'C:\\PZServer', after: 'E:\\Servers\\PZ' })
    const picked = planImport(snapshot({ settings: knoxElsewhere }), hub({ pzSettings: { serverInstallPath: 'D:\\Mine' }, pzDefaults: { serverInstallPath: 'C:\\PZServer' } }), { os: 'windows', env: ENV })
    expect(picked.pzSettings.find(c => c.key === 'serverInstallPath')).toBeUndefined()
  })

  it('an empty Knox (settings only) still offers the settings', () => {
    const plan = planImport(snapshot({ profiles: null, playServers: null, gameBuilds: null, servers: [], steamcmdFound: false }), hub(), { os: 'linux', env: { HOME: '/home/me' } })
    expect(plan.items.find(i => i.key === 'settings')?.status).toBe('add')
    expect(plan.items.some(i => i.area === 'firewall')).toBe(false)
  })
})

describe('the record for undo', () => {
  it("keeps the first 'before' across runs and adds ids once", () => {
    const a = mergeRecord(null, { profileIds: ['p1'], friendIds: [], gameBuildKeys: [], pzSettings: [{ key: 'role', before: undefined, after: 'host' }], core: [], webhookTargetIds: ['w1'] }, 'K', '2026-12-01T00:00:00Z')
    const b = mergeRecord(a, { profileIds: ['p1', 'p2'], friendIds: ['f'], gameBuildKeys: [], pzSettings: [{ key: 'role', before: 'host', after: 'player' }], core: [], webhookTargetIds: [] }, 'K', '2026-12-02T00:00:00Z')
    expect(b.profileIds).toEqual(['p1', 'p2'])
    expect(b.pzSettings).toEqual([{ key: 'role', before: undefined, after: 'player' }])
    expect(b.at).toBe('2026-12-01T00:00:00Z')
    expect(b.lastAt).toBe('2026-12-02T00:00:00Z')
    expect(parseRecord(JSON.parse(JSON.stringify(b)))).toMatchObject({ profileIds: ['p1', 'p2'], friendIds: ['f'] })
    expect(parseRecord({ ...emptyRecord('K', 'x'), version: 99 })).toBeNull()
  })

  it('puts a setting back only if nobody changed it since', () => {
    const r = settingsToRevert([{ key: 'role', before: undefined, after: 'host' }, { key: 'buildVersion', before: 'b41', after: 'b42' }], { role: 'player', buildVersion: 'b42' })
    expect(r.revert.map(c => c.key)).toEqual(['buildVersion'])
    expect(r.kept).toEqual(['host or player'])
  })

  it('sizes in plain words', () => {
    expect(humanSize(0)).toBe('0 KB')
    expect(humanSize(5 * 1024 ** 2)).toBe('5 MB')
    expect(humanSize(1.5 * 1024 ** 3)).toBe('1.5 GB')
  })
})
