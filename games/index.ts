// The game registry: every game the app knows, as pure descriptors. Imported by the main
// process, the preload and the window, so nothing in here may pull in Electron, Node or React.
// The main and UI sides of each game are registered in games/main.ts and games/ui.ts.

import type { Capability, CompatFix, GameDescriptor, HostPlatform, KnownLimit, SupportArea, SupportLevel } from '../shared/games/types'
import { listingProblems } from '../shared/games/listing'
import { pzGame } from './pz/module'
import { valheimGame } from './valheim/module'
import { palworldGame } from './palworld/module'
import { lethalCompanyGame } from './lethalcompany/module'
import { repoGame } from './repo/module'
import { terrariaGame } from './terraria/module'
import { worldboxGame } from './worldbox/module'
import { sevenDaysGame } from './sevendays/module'
import { satisfactoryGame } from './satisfactory/module'
import { dstGame } from './dst/module'
import { hytaleGame } from './hytale/module'

export const GAMES: readonly GameDescriptor[] = [pzGame, valheimGame, palworldGame, lethalCompanyGame, repoGame, terrariaGame, worldboxGame, sevenDaysGame, satisfactoryGame, dstGame, hytaleGame]

export function gameById(id: string): GameDescriptor | undefined {
  return GAMES.find(g => g.id === id)
}

// The tabs a game page gets, in order. 'share' is a header button, not a tab
export const TAB_ORDER: Capability[] = ['launch', 'server', 'mods', 'configs', 'saves']

export function tabsFor(game: GameDescriptor): Capability[] {
  return TAB_ORDER.filter(c => game.capabilities.includes(c))
}

export const TAB_LABELS: Record<Capability, string> = {
  launch: 'Play',
  server: 'Server',
  mods: 'Mods',
  configs: 'Configs',
  saves: 'Saves',
  share: 'Share',
}

// What's wrong with a descriptor, for the registry test (and a new game's first run)
export function descriptorProblems(g: GameDescriptor): string[] {
  const p: string[] = []
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(g.id)) p.push(`${g.id}: id must be lowercase letters, digits and -`)
  if (!g.name) p.push(`${g.id}: no name`)
  const oses = Object.keys(g.platforms) as HostPlatform[]
  if (!oses.length) p.push(`${g.id}: no platforms`)
  for (const os of oses) {
    const s = g.platforms[os]!
    for (const area of ['client', 'server', 'mods'] as const) {
      if (!LEVELS.includes(s[area])) p.push(`${g.id}: ${os} ${area} support "${s[area]}" isn't a support level`)
    }
  }
  if (!g.capabilities.length) p.push(`${g.id}: no capabilities`)
  if (new Set(g.capabilities).size !== g.capabilities.length) p.push(`${g.id}: a capability is listed twice`)
  if (g.capabilities.includes('server') && !g.server?.defaultPorts.length && g.status === 'ready') p.push(`${g.id}: a server game needs its default ports`)
  if (g.capabilities.includes('server') && g.status === 'ready') p.push(...listingProblems(g.id, g.server?.listing))
  if (g.capabilities.includes('configs') && g.status === 'ready' && !g.configs?.files.length) p.push(`${g.id}: configs capability without config files`)
  for (const f of g.configs?.files || []) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(f.id)) p.push(`${g.id}: config file id ${f.id} isn't usable`)
  }
  if (g.status === 'coming-soon') {
    for (const c of g.capabilities) if (!g.roadmap?.[c]) p.push(`${g.id}: coming-soon capability ${c} has no roadmap line`)
  }
  for (const port of g.server?.defaultPorts || []) {
    if (!Number.isInteger(port.port) || port.port < 1 || port.port > 65535) p.push(`${g.id}: port ${port.port} is out of range`)
  }
  if (g.art.initials.length < 1 || g.art.initials.length > 3) p.push(`${g.id}: initials should be 1-3 letters`)
  if (g.getGame && (!/^https:\/\/[^\s]+$/.test(g.getGame.url) || !g.getGame.label.trim())) p.push(`${g.id}: "get the game" needs an https link and a label`)
  const recIds = new Set<string>()
  for (const r of g.recommendedServers || []) {
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(r.id) || recIds.has(r.id)) p.push(`${g.id}: recommended server id ${r.id} is bad or used twice`)
    recIds.add(r.id)
    if (!r.name.trim() || !r.blurb.trim() || !/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(r.address)) p.push(`${g.id}: recommended server ${r.id} needs a name, a blurb and an address`)
    for (const u of [r.website, r.discord]) if (u !== undefined && !/^https:\/\/[^\s]+$/.test(u)) p.push(`${g.id}: recommended server ${r.id} has a link that isn't https`)
    if (r.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(r.color)) p.push(`${g.id}: recommended server ${r.id} colour isn't #rrggbb`)
  }
  const fixIds = new Set<string>()
  for (const f of g.compatFixes || []) {
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(f.id) || fixIds.has(f.id)) p.push(`${g.id}: fix id ${f.id} is bad or used twice`)
    fixIds.add(f.id)
    if (!g.capabilities.includes(f.capability)) p.push(`${g.id}: fix ${f.id} is for a tab the game doesn't have`)
    if (!f.title || !f.explanation || !f.undo || !f.changes.length || !f.platforms.length) p.push(`${g.id}: fix ${f.id} has to say what it is, what it changes and how it's undone`)
  }
  const limitIds = new Set<string>()
  for (const l of g.knownLimits || []) {
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(l.id) || limitIds.has(l.id)) p.push(`${g.id}: limit id ${l.id} is bad or used twice`)
    limitIds.add(l.id)
    if (!l.text?.trim()) p.push(`${g.id}: limit ${l.id} has no text`)
    if (!l.platforms.length) p.push(`${g.id}: limit ${l.id} isn't for any OS`)
    for (const os of l.platforms) if (!g.platforms[os]) p.push(`${g.id}: limit ${l.id} is for ${os}, where the game isn't`)
    if (l.ourFix !== undefined && !l.ourFix.trim()) p.push(`${g.id}: limit ${l.id} has an empty "our fix"`)
    if (l.ourFix && l.fixId) p.push(`${g.id}: limit ${l.id} names both a fix and an "our fix" line`)
    if (l.fixId) {
      const fix = g.compatFixes?.find(f => f.id === l.fixId)
      if (!fix) p.push(`${g.id}: limit ${l.id} points at a fix that isn't there (${l.fixId})`)
      else if (l.platforms.some(os => !fix.platforms.includes(os))) p.push(`${g.id}: limit ${l.id} is for an OS its fix ${l.fixId} isn't for`)
    }
  }
  return p
}

// ── Known limits, grouped by OS ─────────────────────────────────────────────

export interface LimitGroup {
  // 'all': true on every OS the game is on; else the one OS it's true on
  key: 'all' | HostPlatform
  limits: KnownLimit[]
}

// The game's known limits in groups: what's true everywhere, then each OS's own. With `first`,
// that OS's group comes right after "everywhere" (the PC the app runs on). Pure: the Overview
// and the website group them the same way
export function limitGroups(game: GameDescriptor, first?: HostPlatform): LimitGroup[] {
  const oses = (Object.keys(game.platforms) as HostPlatform[])
    .sort((a, b) => (a === first ? -1 : b === first ? 1 : 0))
  const limits = game.knownLimits || []
  const everywhere = (l: KnownLimit) => oses.every(os => l.platforms.includes(os))
  const groups: LimitGroup[] = [{ key: 'all', limits: limits.filter(everywhere) }]
  for (const os of oses) groups.push({ key: os, limits: limits.filter(l => !everywhere(l) && l.platforms.includes(os)) })
  return groups.filter(gr => gr.limits.length)
}

// The opt-in fix a limit points at (undefined: none, or the limit says what we do itself)
export function fixOfLimit(game: GameDescriptor, limit: KnownLimit): CompatFix | undefined {
  return limit.fixId ? game.compatFixes?.find(f => f.id === limit.fixId) : undefined
}

// ── What works on which OS ───────────────────────────────────────────────────

const LEVELS: SupportLevel[] = ['native', 'proton', 'via-wine', 'planned', 'unsupported']
// what the app can actually do today. 'via-wine' (a Windows-only server driven through
// Wine/Proton) is the plan for servers like that, not built yet
export const USABLE_LEVELS: SupportLevel[] = ['native', 'proton']

// which part of the game a tab is about. Configs, saves and share follow whichever side works
export const CAPABILITY_AREA: Record<Capability, SupportArea | 'either'> = {
  launch: 'client', server: 'server', mods: 'mods', configs: 'either', saves: 'either', share: 'either',
}

export interface CapabilitySupport {
  usable: boolean
  level: SupportLevel
  area: SupportArea | 'either'
  note?: string
  // usable only because one of our fixes is on
  viaFix?: CompatFix
  // fixes that could make it work here (offered on the "not on your OS" screen)
  fixes: CompatFix[]
}

export function supportLevel(game: GameDescriptor, os: HostPlatform, area: SupportArea): SupportLevel {
  return game.platforms[os]?.[area] ?? 'unsupported'
}

const rank = (l: SupportLevel) => (USABLE_LEVELS.includes(l) ? 0 : l === 'via-wine' || l === 'planned' ? 1 : 2)

// The fixes for one tab on one OS
export function fixesFor(game: GameDescriptor, os: HostPlatform, cap: Capability): CompatFix[] {
  return (game.compatFixes || []).filter(f => f.capability === cap && f.platforms.includes(os))
}

export function capabilitySupport(game: GameDescriptor, os: HostPlatform, cap: Capability, fixesOn: string[] = []): CapabilitySupport {
  const area = CAPABILITY_AREA[cap]
  const level = area === 'either'
    ? [supportLevel(game, os, 'client'), supportLevel(game, os, 'server')].sort((a, b) => rank(a) - rank(b))[0]
    : supportLevel(game, os, area)
  const note = game.platforms[os]?.note
  const fixes = fixesFor(game, os, cap)
  const usable = USABLE_LEVELS.includes(level)
  const on = usable ? undefined : fixes.find(f => fixesOn.includes(f.id))
  if (on) return { usable: true, level: on.gives || 'native', area, viaFix: on, fixes, ...(note ? { note } : {}) }
  return { usable, level, area, fixes, ...(note ? { note } : {}) }
}

// anything at all works on this OS (the library dims games where nothing does)
export function usableOn(game: GameDescriptor, os: HostPlatform): boolean {
  return (['client', 'server', 'mods'] as const).some(a => USABLE_LEVELS.includes(supportLevel(game, os, a)))
}
