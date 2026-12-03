import { describe, it, expect } from 'vitest'
import { parseAcf, parseLibraryFolders, parseKeyValues } from './acf'

const BS = String.fromCharCode(92)

const MANIFEST = `"AppState"
{
	"appid"		"108600"
	"Universe"		"1"
	"name"		"Project Zomboid"
	"StateFlags"		"4"
	"installdir"		"ProjectZomboid"
	"buildid"		"26486631"
	"UserConfig"
	{
		"language"		"english"
		"BetaKey"		"unstable"
	}
	"MountedConfig"
	{
		"language"		"english"
	}
}`

describe('appmanifest', () => {
  it('reads the folder, build and branch', () => {
    expect(parseAcf(MANIFEST)).toEqual({
      appId: '108600', name: 'Project Zomboid', installDir: 'ProjectZomboid', buildId: '26486631', branch: 'unstable', fullyInstalled: true,
    })
  })

  it('is public without a beta key, and not fully installed mid-update', () => {
    const m = parseAcf(MANIFEST.replace(/\t\t"BetaKey"\t\t"unstable"\n/, '').replace('"StateFlags"\t\t"4"', '"StateFlags"\t\t"1026"'))
    expect(m).toMatchObject({ branch: 'public', fullyInstalled: false })
    expect(parseAcf('garbage')).toBeNull()
  })
})

describe('libraryfolders.vdf', () => {
  it('reads the new layout, with app ids and escaped backslashes', () => {
    const vdf = `"libraryfolders"
{
	"0"
	{
		"path"		"C:${BS}${BS}Program Files (x86)${BS}${BS}Steam"
		"apps"
		{
			"228980"		"123"
			"108600"		"456"
		}
	}
	"1"
	{
		"path"		"D:${BS}${BS}SteamLibrary"
		"apps"
		{
			"892970"		"789"
		}
	}
}`
    expect(parseLibraryFolders(vdf)).toEqual([
      { path: `C:${BS}Program Files (x86)${BS}Steam`, appIds: ['108600', '228980'] },
      { path: `D:${BS}SteamLibrary`, appIds: ['892970'] },
    ])
  })

  it('reads the old layout too', () => {
    const vdf = `"LibraryFolders"\n{\n\t"TimeNextStatsReport"\t\t"1"\n\t"1"\t\t"/mnt/games/SteamLibrary"\n}`
    expect(parseLibraryFolders(vdf)).toEqual([{ path: '/mnt/games/SteamLibrary', appIds: [] }])
  })

  it("doesn't trip over quotes inside values", () => {
    expect(parseKeyValues(`"a" { "b" "say ${BS}"hi${BS}"" }`)).toEqual({ a: { b: 'say "hi"' } })
  })
})
