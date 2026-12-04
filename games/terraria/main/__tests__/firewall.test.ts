// Terraria's servers get their TCP port in the core's firewall rule (docs/TERRARIA.md)
import { describe, it, expect } from 'vitest'
import { tmpdir } from 'os'
import type { CoreContext } from '../../../../shared/games/types'
import type { StoredServer } from '../../shared/storedServer'
import { terrariaFirewallEntries } from '../firewall'

const ctx = (os: 'win32' | 'linux' | 'darwin') => ({ os, dataDir: tmpdir(), steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }) as CoreContext
const server = (id: string, port: number, program: string, installed = true) => ({ s: { id, port } as StoredServer, program, installed })

describe('Terraria firewall entries', () => {
  it('lists each installed server program with its TCP port, servers sharing a program together', () => {
    const list = [
      server('a', 7777, 'C:\\T\\a\\TerrariaServer.exe'),
      server('b', 7778, 'C:\\T\\tml\\dotnet\\dotnet.exe'),
      server('c', 7779, 'C:\\T\\tml\\dotnet\\DOTNET.exe'),
      server('d', 7780, 'C:\\T\\d\\TerrariaServer.exe', false),
    ]
    const programs = new Map(list.map(x => [x.s.id, x]))
    const out = terrariaFirewallEntries(ctx('win32'), list.map(x => x.s), s => programs.get(s.id)!.program, s => programs.get(s.id)!.installed)
    expect(out).toEqual([
      { program: 'C:\\T\\a\\TerrariaServer.exe', ports: [], tcpPorts: [7777] },
      { program: 'C:\\T\\tml\\dotnet\\dotnet.exe', ports: [], tcpPorts: [7778, 7779] },
    ])
  })

  it('skips a server whose program cannot be worked out, and macOS', () => {
    const s = { id: 'a', port: 7777 } as StoredServer
    expect(terrariaFirewallEntries(ctx('linux'), [s], () => { throw new Error('bad') }, () => true)).toEqual([])
    expect(terrariaFirewallEntries(ctx('darwin'), [s], () => '/x', () => true)).toEqual([])
  })
})
