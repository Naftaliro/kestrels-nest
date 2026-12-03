// Project Zomboid's tabs on the game page. Play and Server are Knox Launcher's screens as
// they were; Mods and Saves put Knox's per-server panels behind a server picker. Configs uses
// the core's schema editor (no PZ code), with Knox's full editors still on the Server tab.

import { useEffect, useState } from 'react'
import { Archive, RotateCcw, Plus } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { useAppStore } from './store/useAppStore'
import { pzApi } from './api'
import Sidebar from './components/Sidebar'
import ModsPanel from './components/ModsPanel'
import RollbackDialog from './components/RollbackDialog'
import Setup from './pages/Setup'
import Home from './pages/Home'
import CreateServer from './pages/CreateServer'
import ServerPage from './pages/ServerPage'
import ServerEditor from './pages/ServerEditor'
import SandboxEditor from './pages/SandboxEditor'
import RawFileEditor from './pages/RawFileEditor'
import Play from './pages/Play'
import ErrorBoundary from '../../../core/ui/components/ErrorBoundary'

export function PlayTab() {
  return <div className="h-full overflow-hidden"><Play /></div>
}

export function ServerTab() {
  const { activeView, setActiveView, settings } = useAppStore()
  // Play and App settings aren't pages of this tab
  useEffect(() => {
    if (activeView === 'play' || activeView === 'appsettings') setActiveView(settings?.setupComplete ? 'home' : 'setup')
  }, [activeView])

  const page = (() => {
    switch (activeView) {
      case 'setup': return <Setup />
      case 'create': return <CreateServer />
      case 'server': return <ServerPage />
      case 'editor': return <ServerEditor />
      case 'sandbox': return <SandboxEditor />
      case 'raweditor': return <RawFileEditor />
      default: return <Home />
    }
  })()
  const showList = !!settings?.setupComplete && activeView !== 'setup'
  return (
    <div className="flex h-full overflow-hidden">
      {showList && <Sidebar embedded />}
      <div className="flex-1 overflow-hidden">
        <ErrorBoundary key={activeView}>{page}</ErrorBoundary>
      </div>
    </div>
  )
}

// a server to work on, shared by Mods and Saves (the one open on the Server tab first)
function useServerPick() {
  const { profiles, activeProfileId } = useAppStore()
  const [picked, setPicked] = useState<string | null>(activeProfileId)
  const id = profiles.some(p => p.id === picked) ? picked : profiles[0]?.id ?? null
  return { profiles, profile: profiles.find(p => p.id === id) || null, setPicked }
}

function ServerPicker({ label, pick }: { label: string; pick: ReturnType<typeof useServerPick> }) {
  const { setActiveView } = useAppStore()
  if (!pick.profiles.length) {
    return (
      <div className="card p-6 text-sm text-pz-subtext space-y-3 max-w-xl">
        <p>{label} are per server, and there's no server yet.</p>
        <button className="btn-primary" onClick={() => setActiveView('create')}><Plus size={14} /> Create a server</button>
      </div>
    )
  }
  return (
    <label className="flex items-center gap-2 text-sm text-pz-subtext">
      Server
      <select className="input py-1 w-64" value={pick.profile?.id || ''} onChange={e => pick.setPicked(e.target.value)}>
        {pick.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  )
}

export function ModsTab() {
  const pick = useServerPick()
  return (
    <div className="h-full overflow-y-auto p-6 space-y-4">
      <ServerPicker label="Mods" pick={pick} />
      {pick.profile && <ModsPanel key={pick.profile.id} profile={pick.profile} />}
    </div>
  )
}

export function SavesTab(_props: GameTabProps) {
  const pick = useServerPick()
  const profile = pick.profile
  const [backups, setBackups] = useState<WorldBackup[] | null>(null)
  const [message, setMessage] = useState('')
  const [rollback, setRollback] = useState(false)
  const [working, setWorking] = useState(false)

  const load = () => {
    if (!profile) return
    setBackups(null)
    pzApi.server.listBackups(profile.id).then(setBackups).catch(() => setBackups([]))
  }
  useEffect(load, [profile?.id])
  useEffect(() => pzApi.backups.onChanged(id => { if (id === profile?.id) load() }), [profile?.id])

  const backupNow = async () => {
    if (!profile) return
    setWorking(true)
    const r = await pzApi.server.backupNow(profile.id).catch(e => ({ success: false, message: String(e) }))
    setWorking(false)
    setMessage(r.message)
    load()
  }

  return (
    <div className="h-full overflow-y-auto p-6 space-y-4">
      <ServerPicker label="Saves" pick={pick} />
      {profile && (
        <>
          <div className="flex items-center gap-2">
            <button className="btn-primary" disabled={working} onClick={backupNow}><Archive size={14} /> Back up now</button>
            <button className="btn-outline" disabled={!backups?.length} onClick={() => setRollback(true)}><RotateCcw size={14} /> Go back to a backup...</button>
            {message && <span className="text-xs text-pz-subtext">{message}</span>}
          </div>
          <div className="card divide-y divide-pz-border">
            {backups === null && <p className="p-4 text-sm text-pz-muted">Looking for backups...</p>}
            {backups?.length === 0 && <p className="p-4 text-sm text-pz-muted">No backups of this world yet. One is made every time the server starts.</p>}
            {backups?.map(b => (
              <div key={b.name} className="flex items-center gap-3 px-4 py-2 text-sm">
                <span className="text-pz-text w-44">{new Date(b.createdAt).toLocaleString()}</span>
                <span className="text-pz-subtext flex-1">{b.reason.replace(/-/g, ' ')}{b.game?.label ? `, ${b.game.label}` : ''}</span>
                <span className="text-pz-muted text-xs">{b.modCount} mods</span>
                <span className="text-pz-muted text-xs w-20 text-right">{b.sizeMb} MB</span>
              </div>
            ))}
          </div>
          {rollback && <RollbackDialog profile={profile} startWith="list" onClose={() => { setRollback(false); load() }} />}
        </>
      )}
    </div>
  )
}
