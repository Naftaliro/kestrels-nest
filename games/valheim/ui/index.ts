// Valheim's screens for the shell (GameUi).

import type { GameUi } from '../../../shared/games/ui'
import Root from './Root'
import PlayTab from './PlayTab'
import ServerTab from './ServerTab'
import ModsTab from './ModsTab'
import ConfigsTab from './ConfigsTab'
import SavesTab from './SavesTab'
import OverviewCards from './OverviewCards'
import { useVh } from './store'
import { VALHEIM_ONBOARDING } from './logic'

export const valheimUi: GameUi = {
  id: 'valheim',
  Root,
  tabs: { launch: PlayTab, server: ServerTab, mods: ModsTab, configs: ConfigsTab, saves: SavesTab },
  OverviewCards,
  actions: {
    createServer: () => useVh.getState().openCreate(),
    openServer: (id) => useVh.getState().select(id),
  },
  onboarding: VALHEIM_ONBOARDING,
}
