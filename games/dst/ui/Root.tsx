// Around every Don't Starve Together tab: loads the servers, follows the core's server events,
// the install progress and the notes from before a start (mod downloads), and refreshes while
// a server runs.

import { useEffect, type ReactNode } from 'react'
import type { GameNav } from '../../../shared/games/ui'
import { listen } from './api'
import { useDst } from './store'
import type { ServerState } from './types'

export default function Root({ children }: { children: ReactNode; nav: GameNav }) {
  useEffect(() => {
    void useDst.getState().refresh()
    let pending: ReturnType<typeof setTimeout> | null = null
    const soon = () => { if (!pending) pending = setTimeout(() => { pending = null; void useDst.getState().refresh() }, 400) }
    const offs = [
      listen('server:state', (id: string, s: ServerState) => { useDst.getState().setState(id, s); soon() }),
      listen('server:event', () => soon()),
      listen('server:note', (id: string, line: string) => useDst.getState().note(id, line)),
      listen('install:line', (line: string) => useDst.getState().installLine(line)),
    ]
    const poll = setInterval(() => { if (useDst.getState().servers.some(s => s.running)) void useDst.getState().refresh() }, 4000)
    return () => { offs.forEach(f => f()); clearInterval(poll); if (pending) clearTimeout(pending) }
  }, [])
  return <>{children}</>
}
