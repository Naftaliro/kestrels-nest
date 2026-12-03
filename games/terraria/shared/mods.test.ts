import { describe, it, expect } from 'vitest'
import { inflateRawSync, deflateRawSync } from 'zlib'
import { readTmodHeader, parseEnabled, writeEnabled, parseInstallTxt, writeInstallTxt, pickWorkshopFolder, sideFromTags, parseWorkshopJson, shareModsOf, compareModLists, type ServerMod } from './mods'
import { latestVanilla, versionFromCode, tmlReleases, runtimeVersion, dotnetRuntimeFile, dotnetChannel, tmlMajorMinor, vanillaZipFolder, compareVersions } from './release'
import { listZip, readItem, selectUnder, safeRelative, crc32 } from './unzip'
import { buildShareBundle, previewLines, readExtra, enabledNamesFrom } from './share'
import { SERVERCONFIG_SCHEMA, writeServerConfig, readServerConfig, initialServerConfig, upnpOn } from './configSchema'
import { clientFolders } from './clientPaths'
import { AUTOTRASH_TMOD, bytesOf } from './fixtures/bytes'
import { parseValue } from '../../../shared/config/schema'

describe('tModLoader mod files', () => {
  it('reads a real Workshop .tmod header', () => {
    expect(readTmodHeader(bytesOf(AUTOTRASH_TMOD))).toEqual({ name: 'AutoTrash', version: '0.8.1.1', builtFor: '2026.7.3.0' })
    expect(readTmodHeader(new TextEncoder().encode('TMODxx'))).toBeNull()
    expect(readTmodHeader(new TextEncoder().encode('PK\u0003\u0004'))).toBeNull()
  })
  it('enabled.json and install.txt', () => {
    expect(parseEnabled('\uFEFF[\n  "CalamityMod",\n  "MagicStorage",\n  "Calamity Mod",\n  "CalamityMod"\n]')).toEqual(['CalamityMod', 'MagicStorage'])
    expect(parseEnabled('{"a":1}')).toEqual([])
    expect(parseEnabled(undefined)).toEqual([])
    expect(JSON.parse(writeEnabled(['A', 'B', 'A', 'bad name']))).toEqual(['A', 'B'])
    expect(parseInstallTxt('2565540604\r\n\r\nnot-an-id\n2687866031\n2565540604')).toEqual(['2565540604', '2687866031'])
    expect(writeInstallTxt(['1', 'x', '2'])).toBe('1\n2\n')
    expect(writeInstallTxt([])).toBe('')
  })
  it('picks the Workshop folder the way tModLoader does (real layout of Auto Trash)', () => {
    const folders = ['2022.4', '2022.7', '2025.6', '2025.9', '2026.7']
    expect(pickWorkshopFolder(folders, '2026.10.3.1', false)).toBe('2026.7')
    expect(pickWorkshopFolder(folders, 'v2025.8.1.1', false)).toBe('2025.6')
    expect(pickWorkshopFolder([...folders, '2026.12'], '2026.10.3.1', false)).toBe('2026.7')
    expect(pickWorkshopFolder(['2027.1'], '2026.10.3.1', true)).toBe('')
    expect(pickWorkshopFolder(['2027.1'], '2026.10.3.1', false)).toBeNull()
  })
  it('sides from the Workshop tags, workshop.json', () => {
    expect(sideFromTags(['Utilities', 'Both'])).toMatchObject({ side: 'both', confidence: 'sure' })
    expect(sideFromTags(['Client'])).toMatchObject({ side: 'client' })
    expect(sideFromTags([])).toMatchObject({ side: 'both', confidence: 'guess' })
    expect(parseWorkshopJson('{"WorkshopPublishedVersion":1,"ContentType":"Mod","SteamEntryId":2565540604,"Tags":["Utilities","Both","1.4.4"],"Publicity":2}')).toEqual({ id: '2565540604', tags: ['Utilities', 'Both', '1.4.4'] })
    expect(parseWorkshopJson('garbage')).toEqual({ tags: [] })
  })
  it('the exact list for a share code, and comparing lists', () => {
    const mods: ServerMod[] = [
      { name: 'AutoTrash', version: '0.8.1.1', enabled: true, workshopId: '2565540604', from: 'workshop', side: 'both', title: 'Auto Trash' },
      { name: 'Census', version: '0.5.2.8', enabled: false, workshopId: '2687866031', from: 'workshop', side: 'both' },
      { name: 'MyLocal', version: '1.0', enabled: true, from: 'local', side: 'both' },
    ]
    const share = shareModsOf(mods)
    expect(share).toEqual([
      { source: 'workshop', id: '2565540604', side: 'both', name: 'Auto Trash', version: '0.8.1.1' },
      { source: 'local', id: 'MyLocal', side: 'both', name: 'MyLocal', version: '1.0' },
    ])
    const cmp = compareModLists(share, [{ ...mods[0], version: '0.8.0' }, mods[1], { name: 'Extra', enabled: true, from: 'local', side: 'both' }])
    expect(cmp.missing.map(m => m.id)).toEqual(['MyLocal'])
    expect(cmp.versionDiffers).toEqual([{ mod: share[0], have: '0.8.0' }])
    expect(cmp.extra.map(m => m.name)).toEqual(['Extra'])
  })
})

describe('release feeds (shapes of the real answers, 2026-12-03)', () => {
  it("terraria.org's list: the newest zip", () => {
    expect(latestVanilla(['terraria-server-1449.zip', 'terraria-server-1462.zip', 'terraria-server-146.zip', 'x.zip', 5], 'https://terraria.org/api/download/pc-dedicated-server/')).toEqual({
      code: '1462', version: '1.4.6.2', fileName: 'terraria-server-1462.zip', url: 'https://terraria.org/api/download/pc-dedicated-server/terraria-server-1462.zip',
    })
    expect(latestVanilla({}, '')).toBeNull()
    expect(versionFromCode('146')).toBe('1.4.6')
    expect(vanillaZipFolder('1462', 'linux')).toBe('1462/Linux/')
    expect(compareVersions('1.4.6.2', '1.4.6')).toBeGreaterThan(0)
  })
  it("tModLoader's GitHub releases: stable only by default, sha256 digests", () => {
    const json = [
      { tag_name: 'v2026.11.2.1', name: '1.4.4-refs/heads/preview Version Update: v2026.11.2.1', prerelease: true, assets: [{ name: 'tModLoader.zip', browser_download_url: 'https://github.com/tModLoader/tModLoader/releases/download/v2026.11.2.1/tModLoader.zip', digest: 'sha256:' + 'a'.repeat(64), size: 1 }] },
      { tag_name: 'v2026.10.3.1', name: '1.4.4-refs/heads/stable Version Update: v2026.10.3.1', prerelease: false, published_at: '2026-12-01T08:52:13Z', assets: [
        { name: 'ExampleMod.zip', browser_download_url: 'https://github.com/tModLoader/tModLoader/releases/download/v2026.10.3.1/ExampleMod.zip' },
        { name: 'tModLoader.zip', browser_download_url: 'https://github.com/tModLoader/tModLoader/releases/download/v2026.10.3.1/tModLoader.zip', digest: 'sha256:dea9c28d015997e2f6f4222f29112cf62d456d3be183b088421ef00bf30fd7d4', size: 61168136 },
      ] },
      { tag_name: 'v2026.10.3.0', prerelease: false, assets: [{ name: 'tModLoader.zip', browser_download_url: 'https://evil.example/tModLoader.zip' }] },
    ]
    const r = tmlReleases(json)
    expect(r).toEqual([{ tag: 'v2026.10.3.1', version: '2026.10.3.1', prerelease: false, terraria: '1.4.4', url: 'https://github.com/tModLoader/tModLoader/releases/download/v2026.10.3.1/tModLoader.zip', sha256: 'dea9c28d015997e2f6f4222f29112cf62d456d3be183b088421ef00bf30fd7d4', sizeBytes: 61168136, publishedAt: '2026-12-01T08:52:13Z' }])
    expect(tmlReleases(json, { preview: true })[0].tag).toBe('v2026.11.2.1')
    expect(tmlMajorMinor('v2026.10.3.1')).toBe('2026.10')
  })
  it('the .NET runtime tModLoader pins, from Microsoft\'s list', () => {
    expect(runtimeVersion('{"runtimeOptions":{"tfm":"net8.0","framework":{"name":"Microsoft.NETCore.App","version":"8.0.0"}}}')).toBe('8.0.0')
    expect(runtimeVersion('{}')).toBeNull()
    const rel = { releases: [{ runtime: { version: '8.0.0', files: [
      { name: 'dotnet-runtime-win-x64.exe', rid: 'win-x64', url: 'https://builds.dotnet.microsoft.com/x.exe', hash: 'b'.repeat(128) },
      { name: 'dotnet-runtime-win-x64.zip', rid: 'win-x64', url: 'https://builds.dotnet.microsoft.com/dotnet/Runtime/8.0.0/dotnet-runtime-8.0.0-win-x64.zip', hash: 'A'.repeat(128) },
      { name: 'dotnet-runtime-linux-x64.tar.gz', rid: 'linux-x64', url: 'https://builds.dotnet.microsoft.com/l.tar.gz', hash: 'c'.repeat(128) },
    ] } }] }
    expect(dotnetRuntimeFile(rel, '8.0.0', 'win32')).toEqual({ url: 'https://builds.dotnet.microsoft.com/dotnet/Runtime/8.0.0/dotnet-runtime-8.0.0-win-x64.zip', sha512: 'a'.repeat(128) })
    expect(dotnetRuntimeFile(rel, '8.0.0', 'linux')!.url).toMatch(/l\.tar\.gz$/)
    expect(dotnetRuntimeFile(rel, '8.0.1', 'win32')).toBeNull()
    expect(dotnetChannel('8.0.0')).toBe('8.0')
  })
})

describe('reading zips', () => {
  // a tiny zip made here: one stored file, one deflated, one trying to escape
  function makeZip(files: Array<{ name: string; data: Uint8Array; deflate?: boolean }>): Uint8Array {
    const parts: Buffer[] = []
    const central: Buffer[] = []
    let offset = 0
    for (const f of files) {
      const body = f.deflate ? deflateRawSync(f.data) : Buffer.from(f.data)
      const name = Buffer.from(f.name)
      const local = Buffer.alloc(30)
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(f.deflate ? 8 : 0, 8); local.writeUInt32LE(crc32(f.data), 14)
      local.writeUInt32LE(body.length, 18); local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26)
      const c = Buffer.alloc(46)
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(f.deflate ? 8 : 0, 10); c.writeUInt32LE(crc32(f.data), 16)
      c.writeUInt32LE(body.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42)
      parts.push(local, name, body)
      central.push(c, name)
      offset += 30 + name.length + body.length
    }
    const cd = Buffer.concat(central)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
    return new Uint8Array(Buffer.concat([...parts, cd, end]))
  }
  const enc = (s: string) => new TextEncoder().encode(s)
  it('lists, picks a folder, reads and checks entries', () => {
    const zip = makeZip([
      { name: '1462/Windows/TerrariaServer.exe', data: enc('exe bytes') },
      { name: '1462/Windows/serverconfig.txt', data: enc('port=7777\n'.repeat(50)), deflate: true },
      { name: '1462/Linux/TerrariaServer.exe', data: enc('fna build') },
      { name: '1462/Windows/../../evil.txt', data: enc('nope') },
    ])
    const items = listZip(zip)
    expect(items).toHaveLength(4)
    const win = selectUnder(items, '1462/Windows/')
    expect(win.map(w => w.rel)).toEqual(['TerrariaServer.exe', 'serverconfig.txt'])
    expect(new TextDecoder().decode(readItem(zip, win[1].item, d => inflateRawSync(d)))).toMatch(/^port=7777/)
    expect(selectUnder(items, '1462/Linux/', ['TerrariaServer.exe']).map(w => w.rel)).toEqual(['TerrariaServer.exe'])
    const bad = zip.slice(); bad[30 + '1462/Windows/TerrariaServer.exe'.length] ^= 0xff
    expect(() => readItem(bad, listZip(bad)[0], d => d)).toThrow(/checksum/)
    expect(() => listZip(enc('not a zip'))).toThrow()
  })
  it('names that would land outside the folder are dropped', () => {
    expect(safeRelative('a/b.txt')).toBe('a/b.txt')
    expect(safeRelative('../x')).toBeNull()
    expect(safeRelative('/etc/passwd')).toBeNull()
    expect(safeRelative('C:/x')).toBeNull()
    expect(safeRelative('a/./b')).toBeNull()
  })
})

describe('share codes', () => {
  it('a modded server: exact list, variant, no password unless asked', () => {
    const b = buildShareBundle({ title: 'Friday', variant: 'tmodloader', version: '1.4.4.9', tml: '2026.10.3.1', address: 'play.example.net', port: 7777, motd: 'hi', mods: [{ source: 'workshop', id: '2565540604', side: 'both', name: 'Auto Trash', version: '0.8.1.1' }, { source: 'workshop', id: '2687866031', side: 'both', name: 'Census' }], world: { name: 'Mod Test', size: 'Small' }, modNames: { '2687866031': 'Census', '1': 'bad name' } })
    expect(b.server).toEqual({ address: 'play.example.net', port: 7777 })
    expect(readExtra(b)).toEqual({ variant: 'tmodloader', tml: '2026.10.3.1', world: { name: 'Mod Test', size: 'Small' }, modNames: { '2687866031': 'Census' } })
    const lines = previewLines(b, { haveTml: false })
    expect(lines.join('\n')).toMatch(/Modded \(tModLoader\) Terraria 1\.4\.4\.9 \(tModLoader 2026\.10\.3\.1\)/)
    expect(lines.join('\n')).toMatch(/Auto Trash 0\.8\.1\.1/)
    expect(lines.join('\n')).toMatch(/need tModLoader/)
    expect(enabledNamesFrom(b, id => (id === '2565540604' ? 'AutoTrash' : undefined))).toEqual({ names: ['AutoTrash', 'Census'], unknown: [] })
    expect(enabledNamesFrom({ ...b, extra: { variant: 'tmodloader' } }, () => undefined).unknown).toHaveLength(2)
  })
  it('vanilla: no mods even if handed some; odd extras are ignored', () => {
    const b = buildShareBundle({ title: 'V', variant: 'vanilla', port: 7777, password: 'x', mods: [{ source: 'workshop', id: '1', side: 'both' }] })
    expect(b.mods).toEqual([])
    expect(b.server).toBeUndefined()
    expect(readExtra({ ...b, extra: { variant: 'evil', tml: '../../x' } })).toEqual({ variant: 'vanilla' })
    expect(previewLines(b).join('\n')).toMatch(/Join via IP/)
  })
})

describe('serverconfig.txt', () => {
  it('writes on/off as 1/0, keeps comments, reads 1/0 as on/off', () => {
    const text = '#comment\nsecure=0\nmotd=hi\n'
    const out = writeServerConfig(text, { secure: 'true', slowliquids: 'false', motd: 'hello' })
    expect(out).toBe('#comment\nsecure=1\nmotd=hello\nslowliquids=0\n')
    const secure = SERVERCONFIG_SCHEMA.fields.find(f => f.key === 'secure')!
    expect(parseValue(secure, readServerConfig(out).secure)).toBe(true)
    expect(SERVERCONFIG_SCHEMA.fields.find(f => f.key === 'slowliquids')!.help).toMatch(/Vanilla servers only/)
    expect(SERVERCONFIG_SCHEMA.fields.filter(f => f.key.startsWith('journeypermission_'))).toHaveLength(15)
  })
  it('a fresh file: UPnP off, the difficulty for the first world', () => {
    const t = initialServerConfig({ variant: 'tmodloader', motd: 'Welcome\nnext', difficulty: 2 })
    expect(readServerConfig(t)).toMatchObject({ upnp: '0', difficulty: '2', motd: 'Welcomenext', password: '' })
    expect(t).not.toMatch(/worldrollbackstokeep/)
    expect(upnpOn(readServerConfig(t))).toBe(false)
    expect(upnpOn({ upnp: '1' })).toBe(true)
  })
})

describe("the player's own folders", () => {
  it('Windows Documents and Linux XDG', () => {
    expect(clientFolders('win32', 'C:\\Users\\a', { documents: 'D:\\Docs' })).toMatchObject({ worlds: 'D:\\Docs\\My Games\\Terraria\\Worlds', tmlEnabled: 'D:\\Docs\\My Games\\Terraria\\tModLoader\\Mods\\enabled.json' })
    expect(clientFolders('linux', '/home/a')).toMatchObject({ worlds: '/home/a/.local/share/Terraria/Worlds', tmlWorlds: '/home/a/.local/share/Terraria/tModLoader/Worlds' })
    expect(clientFolders('linux', '/home/a', { xdgDataHome: '/data' }).root).toBe('/data/Terraria')
    expect(clientFolders('linux', '/home/a', { xdgDataHome: 'relative' }).root).toBe('/home/a/.local/share/Terraria')
  })
})
