import { describe, it, expect } from 'vitest'
import { buildLaunch, serverArgs } from './launch'

describe('the server command line', () => {
  it('is the one startdedicated.bat uses, with our own config and log file', () => {
    expect(serverArgs({ configFile: 'C:\\KN\\s-1\\serverconfig.xml', logFile: 'C:\\KN\\logs\\server.log' }))
      .toEqual(['-logfile', 'C:\\KN\\logs\\server.log', '-quit', '-batchmode', '-nographics', '-configfile=C:\\KN\\s-1\\serverconfig.xml', '-dedicated'])
  })
  it('starts the program itself on Windows, with the Steam app id the .bat sets', () => {
    const l = buildLaunch({ platform: 'win32', installDir: 'C:\\KN\\game', configFile: 'c.xml', logFile: 'l.log' })
    expect(l.exe).toBe('C:\\KN\\game\\7DaysToDieServer.exe')
    expect(l.cwd).toBe('C:\\KN\\game')
    expect(l.env).toEqual({ SteamAppId: '251570', SteamGameId: '251570' })
  })
  it('on Linux runs the x86_64 program with its folder on the library path', () => {
    const l = buildLaunch({ platform: 'linux', installDir: '/srv/game', configFile: 'c.xml', logFile: 'l.log' })
    expect(l.exe).toBe('/srv/game/7DaysToDieServer.x86_64')
    expect(l.env?.LD_LIBRARY_PATH).toBe('/srv/game')
  })
})
