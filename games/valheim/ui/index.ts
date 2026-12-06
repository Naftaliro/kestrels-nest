// Valheim's screens for the shell (GameUi).
// The screens themselves load on demand (./screens, core/ui/lazyScreens.tsx).

import type { GameUi } from '../../../shared/games/ui'
import { lazyScreens } from '../../../core/ui/lazyScreens'
import { VALHEIM_ONBOARDING } from './logic'

const s = lazyScreens(() => import('./screens'))

export const valheimUi: GameUi = {
  id: 'valheim',
  Root: s.component('Root'),
  tabs: { launch: s.component('PlayTab'), server: s.component('ServerTab'), mods: s.component('ModsTab'), configs: s.component('ConfigsTab'), saves: s.component('SavesTab') },
  OverviewCards: s.component('OverviewCards'),
  actions: {
    createServer: () => s.withScreens(m => m.useVh.getState().openCreate()),
    openServer: (id) => s.withScreens(m => m.useVh.getState().select(id)),
  },
  onboarding: VALHEIM_ONBOARDING,
  preload: s.preload,
}
