import { describe, it, expect } from 'vitest'
import { buildLaunch, programOf, stdinEncodingOf, redactArgs } from './launch'
import { layoutOf, normalizeServer, newServer, applyEdit, portClash, parseInstallRecord, requiredProgramFiles, serverPorts } from './storedServer'
import { preStartProblems, PROBLEM, icuCommand } from './preStart'

const W = 'C:\\GH\\servers\\terraria\\s-abc123'

describe('command lines (what the real runs used)', () => {
  it('vanilla on Windows: unattended, saves in its own folder, stopped with "exit"', () => {
    const s = newServer('s-abc123', W, { worldFile: 'Our_World.wld', port: 7777, players: 8 })
    const l = layoutOf('win32', s)
    const { spec } = buildLaunch({ platform: 'win32', variant: 'vanilla', programDir: l.programDir, dataDir: l.dataDir, configFile: l.configFile, worldFile: l.worldPath, port: 7777, players: 8, banlist: l.banlist, autocreate: { size: 2, name: 'Our World', seed: '2.2.2.555' } })
    expect(spec.exe).toBe(`${W}\\server\\TerrariaServer.exe`)
    expect(spec.cwd).toBe(`${W}\\server`)
    expect(spec.args).toEqual([
      '-config', `${W}\\serverconfig.txt`, '-savedirectory', `${W}\\data`, '-world', `${W}\\data\\Worlds\\Our_World.wld`,
      '-port', '7777', '-players', '8', '-autocreate', '2', '-worldname', 'Our World', '-seed', '2.2.2.555', '-banlist', `${W}\\banlist.txt`,
      '-noupnp',
    ])
    const plain = { platform: 'win32' as const, variant: 'vanilla' as const, programDir: 'C:\\s', dataDir: 'C:\\d', configFile: 'C:\\c', worldFile: 'C:\\w.wld', port: 7777, players: 8 }
    expect(buildLaunch({ ...plain, upnp: true, language: 'en-US' }).args.slice(-2)).toEqual(['-language', 'en-US'])
    expect(buildLaunch({ ...plain, language: 'x; rm' }).args).not.toContain('-language')
    expect(spec.stop).toEqual({ method: 'stdin', command: 'exit' })
    expect(spec.stdinEncoding).toBeUndefined()
  })
  it('vanilla on Windows with our portable fix: the FNA build, no GNS', () => {
    const { spec } = buildLaunch({ platform: 'win32', variant: 'vanilla', programDir: 'C:\\s\\server', dataDir: 'C:\\s\\data', configFile: 'C:\\s\\c.txt', worldFile: 'C:\\s\\data\\Worlds\\A.wld', port: 7777, players: 4, portable: true })
    expect(spec.exe).toBe('C:\\s\\server\\portable\\TerrariaServer.exe')
    expect(spec.cwd).toBe('C:\\s\\server\\portable')
    expect(spec.args).toContain('-nogns')
  })
  it('vanilla on Linux: the bundled runtime binary, MONO_IOMAP like the script', () => {
    const { spec } = buildLaunch({ platform: 'linux', variant: 'vanilla', programDir: '/srv/t/server', dataDir: '/srv/t/data', configFile: '/srv/t/serverconfig.txt', worldFile: '/srv/t/data/Worlds/A.wld', port: 7777, players: 8 })
    expect(spec.exe).toBe('/srv/t/server/TerrariaServer.bin.x86_64')
    expect(spec.env).toEqual({ MONO_IOMAP: 'all' })
    expect(spec.args).not.toContain('-nogns')
  })
  it('tModLoader: dotnet + tModLoader.dll -server, its own save folder, our Workshop folder, UTF-16 console on Windows', () => {
    const s = newServer('s-abc123', W, { variant: 'tmodloader', worldFile: 'Mod.wld' })
    const l = layoutOf('win32', s)
    const { spec } = buildLaunch({ platform: 'win32', variant: 'tmodloader', programDir: l.programDir, dataDir: l.dataDir, configFile: l.configFile, worldFile: l.worldPath, port: 7778, players: 4, workshopDir: l.workshopDir })
    expect(spec.exe).toBe(`${W}\\server\\dotnet\\dotnet.exe`)
    expect(spec.args.slice(0, 2)).toEqual(['tModLoader.dll', '-server'])
    expect(spec.args).toEqual(expect.arrayContaining(['-tmlsavedirectory', `${W}\\data`, '-nosteam', '-steamworkshopfolder', `${W}\\workshop\\steamapps\\workshop`]))
    expect(spec.env).toEqual({ DOTNET_ROLL_FORWARD: 'Disable' })
    expect(spec.stdinEncoding).toBe('utf16le')
    expect(programOf({ platform: 'linux', variant: 'tmodloader', programDir: '/s/server' })).toBe('/s/server/dotnet/dotnet')
  })
  it('tModLoader on Linux without ICU (our fix): .NET invariant mode, only there', () => {
    const base = { variant: 'tmodloader' as const, programDir: '/s/server', dataDir: '/s/data', configFile: '/s/c.txt', worldFile: '/s/data/Worlds/A.wld', port: 7778, players: 4 }
    expect(buildLaunch({ ...base, platform: 'linux', noIcu: true }).spec.env).toEqual({ DOTNET_ROLL_FORWARD: 'Disable', DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1', DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY: '0' })
    expect(buildLaunch({ ...base, platform: 'linux' }).spec.env).toEqual({ DOTNET_ROLL_FORWARD: 'Disable' })
    expect(buildLaunch({ ...base, platform: 'win32', programDir: 'C:\\s', dataDir: 'C:\\d', configFile: 'C:\\c', worldFile: 'C:\\w.wld', noIcu: true }).spec.env).toEqual({ DOTNET_ROLL_FORWARD: 'Disable' })
    expect(buildLaunch({ ...base, variant: 'vanilla', platform: 'linux', noIcu: true }).spec.env).toEqual({ MONO_IOMAP: 'all' })
    expect(normalizeServer({ id: 's-abc123', noIcu: true } as never).noIcu).toBe(true)
    expect(normalizeServer({ id: 's-abc123', noIcu: 'yes' } as never).noIcu).toBeUndefined()
  })
  it('the console encoding: plain for vanilla; tModLoader UTF-16 on Windows, UTF-8 on Linux (both seen)', () => {
    expect(stdinEncodingOf({ platform: 'win32', variant: 'vanilla' })).toBe('utf8')
    expect(stdinEncodingOf({ platform: 'linux', variant: 'vanilla' })).toBe('utf8')
    expect(stdinEncodingOf({ platform: 'win32', variant: 'tmodloader' })).toBe('utf16le')
    expect(stdinEncodingOf({ platform: 'linux', variant: 'tmodloader' })).toBe('utf8')
    expect(stdinEncodingOf({ platform: 'linux', variant: 'tmodloader', stdinEncoding: 'utf16le' })).toBe('utf16le')
    expect(stdinEncodingOf({ platform: 'win32', variant: 'tmodloader', stdinEncoding: 'utf8' })).toBe('utf16le')
    const linux = buildLaunch({ platform: 'linux', variant: 'tmodloader', programDir: '/s/server', dataDir: '/s/data', configFile: '/s/c.txt', worldFile: '/s/data/Worlds/A.wld', port: 7778, players: 4 })
    expect(linux.spec.stdinEncoding).toBeUndefined()
  })
  it('refuses what it cannot pass safely', () => {
    const base = { platform: 'win32' as const, variant: 'vanilla' as const, programDir: 'C:\\s', dataDir: 'C:\\s\\d', configFile: 'C:\\s\\c', worldFile: 'C:\\s\\w.wld', port: 7777, players: 8 }
    expect(() => buildLaunch({ ...base, worldFile: 'C:\\s\\"x.wld' })).toThrow()
    expect(() => buildLaunch({ ...base, port: 70000 })).toThrow()
    expect(() => buildLaunch({ ...base, players: 0 })).toThrow()
    expect(buildLaunch({ ...base, extraArgs: ['-secure', 'bad"arg', ''] }).args.slice(-1)).toEqual(['-secure'])
    expect(redactArgs(['-pass', 'hunter2', '-port', '1'])).toEqual(['-pass', '••••', '-port', '1'])
  })
})

describe('stored servers', () => {
  it('cleans what it reads', () => {
    const s = normalizeServer({ id: 's-abc123', name: ' "Fun" ', port: 99999, players: 300, worldFile: '..\\evil.wld', variant: 'other' as never, extraArgs: ['ok', 'a"b'], newWorld: { name: 'N', size: 'huge', difficulty: 'master', evil: 'crimson', seed: '5' } as never })
    expect(s).toMatchObject({ name: 'Fun', port: 7777, players: 8, worldFile: 'World.wld', variant: 'vanilla', extraArgs: ['ok'] })
    expect(s.newWorld).toEqual({ name: 'N', size: 'small', difficulty: 'master', evil: 'crimson', seed: '5' })
  })
  it('lets the window change only its own fields', () => {
    const s = newServer('s-abc123', W)
    const e = applyEdit(s, { name: 'New', installDir: 'C:\\Windows', variant: 'tmodloader', port: 7780, pinnedVersion: 'v2026.10.3.1' })
    expect(e).toMatchObject({ name: 'New', installDir: W, variant: 'vanilla', port: 7780, pinnedVersion: 'v2026.10.3.1' })
    expect(applyEdit(e, { pinnedVersion: '' }).pinnedVersion).toBeUndefined()
  })
  it('ports, clashes, install records, required files', () => {
    const a = newServer('s-aaaaaa', 'C:\\a')
    const b = newServer('s-bbbbbb', 'C:\\b')
    expect(serverPorts(a)).toEqual([{ port: 7777, protocol: 'tcp', purpose: 'Players join on this port', public: true }])
    expect(portClash(a, [b])).toMatch(/port 7777/)
    expect(portClash(a, [{ ...b, port: 7778 }])).toBeNull()
    expect(parseInstallRecord('{"variant":"tmodloader","version":"2026.10.3.1","source":"github","dotnet":"8.0.0"}')).toMatchObject({ variant: 'tmodloader', source: 'github', dotnet: '8.0.0' })
    expect(parseInstallRecord('nope')).toBeNull()
    expect(requiredProgramFiles('win32', 'tmodloader')).toContain('dotnet/dotnet.exe')
    expect(requiredProgramFiles('win32', 'vanilla', { portable: true })).toContain('portable/TerrariaServer.exe')
    expect(requiredProgramFiles('linux', 'vanilla')).toContain('TerrariaServer.bin.x86_64')
  })
})

describe('checks before a start', () => {
  it('lists what stops it, with the XNA fix', () => {
    const p = preStartProblems({ installed: false, worldExists: false, newWorldPending: false, clash: 'x', needsXna: true })
    expect(p.map(x => x.id)).toEqual([PROBLEM.notInstalled, PROBLEM.noWorld, PROBLEM.portClash, PROBLEM.needsXna])
    expect(p.find(x => x.id === PROBLEM.needsXna)!.fix).toBeTruthy()
    expect(preStartProblems({ installed: true, worldExists: false, newWorldPending: true, clash: null })).toEqual([])
  })
  it('no ICU on Linux: the install command for the distro, and our fix', () => {
    const ubuntu = { id: 'ubuntu', like: ['debian'], name: 'Ubuntu 26.04.1 LTS' }
    const p = preStartProblems({ installed: true, worldExists: true, newWorldPending: false, clash: null, needsIcu: ubuntu })
    expect(p.map(x => x.id)).toEqual([PROBLEM.needsIcu])
    expect(p[0].command).toBe('sudo apt install libicu-dev')
    expect(p[0].fix?.label).toMatch(/our fix/)
    expect(icuCommand({ id: 'fedora', like: [] })).toBe('sudo dnf install libicu')
    expect(icuCommand({ id: 'cachyos', like: ['arch'] })).toBe('sudo pacman -S icu')
    const other = preStartProblems({ installed: true, worldExists: true, newWorldPending: false, clash: null, needsIcu: { id: 'steamos', like: ['arch'] } })
    expect(other[0].command).toBeUndefined()
    expect(other[0].message).toMatch(/usually called icu or libicu/)
  })
  it('a 1.4.5+ world on the tModLoader server', () => {
    const p = preStartProblems({ installed: true, worldExists: true, newWorldPending: false, worldVersion: 329, serverWorldVersion: 279, clash: null })
    expect(p).toHaveLength(1)
    expect(p[0].message).toMatch(/1\.4\.5 or newer/)
  })
})
