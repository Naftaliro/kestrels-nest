// A game's screens as a chunk of their own (docs/PERFORMANCE.md): the library doesn't load or
// parse any game's pages; a game's code loads the first time one of its screens is shown, or
// ahead of that (preload: pointing at the game in the sidebar). A game's ui/index.ts keeps its
// GameUi object, with stand-ins from here for the components:
//
//   const s = lazyScreens(() => import('./screens'))
//   export const fooUi: GameUi = { id: 'foo', Root: s.component('Root'), ..., preload: s.preload }
//
// Once the chunk is in, a stand-in renders the real component right away (no Suspense
// fallback, no extra frame); before that it suspends, so whatever shows it needs a <Suspense>
// above it (GamePage, Settings and the setup guide have one).

import type { ComponentProps, ComponentType } from 'react'

type ComponentKeys<M> = { [K in keyof M]: M[K] extends ComponentType<any> ? K : never }[keyof M]

export interface LazyScreens<M> {
  // starts loading the chunk (once); resolves with it
  preload(): Promise<M>
  // a stand-in for one of the chunk's components
  component<K extends ComponentKeys<M>>(key: K): ComponentType<ComponentProps<M[K] & ComponentType<any>>>
  // runs fn with the chunk: now when it's loaded (so an action stays synchronous, as before),
  // else as soon as it is
  withScreens(fn: (m: M) => void): void
  // the chunk, when it's loaded
  loaded(): M | null
}

export function lazyScreens<M>(load: () => Promise<M>): LazyScreens<M> {
  let mod: M | null = null
  let pending: Promise<M> | null = null
  let failed: unknown = null

  const preload = () => (pending ??= load().then(
    m => { mod = m; return m },
    e => { failed = e; pending = null; throw e },
  ))

  const component = <K extends ComponentKeys<M>>(key: K) => {
    function Screen(props: ComponentProps<M[K] & ComponentType<any>>) {
      if (mod) {
        const C = mod[key] as ComponentType<any>
        return <C {...props} />
      }
      // the chunk didn't load: the ErrorBoundary around the screen says so (Reload tries again)
      if (failed) { const e = failed; failed = null; throw e }
      // suspend until it's in (what React.lazy does)
      throw preload()
    }
    Screen.displayName = `Lazy(${String(key)})`
    return Screen
  }

  return {
    preload,
    component,
    withScreens: fn => { if (mod) fn(mod); else void preload().then(fn).catch(() => undefined) },
    loaded: () => mod,
  }
}
