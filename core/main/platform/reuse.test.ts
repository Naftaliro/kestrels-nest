import { describe, it, expect } from 'vitest'
import { reuseFor } from './reuse'

describe('reuseFor', () => {
  it('asks once for callers at the same time and within the time it stands', async () => {
    let t = 1000
    let asked = 0
    const steam = reuseFor(60_000, async () => { asked++; return 'C:\\Steam' }, () => t)
    const [a, b] = await Promise.all([steam(), steam()])
    expect([a, b, asked]).toEqual(['C:\\Steam', 'C:\\Steam', 1])
    t += 59_999
    expect(await steam()).toBe('C:\\Steam')
    expect(asked).toBe(1)
  })

  it('asks again once the answer is old', async () => {
    let t = 0
    let asked = 0
    const look = reuseFor(10, async () => ++asked, () => t)
    expect(await look()).toBe(1)
    t = 10
    expect(await look()).toBe(2)
    t = 15
    expect(await look()).toBe(2)
  })

  it('keeps "nothing there" like any answer', async () => {
    let asked = 0
    const look = reuseFor(1000, async () => { asked++; return null }, () => 0)
    expect(await look()).toBeNull()
    expect(await look()).toBeNull()
    expect(asked).toBe(1)
  })

  it("doesn't keep a failure: the next call asks again", async () => {
    let asked = 0
    const look = reuseFor(1000, async () => { asked++; if (asked === 1) throw new Error('busy'); return 'ok' }, () => 0)
    await expect(look()).rejects.toThrow('busy')
    expect(await look()).toBe('ok')
    expect(asked).toBe(2)
  })
})
