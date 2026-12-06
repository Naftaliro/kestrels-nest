// WorldBox's screens for the shell (GameUi).
// The screens themselves load on demand (./screens, core/ui/lazyScreens.tsx).

import type { GameUi } from '../../../shared/games/ui'
import { lazyScreens } from '../../../core/ui/lazyScreens'

const s = lazyScreens(() => import('./screens'))

export const worldboxUi: GameUi = {
  id: 'worldbox',
  Root: s.component('Root'),
  tabs: { launch: s.component('PlayTab'), mods: s.component('ModsTab'), configs: s.component('ConfigsTab'), saves: s.component('SavesTab') },
  OverviewCards: s.component('OverviewCards'),
  ImportOffer: s.component('StudioImport'),
  onboarding: {
    play: { tab: 'launch', target: 'play', title: 'Press Play', body: 'WorldBox starts through Steam with the mods that are on.' },
  },
  preload: s.preload,
}
