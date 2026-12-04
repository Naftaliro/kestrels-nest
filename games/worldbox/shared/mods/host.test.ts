import { describe, expect, it } from 'vitest'
import { defaultHost, makeGameRunningCheck, parseRegQuery, processListHasGame } from './host'

describe('host helpers', () => {
  it('parses reg query output', () => {
    const out = '\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    c:/program files (x86)/steam\r\n\r\n'
    expect(parseRegQuery(out, 'SteamPath')).toBe('c:/program files (x86)/steam')
    expect(parseRegQuery(out, 'Other')).toBeNull()
  })

  it('spots the game in tasklist CSV and ps output', () => {
    expect(processListHasGame('win32', '"explorer.exe","1","Console","1","1 K"\r\n"WorldBox.exe","2","Console","1","9 K"')).toBe(true)
    expect(processListHasGame('win32', '"worldboxstudio.exe","2","Console","1","9 K"')).toBe(false)
    expect(processListHasGame('darwin', '/usr/sbin/a\n/Users/x/Library/Application Support/Steam/steamapps/common/worldbox/worldbox.app/Contents/MacOS/worldbox\n')).toBe(true)
    expect(processListHasGame('linux', 'bash\nworldbox.x86_64\n')).toBe(true)
    expect(processListHasGame('linux', 'bash\n')).toBe(false)
  })

  it('runs the right command per platform', async () => {
    const calls: string[] = []
    const run = async (file: string, args: string[]) => { calls.push([file, ...args].join(' ')); return { code: 0, stdout: '' } }
    await makeGameRunningCheck('win32', run)()
    await makeGameRunningCheck('linux', run)()
    expect(calls).toEqual(['tasklist /FO CSV /NH', 'ps -A -o comm='])
  })

  it('reads the registry only on Windows', async () => {
    const calls: string[] = []
    const host = defaultHost(async (file, args) => { calls.push(file); return { code: 0, stdout: `    SteamPath    REG_SZ    x` } })
    const v = await host.readRegistry('HKCU\\Software\\Valve\\Steam', 'SteamPath')
    if (process.platform === 'win32') expect(v).toBe('x')
    else { expect(v).toBeNull(); expect(calls).toEqual([]) }
  })
})
