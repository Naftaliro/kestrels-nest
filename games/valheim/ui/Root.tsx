// Around every Valheim tab: loads the servers, follows the core's server events (state, log
// events) and the main side's progress lines, and polls live status while a server runs.

import { useEffect, type ReactNode } from 'react'
import type { GameNav } from '../../../shared/games/ui'
import { listen } from './api'
import { useVh } from './store'
import type { ServerState } from './types'

export default function Root({ children }: { children: ReactNode; nav: GameNav }) {
  useEffect(() => {
    const st = useVh.getState()
    void st.refresh()
    let pending: ReturnType<typeof setTimeout> | null = null
    const soon = () => { if (!pending) pending = setTimeout(() => { pending = null; void useVh.getState().refresh() }, 400) }
    const offs = [
      listen('server:state', (id: string, s: ServerState) => { useVh.getState().setState(id, s); soon() }),
      listen('server:event', () => soon()),
      listen('install:line', (line: string) => useVh.getState().installLine(line)),
      listen('mods:progress', (msg: string) => useVh.getState().setModProgress(msg)),
    ]
    const poll = setInterval(() => { if (useVh.getState().servers.some(s => s.running)) void useVh.getState().refresh() }, 5000)
    return () => { offs.forEach(f => f()); clearInterval(poll); if (pending) clearTimeout(pending) }
  }, [])
  return <>{children}</>
}
