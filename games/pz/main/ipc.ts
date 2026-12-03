// Project Zomboid's IPC. The Knox code registers its handlers with `ipcMain.handle('server:start',
// ...)` as it always did; this ipcMain is the namespaced one the core hands the game
// (GameIpcMain), so the channel really is game:pz:server:start. bindIpc runs once, from
// registerIpc in index.ts, before any setup*Handlers.

import { BrowserWindow } from 'electron'
import type { GameIpcMain } from '../../../shared/games/types'
import { gameChannel } from '../../../shared/games/ipc'

export const PZ_ID = 'pz'

let bound: GameIpcMain | null = null

export function bindIpc(ipc: GameIpcMain) {
  bound = ipc
}

function ipc(): GameIpcMain {
  if (!bound) throw new Error('PZ IPC used before the core registered it')
  return bound
}

export const ipcMain = {
  handle: (channel: string, fn: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown) => ipc().handle(channel, fn as (event: unknown, ...args: any[]) => unknown),
  on: (channel: string, fn: (event: Electron.IpcMainEvent, ...args: any[]) => void) => ipc().on(channel, fn as (event: unknown, ...args: any[]) => void),
  // an event to the window, on this game's namespace
  send: (channel: string, ...args: unknown[]) => { if (bound) bound.send(channel, ...args) },
}

// A channel the window made up (progress for one SteamCMD run) on this game's namespace. Only
// the shapes the PZ preload makes are let through
export function pzReplyChannel(channel: unknown): string {
  // anything else goes nowhere (no listener has that name)
  if (typeof channel !== 'string' || !/^steamcmd:(progress|mods):[0-9.:]+$/.test(channel)) return gameChannel(PZ_ID, 'steamcmd:ignored')
  return gameChannel(PZ_ID, channel)
}

// the app's window, the parent of dialogs the game opens
export function appWindow(): BrowserWindow {
  return BrowserWindow.getAllWindows().find(w => !w.isDestroyed())!
}
