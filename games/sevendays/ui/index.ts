// 7 Days to Die's screens for the shell (GameUi).

import type { GameUi } from '../../../shared/games/ui'
import Root from './Root'
import PlayTab from './PlayTab'
import ServerTab from './ServerTab'
import ModsTab from './ModsTab'
import ConfigsTab from './ConfigsTab'
import SavesTab from './SavesTab'
import OverviewCards from './OverviewCards'
import { useSeven } from './store'
import { SEVENDAYS_ONBOARDING } from './logic'

export const sevenDaysUi: GameUi = {
  id: 'sevendays',
  Root,
  tabs: { launch: PlayTab, server: ServerTab, mods: ModsTab, configs: ConfigsTab, saves: SavesTab },
  OverviewCards,
  actions: {
    createServer: () => useSeven.getState().openCreate(),
    openServer: (id) => useSeven.getState().select(id),
  },
  onboarding: SEVENDAYS_ONBOARDING,
}
