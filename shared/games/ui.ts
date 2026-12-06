// The GameUi face of the contract (games/<id>/ui/index.ts): the React side. Types only, so
// nothing here pulls React into the main process.

import type { ComponentType, ReactNode } from 'react'
import type { Capability, GameDescriptor, GameSummary } from './types'

// The game page's tabs: the shell's own Overview ('home') and one per capability
export type GameTab = 'home' | Capability

// What someone told the setup guide they want to do
export type SetupGoal = 'play' | 'host' | 'join'

// "Next step": where the setup guide (or an empty state) sends someone, and what to point at.
// `target` matches a `data-spotlight="<target>"` attribute on the thing to click (the shared
// Button has a `spotlight` prop for it); the shell rings it and focuses it
export interface GuideStep {
  tab: GameTab
  target?: string
  title: string
  body?: string
}

// Spotlight ids the shell itself points at; a game puts them on its own buttons
export const SPOTLIGHT = {
  createServer: 'create-server',
  joinCode: 'join-code',
  play: 'play',
} as const

// What a game's screens can ask the shell to do
export interface GameNav {
  activeTab: Capability
  openTab(tab: Capability): void
  openAppSettings(): void
  // optional so older callers keep compiling; the shell always provides them
  // the "Join a friend" dialog (paste a share code), with a code already in it if given
  openJoin?(code?: string): void
  // point at something on a tab ("Next step: ...")
  showGuide?(step: GuideStep): void
}

export interface GameTabProps {
  game: GameDescriptor
  summary?: GameSummary
  nav: GameNav
}

// Things the shell's Overview, empty states and setup guide can ask the game to do directly,
// instead of only opening a tab. All optional; without one the shell opens the tab and points
// at the matching SPOTLIGHT id
export interface GameActions {
  // open the game's "new server" flow
  createServer?(): void
  // open one server's page
  openServer?(profileId: string): void
}

export interface GameUi {
  id: string
  // mounted around every tab of the game page while it's open (event subscriptions, the
  // game's store loading), and kept mounted when switching tabs
  Root?: ComponentType<{ children: ReactNode; nav: GameNav }>
  // a custom panel per tab. A tab without one gets the core's generic panel (Configs: the
  // schema editor) or, for a game that's coming soon, the roadmap
  tabs: Partial<Record<Capability, ComponentType<GameTabProps>>>
  // the game's section on the app's Settings page
  SettingsPanel?: ComponentType
  // extra cards on the Overview tab, after the core's own (servers, backups, share)
  OverviewCards?: ComponentType<GameTabProps>
  actions?: GameActions
  // where the setup guide sends someone for each goal (default: by capability, see
  // core/ui/wizard/wizardLogic.ts guideFor)
  onboarding?: Partial<Record<SetupGoal, GuideStep>>
  // "We found <another app>. Bring your things over?": shown on the setup guide's first page and
  // at the top of the game's Overview. It renders nothing when there's nothing to offer
  // (Project Zomboid: an existing Knox Launcher install)
  // onChanged: things came over or were taken back out (the Overview reloads its cards)
  ImportOffer?: ComponentType<{ where: 'guide' | 'overview'; onDone?: () => void; onChanged?: () => void }>
  // loads the game's screens ahead of time (its own chunk, core/ui/lazyScreens.tsx): the
  // sidebar calls it when the game is pointed at, so the page is ready when it's clicked
  preload?: () => Promise<unknown>
}
