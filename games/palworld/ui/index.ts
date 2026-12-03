// Palworld's screens for the shell (GameUi).

import type { GameUi } from '../../../shared/games/ui'
import Root from './Root'
import PlayTab from './PlayTab'
import ServerTab from './ServerTab'
import ModsTab from './ModsTab'
import ConfigsTab from './ConfigsTab'
import SavesTab from './SavesTab'
import OverviewCards from './OverviewCards'
import { usePal } from './store'
import { PALWORLD_ONBOARDING } from './logic'

export const palworldUi: GameUi = {
  id: 'palworld',
  Root,
  tabs: { launch: PlayTab, server: ServerTab, mods: ModsTab, configs: ConfigsTab, saves: SavesTab },
  OverviewCards,
  actions: {
    createServer: () => usePal.getState().openCreate(),
    openServer: (id) => usePal.getState().select(id),
  },
  onboarding: PALWORLD_ONBOARDING,
}
