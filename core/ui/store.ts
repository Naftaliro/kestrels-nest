// The shell's own state: the library, which game is open on which tab, what detection found,
// the setup guide, the "Next step" pointer and the Join dialog. Each game keeps its own store
// for its screens.

import { create } from 'zustand'
import type { GameSummary } from '../../shared/games/types'
import type { ServerPresence } from './library/libraryState'
import type { GameTab, GuideStep } from '../../shared/games/ui'
import { isViewOnly } from './remote/viewOnly'

export type ShellView = 'library' | 'game' | 'settings'

// a "Next step" for one game: shown on its page above the tab it names
export interface ActiveGuide extends GuideStep { gameId: string }

// "Report a problem", opened from somewhere: the game and server it's about, when known
export interface ReportRequest { gameId?: string | null; serverId?: string | null }

interface ShellState {
  view: ShellView
  gameId: string
  tabs: Record<string, GameTab>
  query: string
  installedOnly: boolean
  summaries: Record<string, GameSummary>
  // each server game's servers and how many run (library/serverPresence.ts)
  servers: Record<string, ServerPresence>
  detecting: boolean
  // the first-run setup guide is open
  wizardOpen: boolean
  guide: ActiveGuide | null
  // the Join dialog: null = closed, '' = open for pasting, else a code to check
  join: string | null
  // the Join dialog's code came from a clicked link (it says so)
  joinFromLink: boolean
  openLibrary: () => void
  openGame: (id: string, tab?: GameTab) => void
  setTab: (id: string, tab: GameTab) => void
  openSettings: () => void
  setQuery: (q: string) => void
  setInstalledOnly: (on: boolean) => void
  setSummaries: (list: GameSummary[]) => void
  setServers: (id: string, p: ServerPresence) => void
  setDetecting: (on: boolean) => void
  openWizard: () => void
  closeWizard: () => void
  // opens the game on the step's tab and points at its target
  showGuide: (gameId: string, step: GuideStep) => void
  clearGuide: () => void
  openJoin: (code?: string, fromLink?: boolean) => void
  closeJoin: () => void
  // the "Report a problem" dialog: null = closed
  report: ReportRequest | null
  openReport: (r?: ReportRequest) => void
  closeReport: () => void
}

export const useShell = create<ShellState>((set) => ({
  view: 'library',
  gameId: 'pz',
  tabs: {},
  query: '',
  installedOnly: false,
  summaries: {},
  servers: {},
  detecting: false,
  wizardOpen: false,
  guide: null,
  join: null,
  joinFromLink: false,
  openLibrary: () => set({ view: 'library' }),
  openGame: (id, tab) => {
    set(s => ({ view: 'game', gameId: id, tabs: tab ? { ...s.tabs, [id]: tab } : s.tabs }))
    // opened again on the next start (the host's setting: a view-only browser leaves it alone)
    if (!isViewOnly()) void window.hub?.appSettings.set({ lastGameId: id }).catch(() => undefined)
  },
  setTab: (id, tab) => set(s => ({ tabs: { ...s.tabs, [id]: tab } })),
  openSettings: () => set({ view: 'settings' }),
  setQuery: (query) => set({ query }),
  setInstalledOnly: (installedOnly) => {
    set({ installedOnly })
    if (!isViewOnly()) void window.hub?.appSettings.set({ libraryInstalledOnly: installedOnly }).catch(() => undefined)
  },
  setSummaries: (list) => set(s => ({ summaries: { ...s.summaries, ...Object.fromEntries(list.map(g => [g.id, g])) } })),
  setServers: (id, p) => set(s => {
    const was = s.servers[id]
    return was && was.servers === p.servers && was.running === p.running ? s : { servers: { ...s.servers, [id]: p } }
  }),
  setDetecting: (detecting) => set({ detecting }),
  openWizard: () => set({ wizardOpen: true }),
  closeWizard: () => set({ wizardOpen: false }),
  showGuide: (gameId, step) => set(s => ({ view: 'game', gameId, tabs: { ...s.tabs, [gameId]: step.tab }, guide: { ...step, gameId } })),
  clearGuide: () => set({ guide: null }),
  openJoin: (code = '', fromLink = false) => set({ join: code, joinFromLink: fromLink }),
  closeJoin: () => set({ join: null, joinFromLink: false }),
  report: null,
  openReport: (r = {}) => set({ report: { gameId: r.gameId ?? null, serverId: r.serverId ?? null } }),
  closeReport: () => set({ report: null }),
}))
