import { app, BrowserWindow, ipcMain, dialog, shell, session, screen } from 'electron'
import { firstWindowSize, startMaximized } from './windowSize'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { setupUpdaterHandlers } from './updater/updater'
import { setupPlayitHandlers } from './net/playit'
import { setupDiagnosticsHandlers } from './diagnostics'
import { setupDiscordHandlers } from './net/discord'
import { checkUpnp } from './net/upnp'
import { allowedFile, allowedFolder, localPath, rememberPickedFolder, pickedKey } from './security/allowedPaths'
import { setUserDataFolder } from './paths'
import { setupCoreSettingsHandlers } from './settings'
import { setupGames, gamesReady, allConfigFolders, allOpenFolders, diagnosticSections, runningSupervised, holdsStoredSecret, gameKnownFolders, knownSecretValues, gameDetections, diagnosticsOf, controllerOf, mainOf } from './games'
import { guardQuit, stopOnSignals } from './quitGuard'
import { setupModHub, startModWatch } from './mods/hub'
import { setupNotify, hideToTrayOnClose, notifyDiagnostics } from './notify/service'
import { theStore as notifyStore } from './notify/state'
import { setupGameFirewallHandlers } from './net/gameFirewall'
import { setupRouterPorts } from './net/routerPortsMain'
import { setupJoinAddressHandlers } from './net/joinAddresses'
import { lockDownSession } from './security/workshopSession'
import { STARTUP_ARG, secondLaunch } from './platform/runKey'
import { startAtLogin, loginStartProblem, migrateLoginStart } from './platform/startup'
import { IS_WINDOWS } from './platform/index'
import { setupJoinLinks, joinLinkFromSecondLaunch, registerJoinProtocol } from './links'
import { steamClientUrl, steamStoreWebUrl, validAppId, STEAM_ACTIONS, type SteamAction } from '../../shared/steam/steamUrl'
import { GAMES } from '../../games/index'
import { modRecoveryDone, workRunning, modWorkIdle, type Work } from './mods/modWork'
import { busyJobs, type BusyKind } from './process/busy'
import { debugSwitchesIn } from './security/debugSwitches'
import { earlyHeadless, runHeadlessCli, startHeadless, handleStopSignals } from './remote/headless'
import { setupRemoteClient, closeRemoteWindows } from './remote/clientElectron'
import { enableServerScopes } from './process/systemdScope'
import { captureConsole } from './report/recentLines'
import { setupReportHandlers, scrubForReport } from './report/index'
import { GAME_MAINS } from '../../games/main'
import { markStartup, setupStartupTiming } from './startupTiming'
import { detectGameMode, keyboardRequest, KEYBOARD_GAP_MS } from './platform/gameMode'
import { spawn } from 'child_process'
import { errorText } from '../../shared/errorText'

// the app's recent log lines, kept in memory for "Report a problem" (scrubbed before shown)
captureConsole()
// every module of the main process is loaded (startup timing, docs/PERFORMANCE.md)
markStartup('code')

// vite-plugin-electron passes the dev server address when running `npm run dev`
const devServerUrl = process.env.VITE_DEV_SERVER_URL

let mainWindow: BrowserWindow | null = null

// Steam Deck / Steam's Game Mode (platform/gameMode.ts): full screen, controller hints from the
// start, Steam's keyboard for text fields, no hiding in a tray nobody can see
const gameMode = detectGameMode(process.env, process.platform)
if (gameMode.why.length) console.log(`[app] Steam Deck / Game Mode: ${gameMode.why.join(', ')}`)

// The packaged app never starts with a debugging switch: with --remote-debugging-port (or
// -pipe) any program on the PC could drive the window and, through it, the app's IPC (copy
// passwords, start servers, install mods). Unpackaged runs (npm run dev) keep them
const blockedSwitches = app.isPackaged ? debugSwitchesIn(process.argv) : []
if (blockedSwitches.length) {
  for (const s of blockedSwitches) app.commandLine.removeSwitch(s)
  console.error(`Refusing to start with ${blockedSwitches.map(s => `--${s}`).join(', ')}: debugging switches are turned off in the installed app.`)
  app.exit(1)
}

// before anything reads a path: the data folder is the brand's (see paths.ts)
setUserDataFolder()

// Headless mode (--headless, docs/HEADLESS.md): no window, the same app served to paired
// browsers. --pair, --list-devices and --revoke do their one thing and exit here. Null: the
// desktop app, which none of the headless code touches
const headless = blockedSwitches.length ? null : earlyHeadless(process.argv)
if (headless && headless.command !== 'serve') runHeadlessCli(headless)
if (!blockedSwitches.length) console.log(`[app] ${app.getName()} ${app.getVersion()} starting${headless ? ' (headless)' : ''} on ${process.platform} ${process.arch}`)


// One copy of the app at a time. A second one (another click on the shortcut, or the installed
// copy next to a portable one, they share one data folder) would start the same servers, run
// SteamCMD next to the first one's and post everything to Discord twice. Electron hands its
// command line to the first copy, which comes to the front, and the second one quits
const firstInstance = app.requestSingleInstanceLock()
if (!firstInstance && headless) console.error(`${app.getName()} is already running on this computer (with a window or headless). Close that one first.`)
if (!firstInstance) app.quit()
// Linux under a systemd user manager: each game server in a systemd scope of its own, ordered
// after the scope or service the desktop started the app in (process/systemdScope.ts). Now,
// before Chromium may move the app into a scope of its own. Headless did this in earlyHeadless
if (firstInstance && !headless) enableServerScopes(line => console.log(`[servers] ${line}`))
app.on('second-instance', (_event, argv) => {
  // a join link clicked while the app is open: it comes to the front with the link
  if (joinLinkFromSecondLaunch(argv)) return
  if (!mainWindow || secondLaunch(argv) === 'ignore') return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

// the packaged app's one page, the only thing its window may load
const appPage = pathToFileURL(join(__dirname, '../dist/index.html')).href

// same file, ignoring #hash and ?query (Windows paths aren't case sensitive, Linux ones are)
function samePage(a: string, b: string): boolean {
  try {
    const strip = (u: string) => { const x = new URL(u); const s = `${x.protocol}//${x.host}${decodeURIComponent(x.pathname)}`; return IS_WINDOWS ? s.toLowerCase() : s }
    return strip(a) === strip(b)
  } catch {
    return false
  }
}

function createWindow() {
  // centred on the main screen and no bigger than its usable area (a 1366x768 laptop has less
  // than 800 pixels of height once the taskbar is taken off)
  let workArea: { width: number; height: number } | null = null
  try { workArea = screen.getPrimaryDisplay().workAreaSize } catch { /* no screen info: the plain size */ }
  mainWindow = new BrowserWindow({
    ...firstWindowSize(workArea),
    center: true,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#1e1e2e', // Catppuccin Mocha Base
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // the mod browser shows the real Steam Workshop in a <webview>
      webviewTag: true,
    },
    icon: join(__dirname, '../build/icon.png'),
    // Game Mode has no desktop around the window: it fills the screen
    fullscreen: gameMode.gameMode,
  })
  // a Deck in desktop mode: still a window, as big as the screen (it's 1280x800 anyway); the
  // same on any screen without room around the window (windowSize.ts startMaximized)
  if (!gameMode.gameMode && (gameMode.deck || startMaximized(workArea))) mainWindow.maximize()

  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(join(__dirname, '../dist/index.html'))
  }
  mainWindow.webContents.once('did-finish-load', () => markStartup('loaded'))

  // started at login ("Start with Windows"): stay out of the way on the taskbar
  if (process.argv.includes(STARTUP_ARG)) mainWindow.minimize()

  // The window only ever shows the app. A file dropped on it or a stray link would
  // otherwise replace the app with that page, and the page would keep the app's preload.
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (devServerUrl && url.startsWith(devServerUrl)) return
    // its own page is fine: that's a reload (the Reload button on the crash screen)
    if (!devServerUrl && samePage(url, appPage)) return
    e.preventDefault()
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    // the windows of remote hosts (docs/HEADLESS.md section 6) go with the app's window
    closeRemoteWindows()
  })
}

// Files the user picked in an Open or Save dialog this session, which the window may then
// read or write wherever they are
const pickedFiles = new Set<string>()
function pick(p: string | undefined): string | null {
  if (!p) return null
  const full = localPath(p)
  if (full) pickedFiles.add(pickedKey(full))
  return p
}

// Only steamcommunity.com is allowed inside the workshop webview, and it never gets node or a preload
const WORKSHOP_HOSTS = ['steamcommunity.com', 'store.steampowered.com']
const isWorkshopUrl = (url: string) => {
  try { return WORKSHOP_HOSTS.includes(new URL(url).hostname) } catch { return false }
}
const WORKSHOP_PARTITION = 'persist:workshop'

const lockDownWorkshopSession = () => lockDownSession(session.fromPartition(WORKSHOP_PARTITION))

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (e, webPreferences, params) => {
    delete webPreferences.preload
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
    // always its own session (the one with the permission and download rules below), never the app's
    webPreferences.partition = WORKSHOP_PARTITION
    if (!isWorkshopUrl(params.src)) e.preventDefault()
  })

  if (contents.getType() === 'webview') {
    // links to anything that isn't steam open in the real browser instead
    contents.setWindowOpenHandler(({ url }) => {
      if (isWorkshopUrl(url)) contents.loadURL(url)
      else if (/^https?:\/\//.test(url)) shell.openExternal(url)
      return { action: 'deny' }
    })
    contents.on('will-navigate', (e, url) => {
      // steam wraps outside links in /linkfilter/?u=..., unwrap those and send them to the browser
      if (url.includes('/linkfilter/')) {
        e.preventDefault()
        const target = new URL(url).searchParams.get('u') || new URL(url).searchParams.get('url')
        if (target && /^https?:\/\//.test(target)) shell.openExternal(target)
        return
      }
      if (isWorkshopUrl(url)) return
      e.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    })
  }
})

app.whenReady().then(() => {
  // the second copy only had to hand over its command line
  if (!firstInstance) return
  markStartup('ready')
  setupStartupTiming()
  lockDownWorkshopSession()
  if (!headless) createWindow()
  markStartup('window')
  setupJoinLinks(() => mainWindow)
  if (!headless) registerJoinProtocol()

  // the core's own IPC (app settings, playit, Discord, updates, diagnostics), then each
  // game's on game:<id>:* channels
  setupCoreSettingsHandlers()
  setupDiagnosticsHandlers(() => [...diagnosticSections(), notifyDiagnostics], scrubForReport)
  // "Report a problem": the report's text (scrubbed), copy, save
  setupReportHandlers({
    knownSecrets: () => [...knownSecretValues(), ...notifyStore().allWebhookUrls()],
    detections: gameDetections,
    diagnosticsOf,
    gameIds: () => GAME_MAINS.map(g => g.id),
    servers: async (gameId) => {
      const c = controllerOf(mainOf(gameId))
      if (!c) return []
      const list = await c.profiles()
      return Promise.all(list.map(async p => ({ id: p.id, name: p.name, state: await c.state(p.id).catch(() => undefined) })))
    },
    window: () => mainWindow,
  })
  setupDiscordHandlers()
  setupPlayitHandlers()
  setupUpdaterHandlers()
  // server alerts (bell, desktop, Discord, tray) before the games, so nothing they publish is missed
  setupNotify(() => mainWindow, join(__dirname, '../build/icon.png'), { headless: !!headless })
  setupGames()
  setupModHub()
  setupGameFirewallHandlers()
  setupRouterPorts()
  setupJoinAddressHandlers()
  // headless hosts this app is paired with, each in a pinned window of its own (desktop only)
  if (!headless) setupRemoteClient({ appWindow: () => mainWindow, icon: join(__dirname, '../build/icon.png') })
  gamesReady()
  // the update watcher reads the mod sets: only once half-done changes are put back
  void modRecoveryDone().then(() => startModWatch())
  // closing with game servers running asks first (stop them, keep them running, or cancel)
  // (or, with the tray's "keep servers running when the window closes", hides to the tray)
  // (a mod change still being made asks too: closing half way leaves half a mod until the next start)
  // (not in Steam's Game Mode: there's no tray to come back from, and Steam would think the app
  // still runs with nothing on screen)
  if (mainWindow) guardQuit(mainWindow, runningSupervised, { hideInstead: () => !gameMode.gameMode && hideToTrayOnClose(), busyWork: unfinishedWork, waitForWork: (maxMs: number) => modWorkIdle(maxMs, 250, () => busyJobs().some(j => !j.done)) })
  // Linux: logout, shutdown or a plain kill (SIGTERM, SIGHUP) can't be asked, so the servers
  // save and stop, then the app quits (headless has its own, below)
  if (!headless) stopOnSignals(runningSupervised)

  ipcMain.handle('network:checkUpnp', async (_event, port: unknown, publicIp: unknown) => {
    const n = Number(port)
    if (!Number.isInteger(n) || n < 1 || n > 65535) return { routerFound: false, routerExternalIp: null, cgnat: false, portOpen: null, summary: 'That port number is not valid.' }
    return checkUpnp(n, typeof publicIp === 'string' ? publicIp : null)
  })

  // Window control IPC
  ipcMain.on('window:minimize', () => mainWindow?.minimize())
  ipcMain.on('window:maximize', () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow?.maximize()
    }
  })
  ipcMain.on('window:close', () => mainWindow?.close())

  // "Start with Windows" (on Linux: when you log in, see platform/startup.ts). No argument: just read it
  ipcMain.handle('app:startWithWindows', async (_event, on?: boolean) => startAtLogin(typeof on === 'boolean' ? on : undefined))
  // why this copy can't start at login (it runs from a temp folder), null when it can
  ipcMain.handle('app:startupProblem', () => loginStartProblem())
  // a value an older version wrote gets the new name (and this exe, after the rename)
  void migrateLoginStart().catch(() => undefined)

  // Open external links in browser
  ipcMain.on('shell:openExternal', (_event, url: string) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
  })

  // "Get it on Steam": a steam:// link for one of the registry's games, or its store page on the
  // web when there's no Steam. Only ids a game descriptor names, never a URL from the window
  ipcMain.handle('hub:steam:open', async (_event, action: unknown, appId: unknown, web: unknown) => {
    const known = GAMES.some(g => g.steamAppId === appId || g.serverSteamAppId === appId)
    if (!validAppId(appId) || !known || !STEAM_ACTIONS.includes(action as SteamAction)) return false
    try {
      if (web === true) await shell.openExternal(steamStoreWebUrl(appId))
      else await shell.openExternal(steamClientUrl(action as SteamAction, appId))
      return true
    } catch {
      return false
    }
  })

  // Steam Deck / Game Mode, as found at start
  ipcMain.handle('hub:deck:info', () => gameMode)
  // Steam's on-screen keyboard for a text field the controller pressed A on. Only where Steam is
  // around the app, never a URL or program from the window (platform/gameMode.ts). True: asked
  // (Steam doesn't say whether it showed it)
  let keyboardAt = 0
  ipcMain.handle('hub:deck:keyboard', async () => {
    const req = keyboardRequest(gameMode, process.platform)
    if (!req || Date.now() - keyboardAt < KEYBOARD_GAP_MS) return false
    keyboardAt = Date.now()
    try {
      if ('url' in req) { await shell.openExternal(req.url); return true }
      const child = spawn(req.command, req.args, { detached: true, stdio: 'ignore' })
      child.on('error', e => console.log(`[app] Steam's keyboard: ${e.message}`))
      child.unref()
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('system:info', async () => {
    const os = await import('os')
    return { totalMemMb: Math.floor(os.totalmem() / 1024 / 1024), platform: process.platform }
  })

  // Open a folder in Explorer (env vars like %USERPROFILE% allowed). Only the app's own
  // folders, and never a file: a file would open with whatever program it belongs to
  ipcMain.handle('shell:openPath', async (_event, p: string) => {
    const folder = allowedFolder(p, [app.getPath('userData'), ...allOpenFolders()])
    if (!folder) return "That isn't one of the app's folders."
    return shell.openPath(folder)
  })

  // The app's own data folder (settings, each game's servers and logs), named in shared/brand.ts
  ipcMain.handle('shell:openAppData', async () => shell.openPath(app.getPath('userData')))

  // Open folder dialog
  ipcMain.handle('dialog:openFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory'],
    })
    // a folder picked here can then get the game server installed into it (steamcmd:installServer)
    if (!result.canceled) rememberPickedFolder(result.filePaths[0])
    return result.canceled ? null : result.filePaths[0]
  })

  // Open file dialog (for .ini import). The file picked can be read with fs:readFile after
  ipcMain.handle('dialog:openFile', async (_event, filters?: Electron.FileFilter[]) => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile'],
      filters: filters || [{ name: 'All Files', extensions: ['*'] }],
    })
    return result.canceled ? null : pick(result.filePaths[0])
  })

  // Read a file from disk and return its text content. Only the servers' config files and
  // files the user picked in a dialog (see allowedFile)
  ipcMain.handle('fs:readFile', async (_event, filePath: string) => {
    try {
      const { readFileSync } = await import('fs')
      const resolved = allowedFile(filePath, allConfigFolders(), pickedFiles)
      if (!resolved) return { success: false, message: "The app can't open that file." }
      const content = readFileSync(resolved, 'utf-8')
      // a file with a password the app keeps (Palworld's settings) opens in the Configs tab,
      // which masks it; never as raw text in the window
      if (holdsStoredSecret(content)) return { success: false, message: 'That file holds a password the app keeps. Open it from the Configs tab.' }
      return { success: true, content }
    } catch (error: unknown) {
      const msg = errorText(error)
      return { success: false, message: msg }
    }
  })

  // Write text content to a file (creates parent directories if needed). Same files as fs:readFile
  ipcMain.handle('fs:writeFile', async (_event, filePath: string, content: string) => {
    try {
      const { writeFileSync, mkdirSync } = await import('fs')
      const { dirname } = await import('path')
      const resolved = allowedFile(filePath, allConfigFolders(), pickedFiles)
      if (!resolved) return { success: false, message: "The app can't save to that file." }
      mkdirSync(dirname(resolved), { recursive: true })
      writeFileSync(resolved, String(content), 'utf-8')
      return { success: true }
    } catch (error: unknown) {
      const msg = errorText(error)
      return { success: false, message: msg }
    }
  })

  // Save file dialog
  ipcMain.handle('dialog:saveFile', async (_event, defaultName: string, filters?: Electron.FileFilter[]) => {
    const result = await dialog.showSaveDialog(mainWindow!, {
      defaultPath: defaultName,
      filters: filters || [{ name: 'All Files', extensions: ['*'] }],
    })
    return result.canceled || !result.filePath ? null : pick(result.filePath)
  })

  // headless: every handler is registered, now the browsers can come
  if (headless) {
    handleStopSignals(headless, runningSupervised)
    void startHeadless(headless, {
      staticDir: join(__dirname, '../dist'),
      knownFolders: gameKnownFolders,
      secretValues: () => [...knownSecretValues(), ...notifyStore().allWebhookUrls()],
    })
  }

  markStartup('setup')

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// what the quit question lists: mod changes, server downloads and backups being put back
// (mods/modWork.ts), and the jobs a server start waits for (process/busy.ts: PZ's game
// updates, rollbacks, wipes and folder moves)
const BUSY_WORK: Record<BusyKind, Work> = {
  'game-update': { kind: 'install', label: 'Updating a game server' },
  rollback: { kind: 'world', label: 'Rolling a world back' },
  wipe: { kind: 'world', label: 'Wiping a world' },
  'data-folder': { kind: 'world', label: 'Moving a world to its own folder' },
}
function unfinishedWork(): Work[] {
  const all = [...workRunning(), ...busyJobs().filter(j => !j.done).map(j => BUSY_WORK[j.kind])]
  return all.filter((w, i) => all.findIndex(x => x.kind === w.kind && x.label === w.label) === i)
}
