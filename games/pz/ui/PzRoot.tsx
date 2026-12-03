// What Knox Launcher's App did around its pages, for the PZ game page: load the settings and
// servers, follow server events (status, players, problems, console) whatever tab is open,
// and the mouse back/forward buttons. Knox pages that jump to "Play" or "App settings" are
// sent to the shell's Play tab and Settings page instead.

import { useEffect, useState, type ReactNode } from 'react'
import { useAppStore, type ServerStatus } from './store/useAppStore'
import LoadingOverlay from './components/LoadingOverlay'
import { pzApi } from './api'
import type { GameNav } from '../../../shared/games/ui'

// set while this file picks the first page itself, which isn't a move to follow to a tab
let quiet = false

export default function PzRoot({ children, nav }: { children: ReactNode; nav: GameNav }) {
  const {
    setActiveView, setSettings, profiles, setProfiles,
    setServerStatus, appendConsoleLog, setPlayers, addProblem, setModUpdates,
  } = useAppStore()
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      let [s, list] = await Promise.all([pzApi.settings.get(), pzApi.profiles.list()])
      if (!alive) return
      setProfiles(list)
      // people coming from Knox Launcher already have a server installed: skip setup for them
      if (!s.setupComplete) {
        const candidates = [s.serverInstallPath, ...list.map(p => p.serverInstallPath)].filter(Boolean)
        for (const dir of candidates) {
          if (await pzApi.steamcmd.checkInstalled(dir)) {
            s = await pzApi.settings.set({ setupComplete: true, serverInstallPath: dir, role: 'host' })
            break
          }
        }
      }
      setSettings(s)
      quiet = true
      setActiveView(!s.setupComplete ? 'setup' : 'home')
      quiet = false
      queueMicrotask(() => useAppStore.getState().resetNav())
      setReady(true)
    })()

    const unsubs = [
      pzApi.server.onStatusChange((id, status) => setServerStatus(id, status as ServerStatus)),
      pzApi.server.onPlayers((id, names) => setPlayers(id, names)),
      pzApi.server.onProblem((id, problem) => addProblem(id, problem)),
      pzApi.server.onModUpdates((id, names) => setModUpdates(id, names)),
      pzApi.busy.onChanged(state => useAppStore.getState().setBusy(state)),
    ]
    pzApi.busy.list().then(state => useAppStore.getState().setBusy(state)).catch(() => undefined)
    pzApi.server.getAllStatuses().then(statuses => {
      Object.entries(statuses).forEach(([id, status]) => setServerStatus(id, status as ServerStatus))
    }).catch(() => undefined)
    return () => { alive = false; unsubs.forEach(fn => fn()) }
  }, [])

  // Knox's "Play" and "App settings" pages live in the shell now
  useEffect(() => useAppStore.subscribe((s, before) => {
    if (quiet || s.activeView === before.activeView) return
    if (s.activeView === 'appsettings') {
      useAppStore.setState({ activeView: before.activeView === 'appsettings' ? 'home' : before.activeView })
      nav.openAppSettings()
    } else if (s.activeView === 'play' && nav.activeTab !== 'launch') {
      nav.openTab('launch')
    } else if (['home', 'create', 'server', 'editor', 'sandbox', 'raweditor', 'setup'].includes(s.activeView) && nav.activeTab !== 'server') {
      nav.openTab('server')
    }
  }), [nav])

  // the back/forward buttons on the side of a mouse, and alt+left/right
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      if (e.type !== 'mouseup') return
      const { goBack, goForward } = useAppStore.getState()
      if (e.button === 3) goBack()
      else goForward()
    }
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.defaultPrevented) return
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      const { goBack, goForward } = useAppStore.getState()
      if (e.key === 'ArrowLeft') goBack()
      else goForward()
    }
    window.addEventListener('mousedown', onMouse)
    window.addEventListener('mouseup', onMouse)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onMouse)
      window.removeEventListener('mouseup', onMouse)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // console output for every server, collected here so nothing is lost on another tab
  const profileIds = profiles.map(p => p.id).join(',')
  useEffect(() => {
    const unsubs = profiles.map(p => pzApi.server.onConsoleOutput(p.id, line => appendConsoleLog(p.id, line)))
    return () => unsubs.forEach(fn => fn())
  }, [profileIds])

  return (
    <>
      {ready ? children : <div className="p-8 text-sm text-hub-muted">Loading your servers...</div>}
      <LoadingOverlay />
    </>
  )
}
