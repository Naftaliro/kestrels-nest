// 7 Days to Die's screens for the shell (GameUi).
// The screens themselves load on demand (./screens, core/ui/lazyScreens.tsx).

import type { GameUi } from '../../../shared/games/ui'
import { lazyScreens } from '../../../core/ui/lazyScreens'
import { SEVENDAYS_ONBOARDING } from './logic'

const s = lazyScreens(() => import('./screens'))

export const sevenDaysUi: GameUi = {
  id: 'sevendays',
  Root: s.component('Root'),
  tabs: { launch: s.component('PlayTab'), server: s.component('ServerTab'), mods: s.component('ModsTab'), configs: s.component('ConfigsTab'), saves: s.component('SavesTab') },
  OverviewCards: s.component('OverviewCards'),
  actions: {
    createServer: () => s.withScreens(m => m.useSeven.getState().openCreate()),
    openServer: (id) => s.withScreens(m => m.useSeven.getState().select(id)),
  },
  onboarding: SEVENDAYS_ONBOARDING,
  preload: s.preload,
}
