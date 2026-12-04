// The notification service: everything published on the alert bus goes where the settings
// say (shared/notify/settings.ts routeAlert):
//   the bell        notification history, unread count, a pop-up (core/ui/notify)
//   the desktop     the system's notifications (Windows toasts, libnotify on Linux); a click
//                   brings the app up on that game's server
//   Discord         each matching webhook, through the polite queue (discordQueue.ts)
// plus the tray icon and the IPC the window's alert settings use (hub:notify:*).

import { app, BrowserWindow, ipcMain, Notification } from 'electron'
import { alerts } from './bus'
import type { HistoryItem } from './store'
import { theStore, settings, save, onSettingsChanged, newTargetId } from './state'
import { DiscordQueue } from './discordQueue'
import { httpsWebhookPost } from './discordPost'
import { AppTray, type TrayServer } from './tray'
import { recordAppError, type GameSection } from '../diagnostics'
import { controllerOf } from '../games'
import { GAME_MAINS } from '../../../games/main'
import { gameById } from '../../../games/index'
import { BRAND } from '../../../shared/brand'
import { alertText, testEmbed, webhookBody } from '../../../shared/notify/format'
import { parseWebhookUrl, maskWebhook, webhookProblem, scrubWebhooks } from '../../../shared/notify/webhook'
import { classify, resultMessage } from './discordQueue'
import { applyNotifyPatch, applyTargetPatch, discordDefaults, routeAlert, type WebhookTarget } from '../../../shared/notify/settings'
import type { AlertEvent } from '../../../shared/notify/events'
import { forwardToRemote } from '../remote/bridge'

const gameName = (id: string) => gameById(id)?.name || id

let queue: DiscordQueue | null = null
let tray: AppTray | null = null
let getWindow: () => BrowserWindow | null = () => null
let appIcon = ''
// headless mode: no tray icon and no desktop notifications (nobody is at the host's screen)
let noDesktop = false
// desktop notifications are kept until closed: one that's garbage collected loses its click
const shown = new Set<Notification>()

function send(channel: string, ...args: unknown[]) {
  const w = getWindow()
  if (w && !w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send(channel, ...args)
  // headless mode: to the paired browsers too (no-op otherwise)
  forwardToRemote(channel, ...args)
}

// brings the window up, on a game's server when there is one
export function showWindow(target?: { gameId: string; profileId?: string }) {
  const w = getWindow()
  if (!w || w.isDestroyed()) return
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
  if (target) send('hub:notify:open', target)
}

// a webhook's last result, kept so the settings can show "Discord says this link is gone"
function noteResult(targetId: string, ok: boolean, message?: string) {
  const s = settings()
  const t = s.webhooks.find(w => w.id === targetId)
  if (!t) return
  const lastError = ok ? undefined : message
  if (t.lastError === lastError) return
  save({ ...s, webhooks: s.webhooks.map(w => w.id === targetId ? { ...w, lastError } : w) })
}

function theQueue(): DiscordQueue {
  if (!queue) queue = new DiscordQueue({ post: httpsWebhookPost, username: BRAND.shortName, gameName, onResult: noteResult })
  return queue
}

function desktop(item: HistoryItem) {
  if (noDesktop) return
  try {
    if (!Notification.isSupported()) return
    const n = new Notification({
      title: item.title,
      body: item.body || gameName(item.event.gameId),
      ...(appIcon ? { icon: appIcon } : {}),
      silent: item.tone !== 'danger',
      ...(process.platform === 'linux' ? { urgency: item.tone === 'danger' ? 'critical' as const : 'normal' as const } : {}),
    })
    shown.add(n)
    n.on('click', () => showWindow({ gameId: item.event.gameId, ...(item.event.profileId ? { profileId: item.event.profileId } : {}) }))
    n.on('close', () => shown.delete(n))
    n.show()
    // some Linux notification daemons never say "closed"
    setTimeout(() => shown.delete(n), 10 * 60_000).unref?.()
  } catch (e) {
    recordAppError('desktop notification', e)
  }
}

function deliver(e: AlertEvent) {
  const s = settings()
  const w = getWindow()
  const route = routeAlert(e, s, { now: new Date(), windowFocused: !!w && !w.isDestroyed() && w.isVisible() && w.isFocused() })
  if (route.center) {
    const text = alertText(e, gameName(e.gameId))
    const item = theStore().add({ at: Date.now(), event: e, title: text.title, body: text.body, tone: text.tone })
    send('hub:notify:new', { item, toast: route.toast, unread: theStore().unread() })
    if (route.desktop) desktop(item)
  }
  for (const t of route.webhooks) {
    const url = theStore().webhookUrl(t.id)
    if (url) theQueue().enqueue({ id: t.id, url }, e)
  }
  if (e.kind.startsWith('server-')) void tray?.refresh()
}

// ── the tray ───────────────────────────────────────────────────────────────

async function runningServers(): Promise<TrayServer[]> {
  const out: TrayServer[] = []
  for (const main of GAME_MAINS) {
    const c = (() => { try { return controllerOf(main) } catch { return null } })()
    if (!c) continue
    try {
      for (const p of await c.profiles()) {
        const state = await c.state(p.id)
        if (state === 'starting' || state === 'running' || state === 'stopping') out.push({ gameId: main.id, gameName: gameName(main.id), profileId: p.id, name: p.name, state })
      }
    } catch { /* that game's list isn't readable right now */ }
  }
  return out
}

// closing the window hides it to the tray instead (quitGuard asks this), when the user chose
// "keep servers running when the window closes" and the tray is there to bring it back
let toldAboutTray = false
export function hideToTrayOnClose(): boolean {
  const s = settings()
  const yes = s.tray && s.keepRunningOnClose && !!tray?.enabled
  if (yes && !toldAboutTray) {
    toldAboutTray = true
    tray?.balloon(`${BRAND.shortName} is still running`, 'Your servers keep going. Open the app or stop them from this icon.')
  }
  return yes
}

export const notifyDiagnostics: GameSection = {
  title: 'Alerts',
  run: async () => {
    const s = settings()
    const on = Object.entries(s.events).filter(([, v]) => v).map(([k]) => k)
    return {
      lines: [
        `events on: ${on.join(', ') || 'none'}`,
        `pop-ups: ${s.toasts ? 'on' : 'off'}, desktop: ${s.desktop ? 'on' : 'off'}${Notification.isSupported() ? '' : ' (not supported here)'}, quiet hours: ${s.quietHours.enabled ? `${s.quietHours.from}-${s.quietHours.to}` : 'off'}`,
        `tray: ${s.tray ? 'on' : 'off'}, keep running on close: ${s.keepRunningOnClose ? 'on' : 'off'}`,
        `webhook links stored ${theStore().secretsEncrypted() ? 'encrypted' : 'as plain text (no keyring)'}`,
        ...s.webhooks.map(t => `discord ${t.gameId}${t.profileId ? `/${t.profileId}` : ''}: ${t.enabled ? 'on' : 'off'}, ${t.masked}${t.lastError ? `, last error: ${scrubWebhooks(t.lastError)}` : ''}${queue?.isGone(t.id) ? ' (gone)' : ''}`),
      ],
      secrets: theStore().allWebhookUrls(),
    }
  },
}

// ── IPC ────────────────────────────────────────────────────────────────────

const view = () => ({ settings: settings(), unread: theStore().unread(), encrypted: theStore().secretsEncrypted(), desktopSupported: Notification.isSupported() })

async function postTest(url: string, label: string): Promise<{ success: boolean; message: string }> {
  const r = await httpsWebhookPost(url, webhookBody([testEmbed(label, BRAND.shortName)], BRAND.shortName))
  if (classify(r) === 'ok') return { success: true, message: 'Sent! Check your Discord channel.' }
  return { success: false, message: resultMessage(r) || "It didn't go through." }
}

export function setupNotify(win: () => BrowserWindow | null, iconPath: string, opts: { headless?: boolean } = {}) {
  getWindow = win
  appIcon = iconPath
  noDesktop = opts.headless === true
  // Windows shows notifications under the app's id (the installer's shortcut has the same one)
  if (process.platform === 'win32') app.setAppUserModelId(BRAND.appId)

  alerts.subscribe(e => deliver(e))
  onSettingsChanged(s => {
    if (!noDesktop) tray?.setEnabled(s.tray)
    send('hub:notify:settings', s)
  })

  tray = new AppTray({
    iconPath,
    servers: runningServers,
    showWindow: () => showWindow(),
    openServer: (gameId, profileId) => showWindow({ gameId, profileId }),
    stopServer: async (gameId, profileId) => {
      const main = GAME_MAINS.find(g => g.id === gameId)
      const c = main ? controllerOf(main) : null
      await c?.stop(profileId).catch(e => recordAppError('tray stop', e))
      void tray?.refresh()
    },
    // the window comes up first: the question about running servers is asked on it
    quit: () => { showWindow(); app.quit() },
  })
  if (!noDesktop) tray.setEnabled(settings().tray)

  // the last alerts ("stopped", from the quit question) still reach Discord: quitting waits up
  // to 3 s for them, once
  let flushed = false
  app.on('will-quit', (e) => {
    theStore().flushHistory()
    if (flushed || !queue || queue.isIdle()) return
    flushed = true
    e.preventDefault()
    void queue.flush(3_000).finally(() => app.quit())
  })

  ipcMain.handle('hub:notify:get', async () => view())
  ipcMain.handle('hub:notify:set', async (_e, patch: unknown) => { save(applyNotifyPatch(settings(), patch)); return view() })
  ipcMain.handle('hub:notify:history', async () => ({ items: theStore().list(), unread: theStore().unread() }))
  ipcMain.handle('hub:notify:read', async (_e, ids: unknown) => {
    theStore().markRead(Array.isArray(ids) ? ids.filter((i): i is number => typeof i === 'number') : undefined)
    return { unread: theStore().unread() }
  })
  ipcMain.handle('hub:notify:clear', async () => { theStore().clear(); return { unread: 0 } })

  // what an alert looks like, from Settings ("Show an example")
  ipcMain.handle('hub:notify:example', async () => {
    const e: AlertEvent = { gameId: GAME_MAINS[0]?.id || 'pz', kind: 'player-joined', serverName: 'Example server', player: 'A friend', online: 1 }
    const text = alertText(e, gameName(e.gameId))
    const item = theStore().add({ at: Date.now(), event: e, title: `Example: ${text.title}`, body: text.body, tone: text.tone })
    send('hub:notify:new', { item, toast: settings().toasts, unread: theStore().unread() })
    if (settings().desktop) desktop(item)
    return { success: true }
  })

  // ── Discord webhooks. The window sends a link once; it only ever gets it back masked ──
  ipcMain.handle('hub:notify:webhook:add', async (_e, input: unknown) => {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const url = typeof i.url === 'string' ? i.url : ''
    const parsed = parseWebhookUrl(url)
    if (!parsed) return { success: false, message: webhookProblem(url) || "That isn't a webhook link." }
    const game = typeof i.gameId === 'string' ? gameById(i.gameId) : undefined
    if (!game) return { success: false, message: 'Pick a game first.' }
    const profileId = typeof i.profileId === 'string' && i.profileId ? i.profileId.slice(0, 64) : undefined
    const id = newTargetId()
    const target: WebhookTarget = {
      id, gameId: game.id, ...(profileId ? { profileId } : {}), enabled: true, events: discordDefaults(), masked: maskWebhook(parsed.url),
      label: typeof i.label === 'string' && i.label.trim() ? i.label.trim().slice(0, 80) : profileId ? 'Server' : `All ${game.name} servers`,
    }
    theStore().setWebhookUrl(id, parsed.url)
    save({ ...settings(), webhooks: [...settings().webhooks, target] })
    return { success: true, target, ...view() }
  })
  ipcMain.handle('hub:notify:webhook:update', async (_e, id: unknown, patch: unknown) => {
    const s = settings()
    if (!s.webhooks.some(t => t.id === id)) return { success: false, message: 'That webhook is gone.' }
    save({ ...s, webhooks: s.webhooks.map(t => t.id === id ? applyTargetPatch(t, patch) : t) })
    return { success: true, ...view() }
  })
  ipcMain.handle('hub:notify:webhook:replace', async (_e, id: unknown, url: unknown) => {
    const s = settings()
    const t = s.webhooks.find(w => w.id === id)
    if (!t) return { success: false, message: 'That webhook is gone.' }
    const parsed = parseWebhookUrl(url)
    if (!parsed) return { success: false, message: webhookProblem(typeof url === 'string' ? url : '') || "That isn't a webhook link." }
    theStore().setWebhookUrl(t.id, parsed.url)
    queue?.drop(t.id)
    save({ ...s, webhooks: s.webhooks.map(w => w.id === t.id ? { ...w, masked: maskWebhook(parsed.url), lastError: undefined } : w) })
    return { success: true, ...view() }
  })
  ipcMain.handle('hub:notify:webhook:remove', async (_e, id: unknown) => {
    const s = settings()
    if (typeof id !== 'string') return { success: false, message: 'That webhook is gone.' }
    queue?.drop(id)
    theStore().removeWebhookUrl(id)
    save({ ...s, webhooks: s.webhooks.filter(t => t.id !== id) })
    return { success: true, ...view() }
  })
  // "Send test message": a saved webhook by id, or a link being typed (not saved yet)
  ipcMain.handle('hub:notify:webhook:test', async (_e, ref: unknown) => {
    const r = (ref && typeof ref === 'object' ? ref : {}) as Record<string, unknown>
    if (typeof r.id === 'string') {
      const t = settings().webhooks.find(w => w.id === r.id)
      const url = t && theStore().webhookUrl(t.id)
      if (!t || !url) return { success: false, message: 'Paste the webhook link again: it could not be read on this computer.' }
      const out = await postTest(url, t.label)
      noteResult(t.id, out.success, out.success ? undefined : out.message)
      return out
    }
    const parsed = parseWebhookUrl(r.url)
    if (!parsed) return { success: false, message: webhookProblem(typeof r.url === 'string' ? r.url : '') || "That isn't a webhook link." }
    return postTest(parsed.url, typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 80) : 'This server')
  })
}
