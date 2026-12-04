// Satisfactory's screens for the shell (GameUi).

import type { GameUi } from '../../../shared/games/ui'
import Root from './Root'
import PlayTab from './PlayTab'
import ServerTab from './ServerTab'
import ModsTab from './ModsTab'
import ConfigsTab from './ConfigsTab'
import SavesTab from './SavesTab'
import OverviewCards from './OverviewCards'
import { useSf } from './store'
import { SATISFACTORY_ONBOARDING } from './logic'

export const satisfactoryUi: GameUi = {
  id: 'satisfactory',
  Root,
  tabs: { launch: PlayTab, server: ServerTab, mods: ModsTab, configs: ConfigsTab, saves: SavesTab },
  OverviewCards,
  actions: {
    createServer: () => useSf.getState().openCreate(),
    openServer: (id) => useSf.getState().select(id),
  },
  onboarding: SATISFACTORY_ONBOARDING,
}
