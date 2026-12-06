import { describe, it, expect, vi, afterEach } from 'vitest'
import { httpRequest, stallWatch, STALL } from './http'

describe('the app\'s https requests', () => {
  it('refuses plain http and hosts the caller did not allow, before connecting', async () => {
    await expect(httpRequest('http://thunderstore.io/')).rejects.toThrow(/https/)
    await expect(httpRequest('https://example.com/', { allowHosts: /(^|\.)thunderstore\.io$/ })).rejects.toThrow(/isn't a site/)
    await expect(httpRequest('not a url')).rejects.toThrow(/Bad address/)
  })
})

describe('a download that only trickles', () => {
  afterEach(() => { vi.useRealTimers() })

  it('stops one that gets less than the floor in a minute, even though bytes keep coming', () => {
    vi.useFakeTimers()
    const stalled = vi.fn()
    const w = stallWatch(stalled)
    // a byte every 5 s: never idle long enough for the idle timeout
    for (let s = 0; s < 70; s += 5) { w.add(1); vi.advanceTimersByTime(5_000) }
    expect(stalled).toHaveBeenCalledTimes(1)
    w.stop()
  })

  it('lets a slow but working one go on as long as it takes', () => {
    vi.useFakeTimers()
    const stalled = vi.fn()
    const w = stallWatch(stalled)
    // 2 KB/s for half an hour (a 3.6 MB file on a very slow line)
    for (let s = 0; s < 1800; s++) { w.add(2048); vi.advanceTimersByTime(1_000) }
    expect(stalled).not.toHaveBeenCalled()
    w.stop()
    expect(STALL.minBytes / (STALL.windowMs / 1000)).toBeLessThanOrEqual(1024)
  })

  it('counts each minute on its own: a fast start does not carry a later stall', () => {
    vi.useFakeTimers()
    const stalled = vi.fn()
    const w = stallWatch(stalled)
    w.add(50 * 1024 * 1024)
    vi.advanceTimersByTime(60_000)
    expect(stalled).not.toHaveBeenCalled()
    vi.advanceTimersByTime(61_000)
    expect(stalled).toHaveBeenCalledTimes(1)
    w.stop()
  })

  it('stops watching once the body is in', () => {
    vi.useFakeTimers()
    const stalled = vi.fn()
    const w = stallWatch(stalled)
    w.stop()
    vi.advanceTimersByTime(10 * 60_000)
    expect(stalled).not.toHaveBeenCalled()
  })
})

describe('collecting a body', () => {
  const bytes = (n: number, seed = 1) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255))
  const owns = (u: Uint8Array) => u.byteOffset === 0 && u.buffer.byteLength === u.byteLength
  const pieces = (b: Buffer, size: number) => Array.from({ length: Math.ceil(b.length / size) }, (_, i) => b.subarray(i * size, (i + 1) * size))

  it('gives back exactly what arrived, in memory of its own, whatever the site said about its size', async () => {
    const { BodyCollector } = await import('./http')
    const big = bytes(300_000)
    for (const [said, data] of [
      [300_000, big],              // told the size, got it
      [null, big],                 // no size given
      [200_000, big],              // got more than it said
      [400_000, big],              // got less than it said
      [100, bytes(100)],           // small
      [null, bytes(10)],
      [null, Buffer.alloc(0)],
    ] as Array<[number | null, Buffer]>) {
      const c = new BodyCollector(said)
      for (const p of pieces(data, 16_384)) c.add(p)
      const r = c.result()
      expect(Buffer.from(r).equals(data)).toBe(true)
      expect(owns(r)).toBe(true)
    }
  })
})
