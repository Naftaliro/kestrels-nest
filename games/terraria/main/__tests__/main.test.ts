import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createHash } from 'crypto'
import { deflateRawSync } from 'zlib'
import type { CoreContext } from '../../../../shared/games/types'
import { createServer, getServer, listServers, patchServer } from '../store'
import { launchFor, prepare, checksFor, worldHeaderOf, terrariaServer, setIcuCheck, hasIcu } from '../server'
import { planNewWorld, snapshotPaths, worldsIn, importWorld, takeSnapshot, snapshotList, restore, type WorldSource } from '../saves'
import { installVanilla, installTml, installState, type InstallDeps } from '../install'
import { readWorkshopItem, serverModState, addWorkshopMods, setModEnabled, removeMod, workshopIdsFrom, setClientEnabled, restoreClientEnabled, listClientBackups } from '../mods'
import { layoutOf } from '../../shared/storedServer'
import { workRunning } from '../../../../core/main/mods/modWork'
import { crc32 } from '../../shared/unzip'
import { PROBLEM } from '../../shared/preStart'
import { AUTOTRASH_TMOD, VANILLA_1462_WLD, TML_1449_WLD, bytesOf } from '../../shared/fixtures/bytes'

const tmp = mkdtempSync(join(tmpdir(), 'gh-terraria-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))
let n = 0
// These tests use the real file system, so Windows layouts (backslash paths) only line up on Windows.
// Tests that aren't about Windows run with the host's own layout; Windows-only ones skip elsewhere.
const HOST = process.platform === 'win32' ? 'win32' as const : 'linux' as const
const winOnly = it.skipIf(process.platform !== 'win32')
function ctxFor(os: 'win32' | 'linux' = 'win32'): CoreContext {
  const d = join(tmp, `c${n++}`)
  mkdirSync(d, { recursive: true })
  return { os, dataDir: join(d, 'data'), steamcmdDir: join(d, 'steamcmd'), log: { info: () => {}, warn: () => {}, error: () => {} } }
}

function makeZip(files: Array<{ name: string; data: Uint8Array | string }>): Uint8Array {
  const parts: Buffer[] = []; const central: Buffer[] = []; let offset = 0
  for (const f of files) {
    const data = typeof f.data === 'string' ? Buffer.from(f.data) : Buffer.from(f.data)
    const body = deflateRawSync(data)
    const name = Buffer.from(f.name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16)
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42)
    parts.push(local, name, body); central.push(c, name); offset += 30 + name.length + body.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...parts, cd, end]))
}

function fakeHttp(routes: Record<string, Uint8Array | string | object>): InstallDeps['http'] {
  return async (url) => {
    const v = routes[url]
    if (v === undefined) return { status: 404, headers: {}, body: new Uint8Array(), url }
    const body = v instanceof Uint8Array ? v : new Uint8Array(Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)))
    return { status: 200, headers: {}, body, url }
  }
}

describe('a new server and its first start', () => {
  it('passes the new world on the command line, keeps the managed keys out of serverconfig.txt', () => {
    const ctx = ctxFor(HOST)
    let s = createServer(ctx, { name: 'T', installDir: join(tmp, 'srv1'), extraArgs: ['-ip', '127.0.0.1'] })
    s = planNewWorld(ctx, s, { name: 'Our World', size: 'large', difficulty: 'master', evil: 'corruption', seed: '42' })
    expect(s.worldFile).toBe('Our_World.wld')
    expect(s.newWorld?.seedCode).toBe('3.3.1.42')
    const l = layoutOf(HOST, s)
    expect(readFileSync(l.configFile, 'utf-8')).toMatch(/^difficulty=2$/m)
    writeFileSync(l.configFile, `${readFileSync(l.configFile, 'utf-8')}port=9999\nworld=C:\\elsewhere.wld\nmotd=hi\n`)
    prepare(ctx, s)
    const cfg = readFileSync(l.configFile, 'utf-8')
    expect(cfg).not.toMatch(/^port=/m)
    expect(cfg).not.toMatch(/^world=/m)
    expect(cfg).toMatch(/^motd=hi$/m)
    const spec = launchFor(ctx, s)
    expect(spec.args).toEqual(expect.arrayContaining(['-autocreate', '3', '-worldname', 'Our World', '-seed', '3.3.1.42', '-noupnp', '-language', 'en-US', '-ip', '127.0.0.1']))
    expect(spec.detachable).toBe(false)
    // once the world exists it's loaded, not made
    writeFileSync(l.worldPath, bytesOf(VANILLA_1462_WLD))
    expect(launchFor(ctx, s).args).not.toContain('-autocreate')
    // a second new world gets its own file name
    expect(planNewWorld(ctx, s, { name: 'Our World', size: 'small', difficulty: 'classic', evil: 'random' }).worldFile).toBe('Our_World_2.wld')
  })
  it('checks: not installed, a 1.4.5+ world on tModLoader', () => {
    const ctx = ctxFor()
    const s = createServer(ctx, { variant: 'tmodloader', installDir: join(tmp, 'srv2'), worldFile: 'A.wld' })
    const l = layoutOf('win32', s)
    mkdirSync(l.worldsDir, { recursive: true })
    writeFileSync(l.worldPath, bytesOf(VANILLA_1462_WLD))
    expect(checksFor(ctx, s, () => false).map(p => p.id)).toEqual([PROBLEM.notInstalled, PROBLEM.worldTooNew])
    expect(worldHeaderOf(l.worldPath)?.version).toBe(329)
  })
  it('Linux tModLoader without ICU: the check, our fix (invariant mode) and its undo', async () => {
    const ctx = ctxFor('linux')
    const s = createServer(ctx, { variant: 'tmodloader', installDir: join(tmp, 'srv-icu'), worldFile: 'A.wld' })
    const l = layoutOf('linux', s)
    for (const f of ['tModLoader.dll', 'tModLoader.runtimeconfig.json', 'dotnet/dotnet']) { mkdirSync(join(l.programDir, f, '..'), { recursive: true }); writeFileSync(join(l.programDir, f), 'x') }
    mkdirSync(l.worldsDir, { recursive: true })
    writeFileSync(l.worldPath, bytesOf(TML_1449_WLD))
    const provider = terrariaServer(() => false, () => ctx)
    const p = { id: s.id, name: s.name, installDir: s.installDir, port: s.port, variant: s.variant, ports: [] }
    try {
      setIcuCheck(() => false)
      const probs = await provider.preStart!.check(p, ctx)
      expect(probs.map(x => x.id)).toEqual([PROBLEM.needsIcu])
      expect(launchFor(ctx, s).env?.DOTNET_SYSTEM_GLOBALIZATION_INVARIANT).toBeUndefined()
      const fx = await provider.preStart!.fix(p, PROBLEM.needsIcu, ctx)
      expect(fx).toMatchObject({ success: true, undo: { problemId: PROBLEM.needsIcu } })
      expect(getServer(ctx, s.id).noIcu).toBe(true)
      expect(launchFor(ctx, getServer(ctx, s.id)).env).toMatchObject({ DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1', DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY: '0' })
      expect(await provider.preStart!.check(p, ctx)).toEqual([])
      await provider.preStart!.undo(p, { id: 'u1', at: '', ...fx.undo! }, ctx)
      expect(getServer(ctx, s.id).noIcu).toBeUndefined()
      // a vanilla server never needs it, and with ICU there the check stays quiet
      setIcuCheck(() => true)
      expect(await provider.preStart!.check(p, ctx)).toEqual([])
    } finally {
      setIcuCheck(null)
    }
  })
  it('finds ICU in the library folders; never claims it missing when it cannot see them', () => {
    const fs = (tree: Record<string, string[]>) => (d: string) => tree[d] || []
    expect(hasIcu({}, fs({ '/usr/lib/x86_64-linux-gnu': ['libc.so.6', 'libicuuc.so.78', 'libicuuc.so.78.1'] }))).toBe(true)
    expect(hasIcu({}, fs({ '/usr/lib64': ['libc.so.6', 'libicuuc.so.74.2'] }))).toBe(true)
    expect(hasIcu({}, fs({ '/usr/lib/x86_64-linux-gnu': ['libc.so.6', 'libm.so.6'] }))).toBe(false)
    expect(hasIcu({ LD_LIBRARY_PATH: '/opt/icu/lib' }, fs({ '/usr/lib/x86_64-linux-gnu': ['libc.so.6'], '/opt/icu/lib': ['libicuuc.so.72'] }))).toBe(true)
    expect(hasIcu({ DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' }, fs({ '/usr/lib/x86_64-linux-gnu': ['libc.so.6'] }))).toBe(true)
    // NixOS and the like: no libc in the usual places, so no claim
    expect(hasIcu({}, fs({}))).toBe(true)
  })
  it('gives each new server a free port', () => {
    const ctx = ctxFor()
    createServer(ctx, { installDir: join(tmp, 'p1') })
    expect(createServer(ctx, { installDir: join(tmp, 'p2') }).port).toBe(7778)
    expect(listServers(ctx)).toHaveLength(2)
  })
})

describe('installing', () => {
  winOnly('vanilla: the newest zip from the list, the folder for this OS, the portable build too', async () => {
    const ctx = ctxFor()
    const s = createServer(ctx, { installDir: join(tmp, 'iv') })
    const zip = makeZip([
      { name: '1462/Windows/TerrariaServer.exe', data: 'win' }, { name: '1462/Windows/serverconfig.txt', data: 'x' },
      { name: '1462/Linux/TerrariaServer.exe', data: 'fna' }, { name: '1462/Linux/FNA.dll', data: 'fna' }, { name: '1462/Linux/TerrariaServer.bin.x86_64', data: 'elf' },
    ])
    const deps: InstallDeps = { userAgent: 't', untar: async () => {}, http: fakeHttp({
      'https://terraria.org/api/get/dedicated-servers-names': ['terraria-server-1449.zip', 'terraria-server-1462.zip'],
      'https://terraria.org/api/download/pc-dedicated-server/terraria-server-1462.zip': zip,
    }) }
    const r = await installVanilla('win32', s, deps, () => {})
    expect(r).toMatchObject({ success: true, version: '1.4.6.2' })
    const l = layoutOf('win32', s)
    expect(readFileSync(join(l.programDir, 'TerrariaServer.exe'), 'utf-8')).toBe('win')
    expect(readFileSync(join(l.programDir, 'portable', 'TerrariaServer.exe'), 'utf-8')).toBe('fna')
    expect(existsSync(join(l.programDir, 'TerrariaServer.bin.x86_64'))).toBe(false)
    expect(installState('win32', s)).toMatchObject({ installed: true, record: { code: '1462', portable: true } })
    expect((await installVanilla('win32', s, deps, () => {})).upToDate).toBe(true)
  })
  winOnly("tModLoader: GitHub's sha256 is checked, the .NET runtime it asks for comes along", async () => {
    const ctx = ctxFor()
    const s = createServer(ctx, { variant: 'tmodloader', installDir: join(tmp, 'it') })
    const zip = makeZip([{ name: 'tModLoader.dll', data: 'dll' }, { name: 'tModLoader.runtimeconfig.json', data: '{"runtimeOptions":{"framework":{"name":"Microsoft.NETCore.App","version":"8.0.0"}}}' }])
    const dotnet = makeZip([{ name: 'dotnet.exe', data: 'host' }, { name: 'shared/Microsoft.NETCore.App/8.0.0/System.Private.CoreLib.dll', data: 'core' }])
    const sha = (b: Uint8Array, a: string) => createHash(a).update(b).digest('hex')
    const release = (digest: string) => [{ tag_name: 'v2026.10.3.1', name: '1.4.4-refs/heads/stable Version Update: v2026.10.3.1', prerelease: false, assets: [{ name: 'tModLoader.zip', browser_download_url: 'https://github.com/tModLoader/tModLoader/releases/download/v2026.10.3.1/tModLoader.zip', digest: `sha256:${digest}` }] }]
    const routes = (digest: string) => fakeHttp({
      'https://api.github.com/repos/tModLoader/tModLoader/releases?per_page=20': release(digest),
      'https://github.com/tModLoader/tModLoader/releases/download/v2026.10.3.1/tModLoader.zip': zip,
      'https://builds.dotnet.microsoft.com/dotnet/release-metadata/8.0/releases.json': { releases: [{ runtime: { version: '8.0.0', files: [{ name: 'dotnet-runtime-win-x64.zip', rid: 'win-x64', url: 'https://builds.dotnet.microsoft.com/rt.zip', hash: sha(dotnet, 'sha512') }] } }] },
      'https://builds.dotnet.microsoft.com/rt.zip': dotnet,
    })
    const bad = await installTml('win32', s, { userAgent: 't', untar: async () => {}, http: routes('0'.repeat(64)) }, () => {}, join(tmp, 'scratch')).catch(e => e as Error)
    expect(String(bad)).toMatch(/checksum/)
    expect(installState('win32', s).installed).toBe(false)
    const r = await installTml('win32', s, { userAgent: 't', untar: async () => {}, http: routes(sha(zip, 'sha256')) }, () => {}, join(tmp, 'scratch'))
    expect(r).toMatchObject({ success: true, version: '2026.10.3.1' })
    expect(installState('win32', s)).toMatchObject({ installed: true, record: { source: 'github', dotnet: '8.0.0', code: 'v2026.10.3.1' } })
  })
})

describe('worlds and snapshots', () => {
  it('a modded world with its .twld: snapshot, import, restore', async () => {
    const ctx = ctxFor(HOST)
    const s = createServer(ctx, { variant: 'tmodloader', installDir: join(tmp, 'w1'), worldFile: 'Mod_Test.wld' })
    const src = join(tmp, 'client-worlds')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'Mod_Test.wld'), bytesOf(TML_1449_WLD))
    writeFileSync(join(src, 'Mod_Test.twld'), 'modded part')
    writeFileSync(join(src, 'New_One.wld'), bytesOf(VANILLA_1462_WLD))
    const sources: WorldSource[] = [{ from: 'tmodloader', label: 'x', dir: src }]
    expect(worldsIn(src, 'tmodloader').map(w => [w.file, !!w.tooNew, w.modded])).toEqual(expect.arrayContaining([['Mod_Test.wld', false, true], ['New_One.wld', true, false]]))
    expect((await importWorld(ctx, s, sources, 0, 'New_One.wld')).success).toBe(false)
    expect((await importWorld(ctx, s, sources, 0, '..\\x.wld')).success).toBe(false)
    // listed as running while it copies (closing asks first), and not once it's done
    const importing = importWorld(ctx, s, sources, 0, 'Mod_Test.wld')
    let seen = false
    for (let i = 0; i < 20 && !seen; i++) { seen = workRunning().some(w => w.kind === 'world'); await Promise.resolve() }
    const im = await importing
    expect(seen).toBe(true)
    expect(workRunning().some(w => w.kind === 'world')).toBe(false)
    expect(im).toMatchObject({ success: true, worldFile: 'Mod_Test.wld' })
    const l = layoutOf(HOST, getServer(ctx, s.id))
    expect(readFileSync(join(l.worldsDir, 'Mod_Test.twld'), 'utf-8')).toBe('modded part')
    expect(snapshotPaths(HOST, s).some(p => p.endsWith('Mod_Test.twld'))).toBe(true)
    const snap = await takeSnapshot(ctx, s.id, 'manual', { manual: true })
    expect(snap?.files).toBeGreaterThanOrEqual(2)
    // the backup names the world as the game does (its header), not only by file name
    const header = worldsIn(l.worldsDir, 'tmodloader').find(w => w.file === 'Mod_Test.wld')?.name
    expect(header).toBeTruthy()
    expect(snapshotList(ctx, s.id).find(m => m.id === snap!.id)?.extra).toMatchObject({ world: 'Mod_Test.wld', worldName: header })
    writeFileSync(join(l.worldsDir, 'Mod_Test.twld'), 'changed')
    const r = await restore(ctx, s.id, snap!.id)
    expect(r.success).toBe(true)
    expect(readFileSync(join(l.worldsDir, 'Mod_Test.twld'), 'utf-8')).toBe('modded part')
    expect(snapshotList(ctx, s.id).some(m => m.undo)).toBe(true)
  })
})

describe('mods', () => {
  it('a Workshop item: the version folder this tModLoader loads, the header, the side', () => {
    const d = join(tmp, 'ws', '2565540604')
    mkdirSync(join(d, '2026.7'), { recursive: true })
    mkdirSync(join(d, '2027.1'), { recursive: true })
    writeFileSync(join(d, '2026.7', 'AutoTrash.tmod'), bytesOf(AUTOTRASH_TMOD))
    writeFileSync(join(d, 'workshop.json'), '{"SteamEntryId":2565540604,"Tags":["Utilities","Both"]}')
    expect(readWorkshopItem(d, '2565540604', '2026.10.3.1')).toMatchObject({ name: 'AutoTrash', version: '0.8.1.1', side: 'both' })
    expect(readWorkshopItem(d, '2565540604', '2025.1.1.1')).toMatchObject({ tooNew: true })
    expect(workshopIdsFrom('https://steamcommunity.com/sharedfiles/filedetails/?id=2565540604 and 2687866031, 2565540604')).toEqual(['2565540604', '2687866031'])
  })
  it('adding through SteamCMD (a fake one), turning off and on, removing', async () => {
    const ctx = ctxFor()
    const s = createServer(ctx, { variant: 'tmodloader', installDir: join(tmp, 'm1') })
    const l = layoutOf('win32', s)
    const seen: string[][] = []
    const fake = async (args: string[]) => {
      seen.push(args)
      const d = join(l.workshopContent, '2565540604', '2026.7')
      mkdirSync(d, { recursive: true })
      writeFileSync(join(d, 'AutoTrash.tmod'), bytesOf(AUTOTRASH_TMOD))
      return 0
    }
    const r = await addWorkshopMods(ctx, s, ['2565540604', '999999999'], () => {}, fake)
    expect(seen[0]).toEqual(['+force_install_dir', l.workshopRoot, '+login', 'anonymous', '+workshop_download_item', '1281930', '2565540604', '+workshop_download_item', '1281930', '999999999', '+quit'])
    expect(r).toMatchObject({ success: true, added: ['2565540604'], failed: ['999999999'] })
    expect(JSON.parse(readFileSync(join(l.modsDir, 'enabled.json'), 'utf-8'))).toEqual(['AutoTrash'])
    expect(serverModState(ctx, s).mods.map(m => [m.name, m.enabled])).toEqual([['AutoTrash', true]])
    setModEnabled(ctx, s, 'AutoTrash', false)
    expect(serverModState(ctx, s).mods[0].enabled).toBe(false)
    removeMod(ctx, s, { workshopId: '2565540604' })
    expect(serverModState(ctx, s).mods).toEqual([])
    expect(serverModState(ctx, patchServer(ctx, s.id, {}))).toMatchObject({ supported: true })
  })
  it("the player's enabled.json: backed up, replaced, put back", () => {
    const ctx = ctxFor()
    const f = join(tmp, 'client', 'Mods', 'enabled.json')
    mkdirSync(join(tmp, 'client', 'Mods'), { recursive: true })
    writeFileSync(f, '["Mine"]')
    const r = setClientEnabled(ctx, f, ['AutoTrash', 'bad name'])
    expect(JSON.parse(readFileSync(f, 'utf-8'))).toEqual(['AutoTrash'])
    expect(listClientBackups(ctx)).toEqual([r.backup])
    restoreClientEnabled(ctx, f, r.backup!)
    expect(JSON.parse(readFileSync(f, 'utf-8'))).toEqual(['Mine'])
    expect(() => restoreClientEnabled(ctx, f, '../x.json')).toThrow()
  })
})
