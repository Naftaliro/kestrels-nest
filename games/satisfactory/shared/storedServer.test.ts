import { describe, it, expect } from 'vitest'
import { applyEdit, freePorts, newServer, normalizeServer, portClash, serverPorts, uniqueSessionName } from './storedServer'
import { buildLaunch, cleanExtraArgs } from './launch'
import { buildShareBundle, compareMods, modsFromBundle, previewLines } from './share'
import { checkInstall, installOutcome, SATISFACTORY_SERVER_TEMPLATE } from './serverTemplate'

describe('stored servers', () => {
  it('fills defaults and drops junk', () => {
    const s = normalizeServer({ id: 's-abcdef', name: ' <My> server ', port: 99, maxPlayers: 500, extraArgs: ['-Port=1', '-NoSteam', 'rm -rf'], certPin: 'not a pin', pending: { options: { 'FG.DSAutoPause': 'False', evil: 'x' } } } as any)
    expect(s).toMatchObject({ name: 'My server', port: 7777, reliablePort: 8888, maxPlayers: 4, sessionName: 'My server', claimed: false, extraArgs: ['-NoSteam'], pending: { options: { 'FG.DSAutoPause': 'False' } } })
    expect(s.certPin).toBeUndefined()
  })

  it('a rename of a claimed server goes to the server on its next start', () => {
    const s = { ...newServer('s-abcdef', 'C:\\srv', { name: 'A' }), claimed: true }
    expect(applyEdit(s, { name: 'B', claimed: false, installDir: 'C:\\evil' })).toMatchObject({ name: 'B', claimed: true, installDir: 'C:\\srv', pending: { rename: true } })
  })

  it('ports: both protocols on the game port, TCP on the reliable port', () => {
    expect(serverPorts({ port: 7777, reliablePort: 8888 }).map(p => `${p.protocol}${p.port}`)).toEqual(['udp7777', 'tcp7777', 'tcp8888'])
    expect(SATISFACTORY_SERVER_TEMPLATE.ports).toHaveLength(3)
  })

  it('finds clashes: ports, folder, world name (the save folder is shared)', () => {
    const a = newServer('s-aaaaaa', 'C:\\a', { name: 'A', sessionName: 'Base' })
    const b = newServer('s-bbbbbb', 'C:\\b', { name: 'B', sessionName: 'Other', port: 7787, reliablePort: 8898 })
    expect(portClash(b, [a])).toBeNull()
    expect(portClash({ ...b, reliablePort: 7777 }, [a])).toMatch(/port 7777/)
    expect(portClash({ ...b, sessionName: 'base' }, [a])).toMatch(/share one save folder/)
    expect(portClash({ ...b, installDir: 'C:\\a' }, [a])).toMatch(/same server folder/)
    expect(portClash({ ...b, reliablePort: 7787 }, [])).toMatch(/must be different/)
    expect(freePorts([a])).toEqual({ port: 7787, reliablePort: 8898 })
    expect(freePorts([])).toEqual({ port: 7777, reliablePort: 8888 })
    expect(uniqueSessionName('Base', ['base', 'Base 2'])).toBe('Base 3')
  })
})

describe('launch', () => {
  it('starts the real server program with the app\'s own arguments', () => {
    expect(buildLaunch({ platform: 'win32', serverDir: 'C:\\KN\\srv', port: 7777, reliablePort: 8888, bindAddress: '127.0.0.1', seasonalEvents: false, extraArgs: ['-log', '-NoSteam'] })).toEqual({
      exe: 'C:\\KN\\srv\\Engine\\Binaries\\Win64\\FactoryServer-Win64-Shipping-Cmd.exe',
      args: ['FactoryGame', '-Port=7777', '-ReliablePort=8888', '-log', '-unattended', '-multihome=127.0.0.1', '-DisableSeasonalEvents', '-NoSteam'],
      cwd: 'C:\\KN\\srv',
    })
    expect(buildLaunch({ platform: 'linux', serverDir: '/srv/sf/', port: 7787, reliablePort: 8898, bindAddress: '999.1.1.1' })).toEqual({
      exe: '/srv/sf/Engine/Binaries/Linux/FactoryServer-Linux-Shipping',
      args: ['FactoryGame', '-Port=7787', '-ReliablePort=8898', '-log', '-unattended'],
      cwd: '/srv/sf/',
    })
    expect(cleanExtraArgs(['-multihome=1.2.3.4', '-a="b c"', 'x', '-ok=1'])).toEqual(['-ok=1'])
  })
})

describe('install template', () => {
  it('checks the files and reads SteamCMD', () => {
    const have = new Set(['C:\\s\\FactoryServer.exe', 'C:\\s\\Engine\\Binaries\\Win64\\FactoryServer-Win64-Shipping-Cmd.exe'])
    const r = checkInstall('win32', 'C:\\s', { exists: p => have.has(p), readText: p => (p.endsWith('appmanifest_1690800.acf') ? '"AppState"\n{\n\t"appid"\t\t"1690800"\n\t"buildid"\t\t"27064768"\n}' : undefined) })
    expect(r).toMatchObject({ ok: true, buildId: '27064768' })
    expect(installOutcome(0, ["Success! App '1690800' fully installed."]).ok).toBe(true)
  })
})

describe('share codes', () => {
  const b = buildShareBundle({ title: 'Friday', gameVersion: '1.2.5.2', address: '203.0.113.5', port: 7777, maxPlayers: 8, mods: [
    { reference: 'SML', version: '3.12.1', requiredOnRemote: true, name: 'Satisfactory Mod Loader' },
    { reference: 'ServerOnly', version: '1.0.0', requiredOnRemote: false },
    { reference: 'bad ref!', version: '1', requiredOnRemote: true },
  ] })

  it('carries mods as ficsit.app references, never the admin password', () => {
    expect(b.mods).toEqual([
      { source: 'custom', id: 'SML', version: '3.12.1', side: 'both', name: 'Satisfactory Mod Loader' },
      { source: 'custom', id: 'ServerOnly', version: '1.0.0', side: 'server' },
    ])
    expect(JSON.stringify(b)).not.toMatch(/admin/i)
    expect(b.server).toEqual({ address: '203.0.113.5', port: 7777 })
  })

  it('compares a player\'s mods with the code', () => {
    expect(compareMods(modsFromBundle(b), { SML: '3.12.0', Extra: '2.0.0' })).toEqual([
      { reference: 'SML', name: 'Satisfactory Mod Loader', want: '3.12.1', have: '3.12.0', state: 'different' },
      { reference: 'Extra', have: '2.0.0', state: 'extra' },
    ])
  })

  it('previews in plain words', () => {
    const lines = previewLines(b)
    expect(lines[0]).toBe('Server: 203.0.113.5:7777')
    expect(lines.join('\n')).toContain('Satisfactory Mod Loader 3.12.1')
    expect(lines.join('\n')).not.toContain('ServerOnly')
  })
})
