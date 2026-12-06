// Terraria's screens for the shell (GameUi).
// The screens themselves load on demand (./screens, core/ui/lazyScreens.tsx).

import type { GameUi } from '../../../shared/games/ui'
import { lazyScreens } from '../../../core/ui/lazyScreens'
import { TERRARIA_ONBOARDING } from './logic'

const s = lazyScreens(() => import('./screens'))

export const terrariaUi: GameUi = {
  id: 'terraria',
  Root: s.component('Root'),
  tabs: { launch: s.component('PlayTab'), server: s.component('ServerTab'), mods: s.component('ModsTab'), configs: s.component('ConfigsTab'), saves: s.component('SavesTab') },
  OverviewCards: s.component('OverviewCards'),
  actions: {
    createServer: () => s.withScreens(m => m.useTerraria.getState().openCreate()),
    openServer: (id) => s.withScreens(m => m.useTerraria.getState().select(id)),
  },
  onboarding: TERRARIA_ONBOARDING,
  preload: s.preload,
}
