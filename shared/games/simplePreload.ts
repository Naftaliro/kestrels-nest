// The preload API most games need (window.hub.games.<id>): invoke a game:<id>:* channel, and
// listen to the game's events. The ipcRenderer handed in is already scoped to the game; every
// handler on the main side checks its own arguments.

import type { GameIpcRenderer } from './types'

export function simpleGamePreload(ipc: GameIpcRenderer) {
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
