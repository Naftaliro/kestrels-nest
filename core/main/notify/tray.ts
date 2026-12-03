// The optional tray icon (notification area on Windows, the status area / AppIndicator on
// Linux): the running servers with Open and Stop, Open the app, Quit. Quit goes through the
// usual question about running servers (quitGuard.ts). Linux tray icons only have a menu
// (no click), so everything is in the menu.

import { Menu, Tray, nativeImage } from 'electron'
import { BRAND } from '../../../shared/brand'
import { trayMenuTemplate, trayTooltip, type TrayDeps } from './trayMenu'

export type { TrayServer, TrayDeps } from './trayMenu'

export class AppTray {
  private tray: Tray | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private refreshing = false

  constructor(private deps: TrayDeps) {}

  get enabled(): boolean { return !!this.tray }

  setEnabled(on: boolean) {
    if (on && !this.tray) {
      let icon = nativeImage.createFromPath(this.deps.iconPath)
      if (!icon.isEmpty()) icon = icon.resize({ width: process.platform === 'win32' ? 16 : 24, height: process.platform === 'win32' ? 16 : 24, quality: 'best' })
      this.tray = new Tray(icon)
      this.tray.setToolTip(BRAND.shortName)
      // Windows: a click opens the app (Linux has only the menu)
      this.tray.on('click', () => this.deps.showWindow())
      this.timer = setInterval(() => { void this.refresh() }, 20_000)
      void this.refresh()
    } else if (!on && this.tray) {
      if (this.timer) clearInterval(this.timer)
      this.timer = null
      this.tray.destroy()
      this.tray = null
    }
  }

  async refresh() {
    if (!this.tray || this.refreshing) return
    this.refreshing = true
    try {
      const servers = await this.deps.servers().catch(() => [])
      if (!this.tray) return
      this.tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(servers, this.deps)))
      this.tray.setToolTip(trayTooltip(servers))
    } finally {
      this.refreshing = false
    }
  }

  // a short note from the tray icon (Windows balloon); elsewhere nothing
  balloon(title: string, content: string) {
    if (this.tray && process.platform === 'win32') {
      try { this.tray.displayBalloon({ title, content, iconType: 'info' }) } catch { /* old Windows */ }
    }
  }
}
