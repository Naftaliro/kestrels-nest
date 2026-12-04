// Join links (<protocol>://join/<code>, see shared/links.ts) reaching the app: on the first start
// (on the command line), to the copy that's already open (second-instance), and registering the
// app as the handler. The window is told about a link and asks for it; nothing is imported here.

import { app, ipcMain, type BrowserWindow } from 'electron'
import { BRAND } from '../../shared/brand'
import { findJoinLink } from '../../shared/links'
import { forwardToRemote } from './remote/bridge'

let pending: string | null = null
let getWindow: () => BrowserWindow | null = () => null

// The installed app becomes the handler for the scheme. Windows: the per-user registry
// (HKCU\Software\Classes\<protocol>), since the NSIS installer doesn't write it. Linux: the
// .desktop file of the deb/pacman packages carries MimeType=x-scheme-handler/<protocol>
// (package.json build.protocols) and this asks xdg to use it. A development or test run
// (electron.exe with a folder) never registers itself, so it can't take links over from the
// real app
export function registerJoinProtocol(): void {
  if (!app.isPackaged) return
  try {
    if (!app.isDefaultProtocolClient(BRAND.protocol)) app.setAsDefaultProtocolClient(BRAND.protocol)
  } catch { /* a locked-down machine: links just won't open the app */ }
}

function deliver(code: string) {
  pending = code
  const w = getWindow()
  if (w && !w.isDestroyed()) {
    if (w.isMinimized()) w.restore()
    w.show()
    w.focus()
    w.webContents.send('hub:link:join')
  }
  forwardToRemote('hub:link:join')
}

// a link on this copy's own command line (it was started by clicking one)
export function setupJoinLinks(windowOf: () => BrowserWindow | null, argv: readonly string[] = process.argv): void {
  getWindow = windowOf
  const first = findJoinLink(argv)
  if (first) pending = first
  // the window asks once it's up (and again whenever it's told there's one)
  ipcMain.handle('hub:link:take', () => { const c = pending; pending = null; return c })
}

// the copy that's already open gets the second copy's command line. True when it held a link
export function joinLinkFromSecondLaunch(argv: readonly string[]): boolean {
  const code = findJoinLink(argv)
  if (!code) return false
  deliver(code)
  return true
}

