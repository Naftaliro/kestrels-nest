// The main process's side of the startup timing line (shared/startupTiming.ts): marks taken
// as it starts, and the window's own, logged once when the library is ready.

import { ipcMain } from 'electron'
import { performance } from 'perf_hooks'
import { startupLine, windowMarks, type MainMark } from '../../shared/startupTiming'

const marks: Partial<Record<MainMark, number>> = {}
let logged = false

// ms since the main process started; the first mark of a name counts
export function markStartup(name: MainMark): void {
  if (marks[name] === undefined) marks[name] = performance.now()
}

export function setupStartupTiming(): void {
  ipcMain.on('diagnostics:startup', (_event, t: unknown) => {
    if (logged) return
    logged = true
    console.log(startupLine(marks, windowMarks(t, performance.timeOrigin)))
  })
}
