// Project Zomboid's screens for the shell (GameUi). Configs has no panel here: the core's
// schema editor shows the server .ini from the descriptor's schema.
// The screens themselves load on demand (./screens, core/ui/lazyScreens.tsx).

import type { GameUi } from '../../../shared/games/ui'
import { lazyScreens } from '../../../core/ui/lazyScreens'
import { pzUiOnboarding } from './onboarding'

const s = lazyScreens(() => import('./screens'))

export const pzUi: GameUi = {
  id: 'pz',
  Root: s.component('PzRoot'),
  tabs: {
    launch: s.component('PlayTab'),
    server: s.component('ServerTab'),
    mods: s.component('ModsTab'),
    saves: s.component('SavesTab'),
  },
  SettingsPanel: s.component('AppSettings'),
  OverviewCards: s.component('PzOverviewCards'),
  actions: {
    // the shell also opens the Server tab; PzRoot follows these views there
    createServer: () => s.withScreens(({ useAppStore, needsServerSetup }) => {
      const st = useAppStore.getState()
      st.setActiveProfileId(null)
      st.setActiveView(needsServerSetup(st.settings, st.profiles.length) ? 'setup' : 'create')
    }),
    openServer: (profileId) => s.withScreens(({ useAppStore }) => useAppStore.getState().openServer(profileId)),
  },
  onboarding: pzUiOnboarding,
  ImportOffer: s.component('KnoxImport'),
  preload: s.preload,
}
