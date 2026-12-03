// The shell's own state: which game is open on which tab, the library filter, what detection
// found. Each game keeps its own store for its screens.

import { create } from 'zustand'
import type { Capability, GameSummary } from '../../shared/games/types'

export type ShellView = 'game' | 'settings'

interface ShellState {
  view: ShellView
  gameId: string
  tabs: Record<string, Capability>
  query: string
  installedOnly: boolean
  summaries: Record<string, GameSummary>
  detecting: boolean
  openGame: (id: string, tab?: Capability) => void
  setTab: (id: string, tab: Capability) => void
  openSettings: () => void
  setQuery: (q: string) => void
  setInstalledOnly: (on: boolean) => void
  setSummaries: (list: GameSummary[]) => void
  setDetecting: (on: boolean) => void
}

export const useShell = create<ShellState>((set) => ({
  view: 'game',
  gameId: 'pz',
  tabs: {},
  query: '',
  installedOnly: false,
  summaries: {},
  detecting: false,
  openGame: (id, tab) => set(s => ({ view: 'game', gameId: id, tabs: tab ? { ...s.tabs, [id]: tab } : s.tabs })),
  setTab: (id, tab) => set(s => ({ tabs: { ...s.tabs, [id]: tab } })),
  openSettings: () => set({ view: 'settings' }),
  setQuery: (query) => set({ query }),
  setInstalledOnly: (installedOnly) => set({ installedOnly }),
  setSummaries: (list) => set(s => ({ summaries: { ...s.summaries, ...Object.fromEntries(list.map(g => [g.id, g])) } })),
  setDetecting: (detecting) => set({ detecting }),
}))
