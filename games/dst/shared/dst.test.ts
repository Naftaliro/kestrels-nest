import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { parseIni } from '../../../shared/config/formats/ini'
import { schemaProblems } from '../../../shared/config/schema'
import { newClusterIni, newServerIni, managedClusterValues, managedServerValues, applyManaged, nextPorts, portProblems, clusterFacts, clusterIssues, CLUSTER_SCHEMA, SERVER_INI_SCHEMA } from './cluster'
import { DEFAULT_PORTS } from './constants'
import { worldgenOverride, readWorldgenOverride, settingValue, PLAYSTYLES, WORLD_SETTINGS } from './worldgen'
import { parseShardLine, newShardState, MASTER_READY, CAVES_READY, CRASH_PATTERNS } from './logParser'
import { newServer, normalizeServer, applyEdit, serverPorts, portClash, isServerId } from './storedServer'
import { shardLaunch, clusterDir, shardsOf } from './launch'
import { snapshotPaths } from './saves'
import { buildShareBundle, friendView, previewLines, connectCommand } from './share'
import { cleanToken, tokenProblem, looksLikeKleiToken, maskToken } from './token'
import { readLua } from './luaData'
import { DST_SERVER_TEMPLATE } from './serverTemplate'
import { checkServerInstall } from '../../../shared/steam/serverTemplate'

const fixture = (n: string) => readFileSync(join(__dirname, 'fixtures', n), 'utf-8').split('\n').filter(Boolean)

describe('cluster.ini and server.ini', () => {
  it('a new server from plain choices', () => {
    const ini = newClusterIni({ name: 'Friday\nnight', password: 'pw', maxPlayers: 99, pvp: false, caves: true, access: 'internet' }, DEFAULT_PORTS, 'key123')
    const v = parseIni(ini).values
    expect(v['NETWORK.cluster_name']).toBe('Friday night')
    expect(v['GAMEPLAY.max_players']).toBe('64')
    expect(v['NETWORK.offline_cluster']).toBe('false')
    expect(v['MISC.console_enabled']).toBe('true')
    expect(v['SHARD.shard_enabled']).toBe('true')
    expect(v['SHARD.master_port']).toBe('10888')
    expect(v['SHARD.cluster_key']).toBe('key123')
    const home = parseIni(newClusterIni({ name: 'x', maxPlayers: 4, pvp: true, caves: false, access: 'home' }, DEFAULT_PORTS, 'k')).values
    expect([home['NETWORK.offline_cluster'], home['NETWORK.lan_only_cluster'], home['GAMEPLAY.pvp'], home['SHARD.shard_enabled']]).toEqual(['true', 'true', 'true', 'false'])
    const caves = parseIni(newServerIni('caves', DEFAULT_PORTS)).values
    expect(caves).toMatchObject({ 'NETWORK.server_port': '11000', 'SHARD.is_master': 'false', 'SHARD.name': 'Caves', 'STEAM.master_server_port': '27019', 'STEAM.authentication_port': '8769' })
    expect(parseIni(newServerIni('master', DEFAULT_PORTS)).values['SHARD.is_master']).toBe('true')
  })

  it('managed values go back before a start; a person\'s own edits stay', () => {
    const ini = newClusterIni({ name: 'x', maxPlayers: 6, pvp: false, caves: true, access: 'internet' }, DEFAULT_PORTS, 'k').replace('max_players = 6', 'max_players = 12').replace('offline_cluster = false', 'offline_cluster = true')
    const r = applyManaged(ini, managedClusterValues({ access: 'internet', caves: true, ports: DEFAULT_PORTS, clusterKey: 'k' }))
    expect(r.changed).toEqual(['NETWORK.offline_cluster'])
    expect(parseIni(r.text).values['GAMEPLAY.max_players']).toBe('12')
    expect(applyManaged(r.text, managedClusterValues({ access: 'internet', caves: true, ports: DEFAULT_PORTS, clusterKey: 'k' })).changed).toEqual([])
    const s = applyManaged('', managedServerValues('master', DEFAULT_PORTS))
    expect(parseIni(s.text).values['NETWORK.server_port']).toBe('10999')
  })

  it('ports for more servers, within the home-network range, never ones other apps use', () => {
    const first = nextPorts([])
    expect(first).toEqual(DEFAULT_PORTS)
    const second = nextPorts([first])
    expect(second.master).toBe(11001)
    expect(second.shard).toBe(10889)
    expect(portProblems(second, 'home', true)).toEqual([])
    expect(portProblems({ ...first, master: 12000 }, 'home', true)[0]).toMatch(/home-network/)
    expect(portProblems({ ...first, caves: first.master }, 'internet', true)[0]).toMatch(/same/)
    expect(portProblems({ ...first, caves: first.master }, 'internet', false)).toEqual([])
    const many = Array.from({ length: 10 }, (_, k) => nextPorts([]) && { ...DEFAULT_PORTS, master: DEFAULT_PORTS.master + 2 * k, caves: DEFAULT_PORTS.caves + 2 * k, shard: DEFAULT_PORTS.shard + k, steamMaster: 1, steamCaves: 2, authMaster: 3, authCaves: 4 })
    expect(() => nextPorts(many)).toThrow(/taken/)
  })

  it('the forms are valid schemas; the cluster key is a masked secret; plain facts', () => {
    expect(schemaProblems(CLUSTER_SCHEMA)).toEqual([])
    expect(schemaProblems(SERVER_INI_SCHEMA)).toEqual([])
    expect(CLUSTER_SCHEMA.fields.find(f => f.key === 'SHARD.cluster_key')).toMatchObject({ secret: true, readOnly: true })
    const facts = clusterFacts('[GAMEPLAY]\nmax_players = 8\npvp = true\n[NETWORK]\ncluster_name = Hi\ncluster_password = x\n')
    expect(facts).toEqual({ name: 'Hi', hasPassword: true, maxPlayers: 8, pvp: true, gameMode: 'survival' })
    expect(clusterIssues({ 'NETWORK.cluster_name': ' ', 'NETWORK.tick_rate': 25 })).toEqual({ 'NETWORK.cluster_name': 'Give it a name.', 'NETWORK.tick_rate': expect.stringMatching(/60/) })
  })
})

describe('world settings', () => {
  it('writes the game\'s presets and only the changed settings; reads them back as plain choices', () => {
    const text = worldgenOverride('master', { playstyle: 'relaxed', settings: { world_size: 'huge', day: 'longday', bogus: 'x' } as Record<string, string> })
    const t = readLua(text)
    expect(t.skipped).toEqual([])
    const back = readWorldgenOverride(text)
    expect(back.choice).toEqual({ playstyle: 'relaxed', settings: { world_size: 'huge', day: 'longday' } })
    expect(back.preset).toBe('RELAXED')
    expect(text).toContain('worldgen_preset = "RELAXED"')
    // caves: the cave preset with the playstyle's rules and the size
    const caves = worldgenOverride('caves', { playstyle: 'relaxed', settings: { world_size: 'huge', day: 'longday' } })
    expect(caves).toContain('"DST_CAVE"')
    expect(caves).toContain('hunger = "nonlethal"')
    expect(caves).toContain('world_size = "huge"')
    expect(caves).not.toContain('longday')
  })

  it('a file the game rewrote (every setting listed) shows only what differs', () => {
    const gameWritten = `return {\n  override_enabled = true,\n  settings_preset = "SURVIVAL_TOGETHER",\n  worldgen_preset = "SURVIVAL_TOGETHER",\n  overrides = { day = "default", hounds = "often", world_size = "default", spawnmode = "fixed", unknown_new_thing = "x" },\n}`
    expect(readWorldgenOverride(gameWritten).choice).toEqual({ playstyle: 'survival', settings: { hounds: 'often' } })
    expect(readWorldgenOverride('').choice.playstyle).toBe('survival')
    expect(readWorldgenOverride('return {').problem).toBeTruthy()
  })

  it('every setting has its default among its choices; values follow the playstyle', () => {
    for (const w of WORLD_SETTINGS) expect(w.choices.map(c => c.value)).toContain(w.default)
    for (const p of PLAYSTYLES) for (const [k, v] of Object.entries(p.overrides)) { const w = WORLD_SETTINGS.find(x => x.key === k); if (w) expect(w.choices.map(c => c.value)).toContain(v) }
    expect(settingValue({ playstyle: 'relaxed', settings: {} }, 'hunger')).toBe('nonlethal')
    expect(settingValue({ playstyle: 'relaxed', settings: { hunger: 'default' } }, 'hunger')).toBe('default')
    expect(settingValue({ playstyle: 'survival', settings: {} }, 'hounds')).toBe('default')
  })
})

describe('the shards\' logs (real lines from the server, build 27075230)', () => {
  it('surface and caves are ready at the moment they really are', () => {
    const run = (file: string, shard: 'master' | 'caves') => {
      const st = newShardState()
      let readyAt = -1
      fixture(file).forEach((l, i) => { if (parseShardLine(l, shard, st).some(e => e.kind === 'ready') && readyAt < 0) readyAt = i })
      return { st, line: fixture(file)[readyAt] }
    }
    const m = run('master-with-caves.txt', 'master')
    expect(m.line).toMatch(/Telling Client our new session identifier/)
    expect(m.st.session).toMatch(/^[0-9A-F]{16}$/)
    const c = run('caves.txt', 'caves')
    expect(c.line).toMatch(/secondary shard LUA is now ready/)
    expect(c.st.linked).toBe(true)
    // the readyPattern the supervisor uses on raw lines agrees
    expect(fixture('master-with-caves.txt').findIndex(l => MASTER_READY.test(l))).toBeGreaterThan(0)
    expect(fixture('caves.txt').find(l => CAVES_READY.test(l))).toMatch(/LUA is now ready/)
    // the caves print the session line too, but that isn't their "ready"
    expect(CAVES_READY.test('[00:00:20]: Telling Client our new session identifier: 1')).toBe(false)
  })

  it('no token: a plain problem, and the hang is treated as a crash', () => {
    const st = newShardState()
    const events = fixture('master-no-token.txt').flatMap(l => parseShardLine(l, 'master', st))
    expect(events.some(e => e.kind === 'ready')).toBe(false)
    expect(events.find(e => e.kind === 'problem')).toMatchObject({ message: expect.stringMatching(/token/) })
    expect(fixture('master-no-token.txt').some(l => CRASH_PATTERNS.some(p => p.test(l)))).toBe(true)
  })

  it('players and saves come from the surface only', () => {
    const st = newShardState()
    const lines = ['[00:01:00]: Client authenticated: (KU_abc123) Wilson', '[00:01:01]: [Join Announcement] Wilson', '[00:02:00]: Serializing world: session/36DE/0000000002', '[00:03:00]: [Leave Announcement] Wilson']
    const ev = lines.flatMap(l => parseShardLine(l, 'master', st, 5))
    expect(ev).toEqual([{ kind: 'player-joined', name: 'Wilson', id: 'KU_abc123' }, { kind: 'saved' }, { kind: 'player-left', name: 'Wilson', id: 'KU_abc123' }])
    expect(st.lastSaveAt).toBe(5)
    expect(lines.flatMap(l => parseShardLine(l, 'caves', newShardState()))).toEqual([])
  })
})

describe('the stored server, launch and snapshots', () => {
  const s = newServer('s-0123456789', { name: 'Test', installDir: 'C:\\srv\\dst', dataRoot: 'C:\\data\\s-0123456789', caves: true, access: 'home', ports: DEFAULT_PORTS })

  it('keeps sane values and refuses bad edits', () => {
    expect(isServerId(s.id)).toBe(true)
    expect(isServerId('../x')).toBe(false)
    const n = normalizeServer({ id: 's-0123456789', mods: [{ id: '123456' }, { id: '123456' }, { id: 'evil' }], ports: { master: 'x' }, world: { playstyle: 'nope' } })
    expect(n.mods.map(m => m.id)).toEqual(['123456'])
    expect(n.ports.master).toBe(10999)
    expect(n.world.playstyle).toBe('survival')
    expect(applyEdit(s, { caves: false }).caves).toBe(false)
    expect(() => applyEdit(s, { ports: { master: 20000 } })).toThrow(/home-network/)
    expect(serverPorts(s).map(p => p.port)).toEqual([10999, 11000, 27018, 10888, 27019])
    expect(portClash(s, [{ ...s, id: 's-1', name: 'Other' }])).toMatch(/Other/)
  })

  it('launches each shard from bin64 with the app\'s folders; Klei\'s stop command on stdin', () => {
    const l = shardLaunch('win32', s, 'caves', 4242)
    expect(l.exe).toBe('C:\\srv\\dst\\bin64\\dontstarve_dedicated_server_nullrenderer_x64.exe')
    expect(l.cwd).toBe('C:\\srv\\dst\\bin64')
    expect(l.args).toEqual(['-persistent_storage_root', 'C:\\data\\s-0123456789', '-conf_dir', 'DoNotStarveTogether', '-cluster', 's-0123456789', '-shard', 'Caves', '-monitor_parent_process', '4242'])
    expect(l.stop).toMatchObject({ method: 'stdin', command: 'c_shutdown(true)' })
    const lin = shardLaunch('linux', { ...s, installDir: '/srv/dst', dataRoot: '/d', localOnly: true }, 'master', 1)
    expect(lin.exe).toBe('/srv/dst/bin64/dontstarve_dedicated_server_nullrenderer_x64')
    expect(lin.args.slice(-2)).toEqual(['-bind_ip', '127.0.0.1'])
    expect(shardsOf({ caves: false })).toEqual(['master'])
    expect(clusterDir('linux', { dataRoot: '/d/', id: 's-1' })).toBe('/d/DoNotStarveTogether/s-1')
  })

  it('snapshots hold the worlds and settings, never the token or logs', () => {
    const paths = snapshotPaths('linux', { dataRoot: '/d', id: 's-1' })
    expect(paths).toContain('/d/DoNotStarveTogether/s-1/cluster.ini')
    expect(paths).toContain('/d/DoNotStarveTogether/s-1/Caves/save')
    expect(paths.some(p => /token|log/.test(p))).toBe(false)
  })

  it('the server template checks the install', () => {
    expect(DST_SERVER_TEMPLATE.appId).toBe(343050)
    const present = new Set(['bin64/dontstarve_dedicated_server_nullrenderer_x64', 'data/databundles/scripts.zip', 'mods/dedicated_server_mods_setup.lua'])
    expect(checkServerInstall(DST_SERVER_TEMPLATE, 'linux', '/s', { exists: p => present.has(p.slice(3)), readText: () => undefined })).toMatchObject({ ok: true })
  })
})

describe('share codes and the token', () => {
  it('friends see which mods arrive by themselves and which to get; never a secret', () => {
    const b = buildShareBundle({
      title: 'Friday', address: '203.0.113.5', port: 10999, playstyle: 'relaxed', caves: true, pvp: false, maxPlayers: 6, home: false,
      serverMods: [{ id: '374550642', name: 'Stacks', side: 'all', enabled: true }, { id: '356930882', name: 'Tents', side: 'server', enabled: true }, { id: '111111', side: 'all', enabled: false }],
      clientMods: [{ id: '378160973', name: 'Global Positions' }],
    })
    const v = friendView(b)
    expect(v.automatic.map(m => m.id)).toEqual(['374550642'])
    expect(v.serverOnly.map(m => m.id)).toEqual(['356930882'])
    expect(v.toGet.map(m => m.id)).toEqual(['378160973'])
    expect(v.hasPassword).toBe(false)
    expect(JSON.stringify(b)).not.toMatch(/cluster_key|token/i)
    expect(previewLines(b).join('\n')).toMatch(/get yourself/)
    expect(connectCommand('203.0.113.5', 10999, 'a"b')).toBe('c_connect("203.0.113.5", 10999, "a\\"b")')
  })

  it('a pasted token is cleaned of invisible characters', () => {
    const t = cleanToken(' pds-g^KU_abcDEF12^abcdefghijklmnopqrstuvwx=\u200b\r\n')
    expect(t).toBe('pds-g^KU_abcDEF12^abcdefghijklmnopqrstuvwx=')
    expect(tokenProblem(t)).toBeNull()
    expect(looksLikeKleiToken(t)).toBe(true)
    expect(maskToken(t)).toBe('pds-g^…vwx=')
    expect(tokenProblem('')).toMatch(/Paste/)
    expect(tokenProblem('https://accounts.klei.com/account/game/servers')).toMatch(/web address/)
    expect(tokenProblem('short')).toMatch(/short/)
  })
})
