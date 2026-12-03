// Project Zomboid's screens for the shell (GameUi). Configs has no panel here: the core's
// schema editor shows the server .ini from the descriptor's schema.

import type { GameUi } from '../../../shared/games/ui'
import PzRoot from './PzRoot'
import { PlayTab, ServerTab, ModsTab, SavesTab } from './tabs'
import AppSettings from './pages/AppSettings'
import PzOverviewCards from './components/PzOverviewCards'
import KnoxImport from './components/KnoxImport'
import { useAppStore } from './store/useAppStore'
import { pzUiOnboarding } from './onboarding'
import { needsServerSetup } from './lib/serverSetup'

export const pzUi: GameUi = {
  id: 'pz',
  Root: PzRoot,
  tabs: {
    launch: PlayTab,
    server: ServerTab,
    mods: ModsTab,
    saves: SavesTab,
  },
  SettingsPanel: AppSettings,
  OverviewCards: PzOverviewCards,
  actions: {
    // the shell also opens the Server tab; PzRoot follows these views there
    createServer: () => {
      const s = useAppStore.getState()
      s.setActiveProfileId(null)
      s.setActiveView(needsServerSetup(s.settings, s.profiles.length) ? 'setup' : 'create')
    },
    openServer: (profileId) => useAppStore.getState().openServer(profileId),
  },
  onboarding: pzUiOnboarding,
  ImportOffer: KnoxImport,
}
