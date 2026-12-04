// Satisfactory's preload API (window.hub.games.satisfactory). The ipcRenderer handed in is scoped to
// game:satisfactory:*; every handler on the main side checks its own arguments.

import type { GameIpcRenderer } from '../../shared/games/types'

export function satisfactoryPreload(ipc: GameIpcRenderer) {
  return {
    invoke: (channel: string, ...args: unknown[]) => ipc.invoke(channel, ...args),
    // returns the function that stops listening
    on: (channel: string, fn: (...args: unknown[]) => void) => {
      const listener = (_e: unknown, ...args: unknown[]) => fn(...args)
      ipc.on(channel, listener)
      return () => ipc.removeListener(channel, listener)
    },
  }
}
