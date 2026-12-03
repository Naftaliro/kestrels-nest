// The tray menu as plain data (tested without Electron). tray.ts builds it.

import type { MenuItemConstructorOptions } from 'electron'
import { BRAND } from '../../../shared/brand'

export interface TrayServer {
  gameId: string
  gameName: string
  profileId: string
  name: string
  state: 'starting' | 'running' | 'stopping'
}

export interface TrayDeps {
  iconPath: string
  servers: () => Promise<TrayServer[]>
  showWindow: () => void
  openServer: (gameId: string, profileId: string) => void
  stopServer: (gameId: string, profileId: string) => Promise<void>
  quit: () => void
}

const STATE_WORD: Record<TrayServer['state'], string> = { starting: 'starting', running: 'running', stopping: 'stopping' }

// The menu, without Electron objects (tested)
export function trayMenuTemplate(servers: TrayServer[], d: Pick<TrayDeps, 'showWindow' | 'openServer' | 'stopServer' | 'quit'>): MenuItemConstructorOptions[] {
  return [
    { label: `Open ${BRAND.shortName}`, click: () => d.showWindow() },
    { type: 'separator' },
    servers.length
      ? { label: servers.length === 1 ? '1 server running' : `${servers.length} servers running`, enabled: false }
      : { label: 'No servers running', enabled: false },
    ...servers.map((s): MenuItemConstructorOptions => ({
      label: `${s.gameName}: ${s.name} (${STATE_WORD[s.state]})`,
      submenu: [
        { label: 'Open', click: () => d.openServer(s.gameId, s.profileId) },
        { label: 'Stop', enabled: s.state !== 'stopping', click: () => { void d.stopServer(s.gameId, s.profileId) } },
      ],
    })),
    { type: 'separator' },
    { label: `Quit ${BRAND.shortName}`, click: () => d.quit() },
  ]
}

export function trayTooltip(servers: TrayServer[]): string {
  return servers.length ? `${BRAND.shortName}: ${servers.length === 1 ? '1 server running' : `${servers.length} servers running`}` : BRAND.shortName
}
