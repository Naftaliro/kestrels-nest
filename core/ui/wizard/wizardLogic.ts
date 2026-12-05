// The first-run setup guide's decisions, without any screen: which games fit what someone wants
// to do, when a step can be skipped, and where they land afterwards ("Next step: ...").

import type { Capability, GameDescriptor, GameSummary, HostPlatform } from '../../../shared/games/types'
import type { GameTab, GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { capabilitySupport, tabsFor } from '../../../games/index'
import { isServerOnly } from '../library/libraryState'

export type WizardStep = 'welcome' | 'goal' | 'game' | 'code'

export const GOALS: Array<{ id: SetupGoal; title: string; line: string }> = [
  { id: 'play', title: 'Play with mods', line: 'Set up mods for a game and start it from here.' },
  { id: 'host', title: 'Host a server for friends', line: 'Run your own server. We walk you through it.' },
  { id: 'join', title: 'Join a friend', line: 'Paste the code a friend sent you and get their exact setup.' },
]

// the capability a goal needs from a game
const NEEDS: Record<SetupGoal, Capability[]> = {
  play: ['launch', 'mods'],
  host: ['server'],
  join: ['share'],
}

export interface GameChoice {
  game: GameDescriptor
  // has what the goal needs: to play, the game itself; to host, the game or its server
  installed: boolean
  // only the game's dedicated server is on this PC
  serverOnly: boolean
  // can be picked for this goal today
  available: boolean
  // why not, in a few words ("Coming soon", "Not on Linux")
  reason?: string
}

const OS_WORD: Record<HostPlatform, string> = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }

export function choicesFor(goal: SetupGoal, games: readonly GameDescriptor[], summaries: Record<string, GameSummary | undefined>, os: HostPlatform): GameChoice[] {
  const list = games.filter(g => NEEDS[goal].some(c => g.capabilities.includes(c))).map((game): GameChoice => {
    const serverOnly = isServerOnly(summaries[game.id])
    const installed = !!summaries[game.id]?.installed && (goal === 'host' || !serverOnly)
    const usable = NEEDS[goal].some(c => game.capabilities.includes(c) && capabilitySupport(game, os, c).usable)
    if (!usable) return { game, installed, serverOnly, available: false, reason: `Not on ${OS_WORD[os]} yet` }
    if (game.status !== 'ready') return { game, installed, serverOnly, available: false, reason: 'Coming soon' }
    return { game, installed, serverOnly, available: true }
  })
  // what can be picked first, installed before not, then by name
  const rank = (c: GameChoice) => (c.available ? 0 : 2) + (c.installed ? 0 : 1)
  return list.sort((a, b) => rank(a) - rank(b) || a.game.name.localeCompare(b.game.name))
}

// The game step is skipped when there's exactly one game that fits and it's installed: there's
// nothing to choose. Otherwise the person picks (a game that isn't installed still can be: its
// page says how to get it)
export function autoPick(choices: GameChoice[]): GameDescriptor | null {
  const ok = choices.filter(c => c.available)
  return ok.length === 1 && ok[0].installed ? ok[0].game : null
}

// the steps shown in the stepper for a goal
export function stepsFor(goal: SetupGoal | null): Array<{ id: WizardStep; label: string }> {
  return [
    { id: 'welcome', label: 'Your games' },
    { id: 'goal', label: 'What to do' },
    goal === 'join' ? { id: 'code', label: 'Friend\'s code' } : { id: 'game', label: 'Pick a game' },
  ]
}

function firstTab(game: GameDescriptor, wanted: Capability[]): GameTab {
  const tabs = tabsFor(game)
  return wanted.find(t => tabs.includes(t)) ?? 'home'
}

// Where someone lands for a goal, unless the game says otherwise (GameUi.onboarding)
export function defaultGuide(goal: SetupGoal, game: GameDescriptor): GuideStep {
  if (goal === 'host') {
    return { tab: firstTab(game, ['server']), target: SPOTLIGHT.createServer, title: 'Create your server', body: 'Give it a name and pick how hard it is. It takes about a minute.' }
  }
  if (goal === 'join') {
    return { tab: firstTab(game, ['launch']), target: SPOTLIGHT.joinCode, title: 'Add your friend\'s server', body: 'Paste the code they sent you. You\'ll see what it adds before anything changes.' }
  }
  const tab = firstTab(game, ['mods', 'launch'])
  return { tab, ...(tab === 'launch' ? { target: SPOTLIGHT.play } : {}), title: tab === 'mods' ? 'Pick your mods' : 'Start playing', body: tab === 'mods' ? 'Add mods here, then start the game from Play.' : 'Start the game with your mods from here.' }
}

export function guideFor(goal: SetupGoal, game: GameDescriptor, custom?: Partial<Record<SetupGoal, GuideStep>>): GuideStep {
  const own = custom?.[goal]
  // a game's own step only counts if its tab exists on the page
  if (own && (own.tab === 'home' || tabsFor(game).includes(own.tab))) return own
  return defaultGuide(goal, game)
}

// The guide opens by itself on the very first start, but not over a join link someone just
// clicked (the link's dialog comes first; the guide waits for the next start)
export function shouldOpenGuide(settings: { setupGuideDone?: boolean } | null, hasPendingLink: boolean): boolean {
  return !!settings && !settings.setupGuideDone && !hasPendingLink
}
