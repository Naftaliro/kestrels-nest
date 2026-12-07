// Wires RouterPorts (routerPorts.ts) to the app: server starts and stops from the alert bus, the
// setting from CoreSettings.routerPorts, the router through upnp.ts, and each server's public
// ports from its profile. The Server tab reads the state.
import { ipcMain } from 'electron'
import { alerts } from '../notify/bus'
import { RouterPorts } from './routerPorts'
import { openPort, closePort } from './upnp'
import { GAME_MAINS } from '../../../games/main'
import { controllerOf } from '../games'
import { loadCoreSettings, onCoreSettingsSaved } from '../settings'
import { gameById } from '../../../games/index'
import { errorText } from '../../../shared/errorText'

export const routerPorts = new RouterPorts({
  enabled: () => loadCoreSettings().routerPorts === true,
  // the server's own ports, or the game's defaults when it has none of its own
  portsOf: async (gameId, profileId) => {
    const main = GAME_MAINS.find(g => g.id === gameId)
    const profiles = main ? await controllerOf(main)?.profiles().catch(() => []) || [] : []
    return profiles.find(p => p.id === profileId)?.ports || gameById(gameId)?.server?.defaultPorts || []
  },
  open: (port, protocol, description, lease) => openPort(port, protocol, description, lease),
  close: (port, protocol) => closePort(port, protocol),
  nameOf: gameId => gameById(gameId)?.name || gameId,
  log: line => console.log(`[router] ${line}`),
})

export function setupRouterPorts() {
  alerts.subscribe(e => {
    if (!e.profileId) return
    if (e.kind === 'server-started' || e.kind === 'server-ready') void routerPorts.serverStarted(e.gameId, e.profileId)
    else void routerPorts.serverStopped(e.gameId, e.profileId)
  }, ['server-started', 'server-ready', 'server-stopped', 'server-crashed'])
  let was = loadCoreSettings().routerPorts === true
  onCoreSettingsSaved(s => {
    const now = s.routerPorts === true
    if (now !== was) { was = now; void routerPorts.settingChanged() }
  })
  ipcMain.handle('hub:routerPorts:state', async (_e, gameId: unknown) => {
    try {
      if (typeof gameId !== 'string' || !gameById(gameId)) return { success: false, message: "That game isn't set up here." }
      return { success: true, ...routerPorts.state(gameId) }
    } catch (e) { return { success: false, message: errorText(e) } }
  })
}
