// WorldBox's screens for the shell (GameUi).

import type { GameUi } from '../../../shared/games/ui'
import Root from './Root'
import PlayTab from './PlayTab'
import ModsTab from './ModsTab'
import ConfigsTab from './ConfigsTab'
import SavesTab from './SavesTab'
import OverviewCards from './OverviewCards'
import StudioImport from './StudioImport'

export const worldboxUi: GameUi = {
  id: 'worldbox',
  Root,
  tabs: { launch: PlayTab, mods: ModsTab, configs: ConfigsTab, saves: SavesTab },
  OverviewCards,
  ImportOffer: StudioImport,
  onboarding: {
    play: { tab: 'launch', target: 'play', title: 'Press Play', body: 'WorldBox starts through Steam with the mods that are on.' },
  },
}
