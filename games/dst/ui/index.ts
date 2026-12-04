// Don't Starve Together's screens for the shell (GameUi).

import type { GameUi } from '../../../shared/games/ui'
import Root from './Root'
import PlayTab from './PlayTab'
import ServerTab from './ServerTab'
import ModsTab from './ModsTab'
import ConfigsTab from './ConfigsTab'
import SavesTab from './SavesTab'
import OverviewCards from './OverviewCards'
import { useDst } from './store'
import { DST_ONBOARDING } from './logic'

export const dstUi: GameUi = {
  id: 'dst',
  Root,
  tabs: { launch: PlayTab, server: ServerTab, mods: ModsTab, configs: ConfigsTab, saves: SavesTab },
  OverviewCards,
  actions: {
    createServer: () => useDst.getState().openCreate(),
    openServer: (id) => useDst.getState().select(id),
  },
  onboarding: DST_ONBOARDING,
}
