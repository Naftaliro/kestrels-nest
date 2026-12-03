// The game registry: every game the app knows, as pure descriptors. Imported by the main
// process, the preload and the window, so nothing in here may pull in Electron, Node or React.
// The main and UI sides of each game are registered in games/main.ts and games/ui.ts.

import type { Capability, GameDescriptor } from '../shared/games/types'
import { pzGame } from './pz/module'
import { valheimGame } from './valheim/module'

export const GAMES: readonly GameDescriptor[] = [pzGame, valheimGame]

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
  if (!g.platforms.length) p.push(`${g.id}: no platforms`)
  if (!g.capabilities.length) p.push(`${g.id}: no capabilities`)
  if (new Set(g.capabilities).size !== g.capabilities.length) p.push(`${g.id}: a capability is listed twice`)
  if (g.capabilities.includes('server') && !g.server?.defaultPorts.length && g.status === 'ready') p.push(`${g.id}: a server game needs its default ports`)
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
  return p
}
