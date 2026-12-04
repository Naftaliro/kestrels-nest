// Around every WorldBox tab: loads the overview and follows the main side's "changed" events
// (mods switched, a restore, an import), and notices the game starting or closing.

import { useEffect, type ReactNode } from 'react'
import type { GameNav } from '../../../shared/games/ui'
import { listen } from './api'
import { useWb } from './store'

export default function Root({ children }: { children: ReactNode; nav: GameNav }) {
  useEffect(() => {
    const st = useWb.getState()
    void st.refreshOverview()
    const off = listen('changed', (what: string) => {
      const s = useWb.getState()
      void s.refreshOverview()
      if (what === 'mods' || what === 'all' || what === 'manager') void s.refreshMods()
      if (what === 'saves' || what === 'all') void s.refreshSlots()
    })
    // the game starting or closing changes what's allowed
    const poll = setInterval(() => void useWb.getState().refreshOverview(), 15_000)
    return () => { off(); clearInterval(poll) }
  }, [])
  return <>{children}</>
}
