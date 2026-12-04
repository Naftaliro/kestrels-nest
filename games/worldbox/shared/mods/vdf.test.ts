import { describe, expect, it } from 'vitest'
import { librariesWithApp, libraryPathsFromVdf, parseAppManifest, parseVdf, vdfGet, VdfParseError } from './vdf'

const LIBRARYFOLDERS = `"libraryfolders"
{
\t"0"
\t{
\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"
\t\t"label"\t\t""
\t\t"apps"
\t\t{
\t\t\t"730"\t\t"71783308697"
\t\t}
\t}
\t"1"
\t{
\t\t"path"\t\t"D:\\\\SteamLibrary"
\t\t"apps"
\t\t{
\t\t\t"1206560"\t\t"717871121"
\t\t}
\t}
}
`

const MANIFEST = `"AppState"
{
\t"appid"\t\t"1206560"
\t"name"\t\t"WorldBox - God Simulator"
\t"StateFlags"\t\t"4"
\t"installdir"\t\t"worldbox"
\t"LastUpdated"\t\t"1795496473"
\t"buildid"\t\t"19962337"
\t"TargetBuildID"\t\t"19962337"
\t"UserConfig"
\t{
\t\t"language"\t\t"english"
\t\t"BetaKey"\t\t"beta"
\t}
}
`

describe('parseVdf', () => {
  it('reads nested objects with escaped backslashes', () => {
    const v = parseVdf(LIBRARYFOLDERS)
    expect(vdfGet(v, 'libraryfolders', '1', 'path')).toBe('D:\\SteamLibrary')
  })

  it('looks keys up case-insensitively', () => {
    expect(vdfGet(parseVdf(MANIFEST), 'appstate', 'BUILDID')).toBe('19962337')
  })

  it('skips comments, unquoted tokens and platform conditionals', () => {
    const v = parseVdf(`// header\nroot\n{\n  key value [$WIN32]\n  "q" "a b" // trailing\n  "brace" "{"\n}\n`)
    expect(vdfGet(v, 'root', 'key')).toBe('value')
    expect(vdfGet(v, 'root', 'q')).toBe('a b')
    expect(vdfGet(v, 'root', 'brace')).toBe('{')
  })

  it('handles a BOM', () => {
    expect(vdfGet(parseVdf('\uFEFF"a" { "b" "c" }'), 'a', 'b')).toBe('c')
  })

  it('throws on broken files', () => {
    expect(() => parseVdf('"a" { "b" "c"')).toThrow(VdfParseError)
    expect(() => parseVdf('"a" "unterminated')).toThrow(VdfParseError)
  })
})

describe('Steam files', () => {
  it('lists library paths', () => {
    expect(libraryPathsFromVdf(LIBRARYFOLDERS)).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary'])
  })

  it('reads the old flat libraryfolders format', () => {
    const old = `"LibraryFolders"\n{\n "TimeNextStatsReport" "1"\n "ContentStatsID" "2"\n "1" "E:\\\\Games\\\\Steam"\n}`
    expect(libraryPathsFromVdf(old)).toEqual(['E:\\Games\\Steam'])
  })

  it('finds libraries that hold an app', () => {
    expect(librariesWithApp(LIBRARYFOLDERS, '1206560')).toEqual(['D:\\SteamLibrary'])
  })

  it('parses an app manifest', () => {
    expect(parseAppManifest(MANIFEST)).toMatchObject({
      appId: '1206560', installDir: 'worldbox', buildId: '19962337', stateFlags: 4, lastUpdated: 1795496473, betaKey: 'beta',
    })
    expect(parseAppManifest('"AppState" { "appid" "1" }')).toBeNull()
  })
})
