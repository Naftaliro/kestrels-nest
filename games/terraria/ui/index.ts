// Terraria's screens for the shell (GameUi).

import type { GameUi } from '../../../shared/games/ui'
import Root from './Root'
import PlayTab from './PlayTab'
import ServerTab from './ServerTab'
import ModsTab from './ModsTab'
import ConfigsTab from './ConfigsTab'
import SavesTab from './SavesTab'
import OverviewCards from './OverviewCards'
import { useTerraria } from './store'
import { TERRARIA_ONBOARDING } from './logic'

export const terrariaUi: GameUi = {
  id: 'terraria',
  Root,
  tabs: { launch: PlayTab, server: ServerTab, mods: ModsTab, configs: ConfigsTab, saves: SavesTab },
  OverviewCards,
  actions: {
    createServer: () => useTerraria.getState().openCreate(),
    openServer: (id) => useTerraria.getState().select(id),
  },
  onboarding: TERRARIA_ONBOARDING,
}
