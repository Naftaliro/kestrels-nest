// Around every Palworld tab: loads the servers, follows the core's server events and the
// install progress lines, and refreshes while a server runs.

import { useEffect, type ReactNode } from 'react'
import type { GameNav } from '../../../shared/games/ui'
import { listen } from './api'
import { usePal } from './store'
import type { ServerState } from './types'

export default function Root({ children }: { children: ReactNode; nav: GameNav }) {
  useEffect(() => {
    void usePal.getState().refresh()
    let pending: ReturnType<typeof setTimeout> | null = null
    const soon = () => { if (!pending) pending = setTimeout(() => { pending = null; void usePal.getState().refresh() }, 400) }
    const offs = [
      listen('server:state', (id: string, s: ServerState) => { usePal.getState().setState(id, s); soon() }),
      listen('server:event', () => soon()),
      listen('install:line', (id: string, line: string) => usePal.getState().installLine(id, line)),
    ]
    const poll = setInterval(() => { if (usePal.getState().servers.some(s => s.running)) void usePal.getState().refresh() }, 5000)
    return () => { offs.forEach(f => f()); clearInterval(poll); if (pending) clearTimeout(pending) }
  }, [])
  return <>{children}</>
}
