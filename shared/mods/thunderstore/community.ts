// A Thunderstore community (one game's mod site section) and how BepInEx works for it. Every
// Thunderstore game in the app is one of these plus its own screens: the client, the slim
// index, the resolver, the planner, r2modman profile codes and the .cfg codec in this folder
// all take it as a parameter.
//
// Facts per game come from Thunderstore's ecosystem schema (the data r2modman, Gale and
// Thunderstore Mod Manager read): https://thunderstore.io/api/experimental/schema/dev/latest/
// ("games.<id>.r2modman[].installRules", "modloaderPackages"). Checked 2026-12-03.
//
// Pure: no Node, Electron or DOM.

export type PlanPlatform = 'win32' | 'linux' | 'darwin'

// One install rule (r2modman's ecosystem "installRules"): files with these extensions, or a
// folder with the route's last name, go under `route`. subdir: in a folder of their own
// ("<route>/<Owner-Name>/..."), which belongs to the mod; otherwise loose (config files)
export interface InstallRoute {
  route: string
  extensions: string[]
  subdir: boolean
  isDefault?: boolean
}

export interface ThunderstoreCommunity {
  // the community id in Thunderstore's URLs: /c/<id>/ ("valheim", "lethal-company", "repo")
  id: string
  // the game's name, for messages ("Valheim wasn't found on this PC")
  gameName: string
  // the BepInExPack this community's mods depend on, and the folder inside its zip that holds
  // BepInEx/ and the starter files (r2modman's "modloaderPackages" rootFolder)
  loader: { fullName: string; rootFolder: string }
  // other loader packages a mod may name as a dependency. They're the same loader, so the
  // community's own pack stands in for them (r2modman does the same). Empty: none
  loaderAliases?: string[]
  // where mod files go
  routes: InstallRoute[]
  // libraries whose presence means "runs on both sides" (config sync), for the side hint
  syncLibs?: string[]
  // Thunderstore category names (lowercase) that say a mod is client-only or server-only.
  // Default: 'client-side' and 'server-side', which Valheim, Lethal Company and R.E.P.O. use
  sideCategories?: { client: string; server: string }
}

// The plain BepInEx 5 pack (Windows: winhttp.dll + doorstop 4; no Linux loader), which most
// Mono Unity communities use: Lethal Company, R.E.P.O., Content Warning, PEAK...
export const GENERIC_BEPINEX_PACK = { fullName: 'BepInEx-BepInExPack', rootFolder: 'BepInExPack' } as const

// Old names of the same plain pack that mods in those communities still depend on
// (2026-12-03: 455 Lethal Company and 61 R.E.P.O. packages name bbepis-BepInExPack)
export const GENERIC_BEPINEX_ALIASES = ['bbepis-BepInExPack', 'xiaoxiao921-BepInExPack']

// r2modman's rules for a plain BepInEx 5 game (Lethal Company, R.E.P.O. and most others)
export const BEPINEX_ROUTES: InstallRoute[] = [
  { route: 'BepInEx/plugins', extensions: ['.dll'], subdir: true, isDefault: true },
  { route: 'BepInEx/core', extensions: [], subdir: true },
  { route: 'BepInEx/patchers', extensions: [], subdir: true },
  { route: 'BepInEx/monomod', extensions: ['.mm.dll'], subdir: true },
  { route: 'BepInEx/config', extensions: [], subdir: false },
]

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

export function communityProblems(c: ThunderstoreCommunity): string[] {
  const p: string[] = []
  if (!ID_RE.test(c.id)) p.push(`community id "${c.id}" isn't a Thunderstore community id`)
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*-[A-Za-z0-9_]+$/.test(c.loader.fullName)) p.push(`loader "${c.loader.fullName}" isn't Owner-Name`)
  if (!/^[A-Za-z0-9_.-]+$/.test(c.loader.rootFolder)) p.push(`loader folder "${c.loader.rootFolder}" isn't a folder name`)
  if (c.routes.filter(r => r.isDefault).length !== 1) p.push('exactly one install route must be the default')
  for (const r of c.routes) if (!/^BepInEx\/[A-Za-z0-9_]+$/.test(r.route)) p.push(`route ${r.route} isn't under BepInEx/`)
  return p
}

// Packages on Thunderstore that are apps, not mods: mod managers people download from the
// same site. "Add" on one would put a program into a mod set
export const MOD_MANAGER_APPS = ['ebkr-r2modman', 'Kesomannen-GaleModManager']

// What a Mods tab's search leaves out: the loader (the app sets it up itself, on the "Mod
// loader" card) and the mod manager apps
export function hiddenFromSearch(c: Pick<ThunderstoreCommunity, 'loader' | 'loaderAliases'>): string[] {
  return [c.loader.fullName, ...(c.loaderAliases || []), ...MOD_MANAGER_APPS]
}

// Is this the community's loader (or one of its aliases)?
export function isLoaderPackage(c: ThunderstoreCommunity, fullName: string): boolean {
  const n = fullName.toLowerCase()
  return n === c.loader.fullName.toLowerCase() || (c.loaderAliases || []).some(a => a.toLowerCase() === n)
}

// For the resolver and the installed-set check: each alias (lowercase) -> the loader
export function loaderAliasMap(c: Pick<ThunderstoreCommunity, 'loader' | 'loaderAliases'>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const a of c.loaderAliases || []) if (a.toLowerCase() !== c.loader.fullName.toLowerCase()) out[a.toLowerCase()] = c.loader.fullName
  return out
}
