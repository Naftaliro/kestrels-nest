// Closing the app while game servers it started are running: ask what to do with them.
//   Stop servers (default)          each one saves and stops (its own graceful stop), then the app closes
//   Keep running in background      servers that can outlive the app keep going and are found
//                                   again on the next start; any that can't are stopped first
//   Cancel                          nothing happens
// Project Zomboid's servers (CustomServer) run in their own window by design and aren't asked about.

import { app, dialog, type BrowserWindow } from 'electron'
import { BRAND } from '../../shared/brand'
import type { ProcessSupervisor } from './process/supervisor'
import { BUSY_BUTTONS, QUIT_BUTTONS, busyChoice, busyQuestion, quitChoice, quitPlan, quitQuestion } from './quitPlan'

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
// busyWork: mod changes being made right now (core/main/mods/modWork.ts); closing half way
// asks too, and waitForWork lets "Finish first" wait for them
export interface GuardOptions {
  hideInstead?: () => boolean
  busyWork?: () => string[]
  waitForWork?: (maxMs: number) => Promise<boolean>
}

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
    if (decided || !anything()) return
    e.preventDefault()
    if (opts.hideInstead?.() && running().length && !busy().length) { win.hide(); return }
    void ask().then(ok => { if (ok) { decided = true; app.quit() } })
  })
  app.on('before-quit', (e) => {
    if (decided || win.isDestroyed() || !anything()) return
    e.preventDefault()
    void ask().then(ok => { if (ok) { decided = true; app.quit() } })
  })
}
