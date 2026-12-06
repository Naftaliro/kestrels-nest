import { describe, it, expect } from 'vitest'
import { isValidElement, type ReactElement } from 'react'
import { lazyScreens } from './lazyScreens'

function Play(props: { label: string }) { return props.label }
const chunk = { Play, useStore: { name: 'store' } }

// what a stand-in does when React renders it: an element, or a thrown promise (suspend) or error
function render(C: (p: any) => unknown, props: object): { el?: ReactElement; thrown?: unknown } {
  try { return { el: C(props) as ReactElement } } catch (e) { return { thrown: e } }
}

describe('lazyScreens', () => {
  it('loads the chunk once, however many screens and callers ask', async () => {
    let loads = 0
    const s = lazyScreens(async () => { loads++; return chunk })
    const a = s.component('Play')
    const b = s.component('Play')
    expect(s.loaded()).toBeNull()
    await Promise.all([s.preload(), s.preload()])
    expect(loads).toBe(1)
    expect(s.loaded()).toBe(chunk)
    // once in, both stand-ins render the real component right away (no suspending)
    for (const C of [a, b]) {
      const r = render(C as any, { label: 'go' })
      expect(isValidElement(r.el)).toBe(true)
      expect(r.el!.type).toBe(Play)
      expect(r.el!.props).toEqual({ label: 'go' })
    }
  })

  it('suspends until the chunk is in (a promise React waits on)', async () => {
    let done!: (m: typeof chunk) => void
    const s = lazyScreens(() => new Promise<typeof chunk>(r => { done = r }))
    const C = s.component('Play')
    const r = render(C as any, { label: 'x' })
    expect(r.thrown).toBeInstanceOf(Promise)
    done(chunk)
    await r.thrown
    expect(render(C as any, { label: 'x' }).el!.type).toBe(Play)
  })

  it('runs an action now when the chunk is in, else once it is', async () => {
    const s = lazyScreens(async () => chunk)
    const seen: string[] = []
    s.withScreens(m => seen.push(m.useStore.name))
    // not loaded yet: not run in the same tick
    expect(seen).toEqual([])
    await s.preload()
    await Promise.resolve()
    expect(seen).toEqual(['store'])
    s.withScreens(m => seen.push(`now ${m.useStore.name}`))
    expect(seen).toEqual(['store', 'now store'])
  })

  it('a chunk that fails to load: the screen throws the error, and the next try loads again', async () => {
    let tries = 0
    const s = lazyScreens(async () => { tries++; if (tries === 1) throw new Error('chunk missing'); return chunk })
    const C = s.component('Play')
    const first = render(C as any, {})
    await expect(first.thrown).rejects.toThrow('chunk missing')
    // React renders again after the promise settles: now the error, for the ErrorBoundary
    expect((render(C as any, {}).thrown as Error).message).toBe('chunk missing')
    // the ErrorBoundary's Reload renders it again: a new load
    const again = render(C as any, {})
    await again.thrown
    expect(tries).toBe(2)
    expect(render(C as any, {}).el!.type).toBe(Play)
  })
})
