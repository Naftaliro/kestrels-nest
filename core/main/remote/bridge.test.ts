// The bridge reaches the very handlers ipcMain has, with an event whose sender answers the
// browser that asked; main-process events reach the browsers only once a sink is set.

import { describe, it, expect, beforeEach } from 'vitest'
import { EventEmitter } from 'events'
import { tapIpc, dispatcher, resetTap, tappedChannels, forwardToRemote, setRemoteSink, type IpcMainLike } from './bridge'
import type { CallContext } from './server'

class FakeIpc extends EventEmitter implements IpcMainLike {
  real = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
  handle(channel: string, fn: (e: unknown, ...a: unknown[]) => unknown) { this.real.set(channel, fn) }
  removeHandler(channel: string) { this.real.delete(channel) }
}

const ctx = (replies: Array<[string, unknown[]]>): CallContext => ({
  device: { id: 'd_000000000000', name: 'T', createdAt: 0, lastSeenAt: 0, role: 'full' },
  reply: (c, a) => replies.push([c, a]),
  alive: () => true,
})

describe('remote bridge', () => {
  beforeEach(() => { resetTap(); setRemoteSink(null) })

  it('calls handled channels through the tap, and the real ipcMain still gets them', async () => {
    const ipc = new FakeIpc()
    tapIpc(ipc)
    ipc.handle('a:b', async (e, x) => {
      ;(e as { sender: { send: (c: string, ...a: unknown[]) => void } }).sender.send('progress', 'half')
      return `got ${x}`
    })
    expect(ipc.real.has('a:b')).toBe(true)
    expect(tappedChannels()).toEqual(['a:b'])
    const replies: Array<[string, unknown[]]> = []
    const d = dispatcher(ipc)
    await expect(d.invoke('a:b', [1], ctx(replies))).resolves.toBe('got 1')
    expect(replies).toEqual([['progress', ['half']]])
    await expect(d.invoke('nope', [], ctx(replies))).rejects.toThrow(/No handler/)
    ipc.removeHandler('a:b')
    expect(tappedChannels()).toEqual([])
  })

  it('emits on() channels to their listeners', () => {
    const ipc = new FakeIpc()
    tapIpc(ipc)
    const seen: unknown[] = []
    ipc.on('diagnostics:reportError', (_e, where, msg) => seen.push([where, msg]))
    dispatcher(ipc).send('diagnostics:reportError', ['screen', 'oops'], ctx([]))
    expect(seen).toEqual([['screen', 'oops']])
  })

  it('forwards events only in headless mode (a sink is set)', () => {
    const got: unknown[] = []
    forwardToRemote('hub:mods:changed', 'valheim')
    expect(got).toEqual([])
    setRemoteSink((c, a) => got.push([c, a]))
    forwardToRemote('hub:mods:changed', 'valheim')
    expect(got).toEqual([['hub:mods:changed', ['valheim']]])
    setRemoteSink(null)
  })
})
