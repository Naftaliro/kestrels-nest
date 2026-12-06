// The core provider for a community that uses the generic BepInExPack (Lethal Company,
// R.E.P.O. and most Unity games on Thunderstore), next to Valheim's own pack in the other tests.
import { describe, expect, it } from 'vitest'
import { BEPINEX_ROUTES, GENERIC_BEPINEX_ALIASES, GENERIC_BEPINEX_PACK, communityProblems, hiddenFromSearch, isLoaderPackage, loaderAliasMap, type ThunderstoreCommunity } from './community'
import { PackageIndex, checkInstalled, inferSide, resolveDependencies, type SlimPackage } from './packages'
import { planLoaderInstall, planModInstall, detectLoader } from './planner'

const GENERIC: ThunderstoreCommunity = {
  id: 'lethal-company', gameName: 'Lethal Company', loader: GENERIC_BEPINEX_PACK, loaderAliases: GENERIC_BEPINEX_ALIASES,
  routes: BEPINEX_ROUTES, sideCategories: { client: 'Client-side', server: 'Server-side' },
}

// BepInEx-BepInExPack 5.4.2305 as Thunderstore serves it (its zip's entry list, 2026-12-03)
const PACK_ENTRIES = [
  'BepInExPack/', 'BepInExPack/.doorstop_version', 'BepInExPack/BepInEx/', 'BepInExPack/BepInEx/config/', 'BepInExPack/BepInEx/config/BepInEx.cfg',
  'BepInExPack/BepInEx/core/', 'BepInExPack/BepInEx/core/0Harmony.dll', 'BepInExPack/BepInEx/core/BepInEx.dll', 'BepInExPack/BepInEx/core/BepInEx.Preloader.dll',
  'BepInExPack/BepInEx/core/Mono.Cecil.dll', 'BepInExPack/doorstop_config.ini', 'BepInExPack/winhttp.dll', 'icon.png', 'manifest.json', 'README.md',
]

function pkg(fullName: string, versions: Array<[string, string[]]>, extra: Partial<SlimPackage> = {}): SlimPackage {
  const i = fullName.lastIndexOf('-')
  return {
    fullName, owner: fullName.slice(0, i), name: fullName.slice(i + 1), categories: [], deprecated: false, nsfw: false, pinned: false, rating: 0,
    updated: '2026-01-01', description: '', website: '',
    versions: versions.map(([version, dependencies]) => ({ version, dependencies, fileSize: 1000, downloads: 10, created: '2026-01-01' })),
    ...extra,
  }
}

const index = new PackageIndex([
  pkg('BepInEx-BepInExPack', [['5.4.2305', []], ['5.4.2100', []]]),
  pkg('bbepis-BepInExPack', [['5.4.1100', []]], { deprecated: true }),
  // an old mod that still names bbepis' pack, and one that names the current one
  pkg('Owen3H-CSync', [['5.0.1', ['bbepis-BepInExPack-5.4.1100']]], { categories: ['Libraries'] }),
  pkg('notnotnotswipez-MoreCompany', [['1.11.0', ['BepInEx-BepInExPack-5.4.2100']]], { categories: ['Client-side', 'Server-side', 'Misc'] }),
  pkg('Rune580-LethalCompany_InputUtils', [['0.7.7', ['BepInEx-BepInExPack-5.4.2100']]], { categories: ['Client-side', 'Libraries'] }),
  pkg('Someone-BetterHud', [['1.0.0', ['BepInEx-BepInExPack-5.4.2100']]], { categories: ['Client-side', 'Misc'] }),
  pkg('Someone-BiggerLobby', [['2.7.0', ['BepInEx-BepInExPack-5.4.2100', 'Owen3H-CSync-5.0.1']]], { categories: ['Server-side'] }),
])

describe('a community on the generic BepInExPack', () => {
  it('is a valid community, and knows its loader by every name', () => {
    expect(communityProblems(GENERIC)).toEqual([])
    expect(loaderAliasMap(GENERIC)).toEqual({ 'bbepis-bepinexpack': 'BepInEx-BepInExPack', 'xiaoxiao921-bepinexpack': 'BepInEx-BepInExPack' })
    expect(isLoaderPackage(GENERIC, 'BepInEx-BepInExPack')).toBe(true)
    expect(isLoaderPackage(GENERIC, 'bbepis-BepInExPack')).toBe(true)
    expect(isLoaderPackage(GENERIC, 'Owen3H-CSync')).toBe(false)
  })

  it("keeps the loader and mod manager apps out of a Mods tab's search", () => {
    const hidden = hiddenFromSearch(GENERIC)
    expect(hidden).toEqual(expect.arrayContaining(['BepInEx-BepInExPack', 'bbepis-BepInExPack', 'ebkr-r2modman']))
    const names = index.search({ excludeNames: hidden, includeDeprecated: true }).items.map(p => p.fullName)
    expect(names).not.toContain('BepInEx-BepInExPack')
    expect(names).not.toContain('bbepis-BepInExPack')
    expect(names).toContain('Someone-BiggerLobby')
  })

  it("resolves a mod that names bbepis' old pack to the community's loader (never both)", () => {
    const r = resolveDependencies(index, { roots: ['Someone-BiggerLobby'], mode: 'latest', aliases: loaderAliasMap(GENERIC) })
    expect(r.issues.filter(i => i.kind !== 'deprecated')).toEqual([])
    expect(r.packages.map(p => p.fullName)).toEqual(['BepInEx-BepInExPack', 'Owen3H-CSync', 'Someone-BiggerLobby'])
    expect(r.packages[0].version).toBe('5.4.2305')
    // and the loader can be left out (the set already has it)
    const r2 = resolveDependencies(index, { roots: ['Someone-BiggerLobby-2.7.0'], mode: 'exact', aliases: loaderAliasMap(GENERIC), exclude: ['BepInEx-BepInExPack'] })
    expect(r2.packages.map(p => p.fullName)).toEqual(['Owen3H-CSync', 'Someone-BiggerLobby'])
  })

  it("doesn't call a dependency on the old pack missing when the loader is there", () => {
    const installed = [
      { fullName: 'BepInEx-BepInExPack', version: '5.4.2305', enabled: true },
      { fullName: 'Owen3H-CSync', version: '5.0.1', enabled: true },
    ]
    expect(checkInstalled(index, installed, 'BepInEx-BepInExPack', loaderAliasMap(GENERIC))).toEqual([])
    expect(checkInstalled(index, installed, 'BepInEx-BepInExPack').some(i => i.kind === 'missingDependency')).toBe(true)
  })

  it("reads who needs a mod from the community's Client-side / Server-side categories", () => {
    const side = (n: string) => inferSide(GENERIC, index.get(n)!, []).side
    expect(side('notnotnotswipez-MoreCompany')).toBe('both')
    expect(side('Someone-BetterHud')).toBe('client')
    // a library goes wherever the mods that use it go
    expect(side('Rune580-LethalCompany_InputUtils')).toBe('unknown')
    expect(side('Someone-BiggerLobby')).toBe('server')
  })

  it('puts the Windows starter files in the game and BepInEx in the profile (Windows, and Proton: the game runs as win32)', () => {
    const plan = planLoaderInstall(GENERIC, PACK_ENTRIES, { target: 'client', platform: 'win32', mode: 'profile' })
    expect(plan.warnings).toEqual([])
    expect(plan.gameFiles.sort()).toEqual(['.doorstop_version', 'doorstop_config.ini', 'winhttp.dll'])
    const toProfile = plan.profileOps.filter(o => o.op === 'copy').map(o => o.to)
    expect(toProfile).toContain('BepInEx/core/BepInEx.Preloader.dll')
    expect(plan.profileOps.find(o => o.op === 'copy' && o.to === 'BepInEx/config/BepInEx.cfg')).toMatchObject({ overwrite: 'ifMissing' })
    // the package's own icon, manifest and readme never land anywhere
    expect([...plan.gameOps, ...plan.profileOps].some(o => /icon\.png|manifest\.json|README/i.test(o.op === 'copy' ? o.from : ''))).toBe(false)
    expect(detectLoader(rel => plan.gameFiles.includes(rel), 'win32').missing).not.toContain('winhttp.dll')
  })

  it('has nothing for a native Linux game: the generic pack is Windows-only, which is why these games plan as win32', () => {
    const plan = planLoaderInstall(GENERIC, PACK_ENTRIES, { target: 'client', platform: 'linux', mode: 'profile' })
    expect(plan.gameFiles).toEqual(['.doorstop_version'])
  })

  it('routes a typical Lethal Company mod the way r2modman does', () => {
    const plan = planModInstall(GENERIC, 'notnotnotswipez-MoreCompany', [
      'icon.png', 'manifest.json', 'README.md', 'MoreCompany.dll', 'MoreCompanyAssets/cosmetics.bundle',
      'BepInEx/patchers/MoreCompanyPatcher.dll', 'BepInEx/config/MoreCompany.cfg', 'Assembly-CSharp.MoreCompany.mm.dll',
    ])
    const to = Object.fromEntries(plan.ops.filter(o => o.op === 'copy').map(o => [o.from, o.to]))
    expect(to['MoreCompany.dll']).toBe('BepInEx/plugins/notnotnotswipez-MoreCompany/MoreCompany.dll')
    expect(to['BepInEx/patchers/MoreCompanyPatcher.dll']).toBe('BepInEx/patchers/notnotnotswipez-MoreCompany/MoreCompanyPatcher.dll')
    expect(to['BepInEx/config/MoreCompany.cfg']).toBe('BepInEx/config/MoreCompany.cfg')
    expect(to['Assembly-CSharp.MoreCompany.mm.dll']).toBe('BepInEx/monomod/notnotnotswipez-MoreCompany/Assembly-CSharp.MoreCompany.mm.dll')
    expect(() => planModInstall(GENERIC, 'BepInEx-BepInExPack', [])).toThrow()
  })
})
