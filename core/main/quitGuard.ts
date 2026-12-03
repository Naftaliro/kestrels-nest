// Closing the app while game servers it started are running: ask what to do with them.
//   Stop servers (default)          each one saves and stops (its own graceful stop), then the app closes
//   Keep running in background      servers that can outlive the app keep going and are found
//                                   again on the next start; any that can't are stopped first
//   Cancel                          nothing happens
// Project Zomboid's servers (CustomServer) run in their own window by design and aren't asked about.

import { app, dialog, type BrowserWindow } from 'electron'
import { BRAND } from '../../shared/brand'
import type { ProcessSupervisor } from './process/supervisor'
import { QUIT_BUTTONS, quitChoice, quitPlan, quitQuestion } from './quitPlan'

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
export function guardQuit(win: BrowserWindow, running: () => RunningServer[], opts: { hideInstead?: () => boolean } = {}) {
  let decided = false
  let asking = false

  const ask = async (): Promise<boolean> => {
    const list = running()
    if (!list.length) return true
    if (asking) return false
    asking = true
    try {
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
    } finally {
      asking = false
    }
  }

  win.on('close', (e) => {
    if (decided || !running().length) return
    e.preventDefault()
    if (opts.hideInstead?.()) { win.hide(); return }
    void ask().then(ok => { if (ok) { decided = true; app.quit() } })
  })
  app.on('before-quit', (e) => {
    if (decided || win.isDestroyed() || !running().length) return
    e.preventDefault()
    void ask().then(ok => { if (ok) { decided = true; app.quit() } })
  })
}
