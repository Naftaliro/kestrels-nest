// Closing the app while game servers it started are running: ask what to do with them.
//   Stop servers (default)          each one saves and stops (its own graceful stop), then the app closes
//   Keep running in background      servers that can outlive the app keep going and are found
//                                   again on the next start; any that can't are stopped first
//   Cancel                          nothing happens
// Project Zomboid's servers (CustomServer) run in their own window by design and aren't asked about.
// Linux, told to stop by a signal (logout, shutdown, kill): nobody can answer, so Stop servers
// without asking (stopOnSignals, below).

import { app, dialog, BrowserWindow } from 'electron'
import { BRAND } from '../../shared/brand'
import type { ProcessSupervisor } from './process/supervisor'
import type { Work } from './mods/modWork'
import { BUSY_BUTTONS, QUIT_BUTTONS, busyChoice, busyQuestion, quitChoice, quitPlan, quitQuestion, signalStop } from './quitPlan'

export interface RunningServer {
  gameId: string
  gameName: string
  profileId: string
  detachable: boolean
  supervisor: ProcessSupervisor
  // the name the user gave it, when known
  label?: string
}

// The window's close button and app.quit() both come through here. hideInstead: the user
// turned on "keep servers running when the window closes" (tray, core/main/notify): the close
// button then hides the window to the tray while servers run; quitting still asks
// busyWork: work going on right now (mod changes, server downloads, backups being put back:
// core/main/mods/modWork.ts); closing half way asks too, and waitForWork lets "Finish first"
// wait for it
export interface GuardOptions {
  hideInstead?: () => boolean
  busyWork?: () => Array<string | Work>
  waitForWork?: (maxMs: number) => Promise<boolean>
}

// stopOnSignals: a signal came (the servers are being stopped), and it's done (quit now; the
// questions below are skipped)
let stoppingBySignal = false
let decidedBySignal = false

export function guardQuit(win: BrowserWindow, running: () => RunningServer[], opts: GuardOptions = {}) {
  let decided = false
  let asking = false
  const busy = () => opts.busyWork?.() || []
  const anything = () => running().length > 0 || busy().length > 0

  const askBusy = async (): Promise<boolean> => {
    const work = busy()
    if (!work.length) return true
    const q = busyQuestion(work)
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', title: BRAND.shortName, message: q.message, detail: q.detail,
      buttons: [...BUSY_BUTTONS], defaultId: 0, cancelId: 2, noLink: true,
    })
    const choice = busyChoice(response)
    if (choice === 'cancel') return false
    if (choice === 'wait') await opts.waitForWork?.(30 * 60_000)
    return true
  }

  const ask = async (): Promise<boolean> => {
    if (asking) return false
    asking = true
    try {
      if (!(await askBusy())) return false
      return await askServers()
    } finally {
      asking = false
    }
  }

  const askServers = async (): Promise<boolean> => {
    const list = running()
    if (!list.length) return true
    const q = quitQuestion(list)
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', title: BRAND.shortName, message: q.message, detail: q.detail,
      buttons: [...QUIT_BUTTONS], defaultId: 0, cancelId: 2, noLink: true,
    })
    const choice = quitChoice(response)
    if (choice === 'cancel') return false
    const plan = quitPlan(list, choice)
    // the window goes away right away; the servers save in the background (a few seconds)
    win.hide()
    for (const r of plan.keep) r.supervisor.release(r.profileId)
    const stopping = Promise.all(plan.stop.map(r => r.supervisor.stop(r.profileId).catch(() => undefined)))
    await Promise.race([stopping, new Promise(resolve => setTimeout(resolve, 90_000))])
    return true
  }

  win.on('close', (e) => {
    if (decided || decidedBySignal || !anything()) return
    e.preventDefault()
    if (opts.hideInstead?.() && running().length && !busy().length) { win.hide(); return }
    void ask().then(ok => { if (ok) { decided = true; app.quit() } })
  })
  app.on('before-quit', (e) => {
    if (decided || decidedBySignal || win.isDestroyed() || !anything()) return
    e.preventDefault()
    void ask().then(ok => { if (ok) { decided = true; app.quit() } })
  })
}

// Linux, the desktop app: SIGTERM or SIGHUP (logout or shutdown: systemd stops the scope the
// desktop started the app in, or a plain `kill`). Nobody can answer the question then, so the
// default answer, Stop servers, without asking (quitPlan.ts, signalStop). The servers are in
// scopes of their own ordered after the app's (process/systemdScope.ts), so systemd waits for
// this before it signals them. Windows: unchanged (no such signals)
export function stopOnSignals(running: () => RunningServer[], log: (line: string) => void = l => console.log(`[quit] ${l}`)): void {
  if (process.platform !== 'linux') return
  const onSignal = signalStop({
    running,
    log,
    hide: () => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.hide() },
    quit: () => { decidedBySignal = true; app.quit() },
  })
  // nothing else quits the app before the servers are stopped (the window's renderer may be
  // gone, see below)
  app.on('before-quit', e => { if (stoppingBySignal && !decidedBySignal) e.preventDefault() })
  for (const sig of ['SIGTERM', 'SIGHUP'] as const) process.on(sig, () => {
    // systemd signals every process in the app's scope at once, Chromium's helpers too. With
    // its zygote gone the GPU process can't be started again, and after three failed tries
    // Chromium quits on the spot ("GPU process isn't usable. Goodbye.", seen in WSL), 10 ms
    // into the servers' stop. From now on it doesn't give up; the app is closing anyway. (It
    // keeps one core busy trying until the app quits; closing the windows doesn't stop that,
    // tested in WSL)
    app.commandLine.appendSwitch('disable-gpu-process-crash-limit')
    stoppingBySignal = true
    void onSignal(sig)
  })
}
