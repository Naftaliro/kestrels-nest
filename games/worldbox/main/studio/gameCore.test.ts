import { describe, it, expect } from 'vitest'
import { streamingAssetsDir, looksLikeGameDir, gameExeCandidates, processListCommand, gameRunningIn, STEAM_RUN_URL } from './gameCore'

describe('game folders', () => {
  it("knows where StreamingAssets is on each platform", () => {
    expect(streamingAssetsDir('C:\\Steam\\steamapps\\common\\worldbox', 'win32')).toBe('C:\\Steam\\steamapps\\common\\worldbox\\worldbox_Data\\StreamingAssets')
    expect(streamingAssetsDir('/home/a/.steam/steam/steamapps/common/worldbox', 'linux')).toBe('/home/a/.steam/steam/steamapps/common/worldbox/worldbox_Data/StreamingAssets')
    expect(streamingAssetsDir('/Users/a/Library/Application Support/Steam/steamapps/common/worldbox', 'darwin'))
      .toBe('/Users/a/Library/Application Support/Steam/steamapps/common/worldbox/worldbox.app/Contents/Resources/Data/StreamingAssets')
  })

  it('only calls a folder the game folder when StreamingAssets is in it', () => {
    const there = new Set(['D:\\wb\\worldbox_Data\\StreamingAssets'])
    expect(looksLikeGameDir('D:\\wb', 'win32', p => there.has(p))).toBe(true)
    expect(looksLikeGameDir('D:\\other', 'win32', p => there.has(p))).toBe(false)
    expect(looksLikeGameDir('', 'win32', () => true)).toBe(false)
  })

  it('has the game program for each platform', () => {
    expect(gameExeCandidates('D:\\wb', 'win32')).toEqual(['D:\\wb\\worldbox.exe'])
    expect(gameExeCandidates('/g', 'darwin')).toEqual(['/g/worldbox.app'])
    expect(gameExeCandidates('/g', 'linux')).toEqual(['/g/worldbox.x86_64', '/g/worldbox'])
  })

  it('starts through Steam with the WorldBox app id', () => {
    expect(STEAM_RUN_URL).toBe('steam://rungameid/1206560')
  })
})

describe('is the game running', () => {
  it('reads tasklist on Windows', () => {
    expect(processListCommand('win32').file).toBe('tasklist.exe')
    expect(gameRunningIn('"worldbox.exe","12345","Console","1","1,234,567 K"\r\n', 'win32')).toBe(true)
    // what tasklist prints when nothing matches (in English; the text differs by language)
    expect(gameRunningIn('INFO: No tasks are running which match the specified criteria.\r\n', 'win32')).toBe(false)
    expect(gameRunningIn('"worldbox.exe.bak","1"', 'win32')).toBe(false)
  })

  it('reads ps on macOS and Linux', () => {
    expect(processListCommand('linux')).toEqual({ file: 'ps', args: ['-A', '-o', 'comm='] })
    expect(gameRunningIn('systemd\nworldbox.x86_64\nbash\n', 'linux')).toBe(true)
    expect(gameRunningIn('/Applications/Steam.app/Contents/MacOS/steam_osx\n/Users/a/Library/Application Support/Steam/steamapps/common/worldbox/worldbox.app/Contents/MacOS/worldbox\n', 'darwin')).toBe(true)
    expect(gameRunningIn('worldbox-studio\nbash\n', 'linux')).toBe(false)
  })
})
