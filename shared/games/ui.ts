// The GameUi face of the contract (games/<id>/ui/index.ts): the React side. Types only, so
// nothing here pulls React into the main process.

import type { ComponentType, ReactNode } from 'react'
import type { Capability, GameDescriptor, GameSummary } from './types'

// What a game's screens can ask the shell to do
export interface GameNav {
  activeTab: Capability
  openTab(tab: Capability): void
  openAppSettings(): void
}

export interface GameTabProps {
  game: GameDescriptor
  summary?: GameSummary
  nav: GameNav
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
}
