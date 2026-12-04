// The main-process side of the browser bridge (docs/HEADLESS.md "Transport"). Headless mode
// only; the desktop app never calls anything here.
//   - tapIpc: remembers every ipcMain.handle handler as it's registered (Electron has no public
//     way to call one), so a browser's invoke can reach the very same handler the window's would
//   - dispatcher: calls a handler (or emits an ipcMain.on channel) with an event object that
//     looks enough like Electron's: event.sender.send() goes back to the browser tab that asked
//   - forwardToRemote / setRemoteSink: what the main process sends to the window also goes to
//     the paired browsers (the senders in games.ts, notify, mods/hub.ts, updater and links call
//     forwardToRemote next to their webContents.send; it does nothing until a sink is set)
// The allowlist itself is channels.ts; the HTTP side is server.ts.

import type { CallContext, RemoteDispatch } from './server'

type Handler = (event: unknown, ...args: unknown[]) => unknown
type Listener = (event: unknown, ...args: unknown[]) => void

export interface IpcMainLike {
  handle(channel: string, fn: Handler): void
  removeHandler(channel: string): void
  listeners(channel: string): Function[]
}

const handlers = new Map<string, Handler>()
let tapped = false

export function tapIpc(ipc: IpcMainLike): void {
  if (tapped) return
  tapped = true
  const handle = ipc.handle.bind(ipc)
  const removeHandler = ipc.removeHandler.bind(ipc)
  ipc.handle = (channel: string, fn: Handler) => { handlers.set(channel, fn); return handle(channel, fn) }
  ipc.removeHandler = (channel: string) => { handlers.delete(channel); return removeHandler(channel) }
}

export function tappedChannels(): string[] {
  return [...handlers.keys()]
}

// for tests
export function resetTap(): void {
  handlers.clear()
  tapped = false
}

function fakeEvent(c: CallContext) {
  const sender = {
    id: -1,
    send: (channel: string, ...args: unknown[]) => c.reply(channel, args),
    isDestroyed: () => !c.alive(),
  }
  return { sender, senderFrame: null, frameId: -1, processId: -1, returnValue: undefined, reply: sender.send, remote: { device: c.device.name } }
}

export function dispatcher(ipc: IpcMainLike): RemoteDispatch {
  return {
    async invoke(channel, args, c) {
      const fn = handlers.get(channel)
      if (!fn) throw new Error(`No handler registered for '${channel}'`)
      return await fn(fakeEvent(c), ...args)
    },
    send(channel, args, c) {
      const event = fakeEvent(c)
      for (const l of ipc.listeners(channel) as Listener[]) {
        try { l(event, ...args) } catch (e) { console.error(`[remote] ${channel} listener failed`, e) }
      }
    },
  }
}

// ── events from the main process to the browsers ────────────────────────────

let sink: ((channel: string, args: unknown[]) => void) | null = null

export function setRemoteSink(fn: ((channel: string, args: unknown[]) => void) | null): void {
  sink = fn
}

// next to every webContents.send(channel, ...args) to the window; a no-op in the desktop app
export function forwardToRemote(channel: string, ...args: unknown[]): void {
  if (!sink) return
  try { sink(channel, args) } catch (e) { console.error('[remote] event not forwarded', e) }
}
