// Project Zomboid's tabs on the game page. Play and Server are Knox Launcher's screens moved
// onto the shared components; Mods and Saves put the per-server panels behind a server picker.
// Configs uses the core's schema editor (no PZ code), with the full editors on the Server tab.
// The Server tab has no server list column: "All servers" is its first page, and each server
// page has a back button and a switcher (three columns of navigation didn't fit 1280 px).

import { useEffect, useState } from 'react'
import { Archive, RotateCcw, Plus, Package } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { useAppStore } from './store/useAppStore'
import { pzApi } from './api'
import ModsPanel from './components/ModsPanel'
import ClientModsPanel from './components/ClientModsPanel'
import ProfileSwitcher from '../../../core/ui/mods/ProfileSwitcher'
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
import { EmptyState, Button, Card, inputClass } from '../../../core/ui/ds'
import { needsServerSetup } from './lib/serverSetup'
import { REASON_LABELS, isBackupReason } from '../shared/backups'

export function PlayTab({ nav }: GameTabProps) {
  return <div className="h-full overflow-hidden"><Play onPasteCode={() => nav.openJoin?.()} /></div>
}

export function ServerTab() {
  const { activeView, setActiveView, settings, profiles } = useAppStore()
  const setup = needsServerSetup(settings, profiles.length)
  // Play and App settings aren't pages of this tab
  useEffect(() => {
    if (activeView === 'play' || activeView === 'appsettings') setActiveView(setup ? 'setup' : 'home')
  }, [activeView])

  const page = (() => {
    // whoever opens the Server tab wants to host: no server files yet means getting them first
    if (setup && (activeView === 'home' || activeView === 'create')) return <Setup />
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
  return (
    <div className="h-full overflow-hidden">
      <ErrorBoundary key={activeView}>{page}</ErrorBoundary>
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

// what each tab says when there's no server yet: in PZ, mods and saves belong to a server
const NO_SERVER: Record<string, { icon: React.ReactNode; body: string }> = {
  Mods: { icon: <Package size={22} />, body: "Make a server and pick its mods here." },
  Saves: { icon: <Archive size={28} />, body: "Each server's world gets backed up. Make a server and its backups show up here." },
}

// compact: inside a page with other things on it (Mods), a card instead of a page-high hero
function ServerPicker({ label, pick, compact }: { label: string; pick: ReturnType<typeof useServerPick>; compact?: boolean }) {
  const { setActiveView, settings } = useAppStore()
  if (!pick.profiles.length) {
    const t = NO_SERVER[label]
    const empty = (
      <EmptyState compact={compact} icon={t?.icon} title="No server yet" body={t?.body}
        action={{ label: 'Create a server', icon: <Plus size={compact ? 16 : 18} />, spotlight: 'create-server', onClick: () => setActiveView(needsServerSetup(settings, 0) ? 'setup' : 'create') }} />
    )
    // a whole tab's empty state sits at the top of the page, like every other game's
    return compact ? <Card padding="none">{empty}</Card> : <div className="h-full overflow-y-auto"><div className="p-6 max-w-5xl">{empty}</div></div>
  }
  return (
    <label className="flex items-center gap-3 text-sm text-hub-subtext">
      Server
      <select className={inputClass('w-64')} value={pick.profile?.id || ''} onChange={e => pick.setPicked(e.target.value)}>
        {pick.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  )
}

// Mods: the player's own game (mod profiles over the main menu's mod list), then each
// server's own list, as Knox had it
export function ModsTab() {
  const pick = useServerPick()
  const [refresh, setRefresh] = useState(0)
  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="max-w-5xl space-y-4">
        <h2 className="text-lg font-semibold text-hub-text">Your game</h2>
        <ProfileSwitcher gameId="pz" gameName="Project Zomboid" onChange={() => setRefresh(n => n + 1)}
          subtitle="The mods your own game loads: single-player, and the main menu before you join a server. Switching never deletes anything." />
        <ClientModsPanel refresh={refresh} />
        <h2 className="text-lg font-semibold text-hub-text pt-2">Your servers</h2>
        <p className="text-sm text-hub-subtext -mt-2">Every server keeps its own mod list. Players get a server's mods from Steam when they join.</p>
        <ServerPicker label="Mods" pick={pick} compact />
        {pick.profile && <ModsPanel key={pick.profile.id} profile={pick.profile} />}
      </div>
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

  if (!pick.profiles.length) return <ServerPicker label="Saves" pick={pick} />
  const empty = backups?.length === 0
  return (
    <div className="h-full overflow-y-auto px-6 py-6 max-[1279px]:px-4 fade-in">
      <div className="max-w-5xl space-y-4">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-semibold text-hub-text">Backups</h1>
            <p className="text-sm text-hub-subtext mt-0.5">A copy of the world is made every time the server starts. Go back to one if something goes wrong.</p>
          </div>
          {pick.profiles.length > 1 && <ServerPicker label="Saves" pick={pick} />}
        </div>
        {profile && (
          <>
            {!empty && (
              <div className="flex items-center gap-2 flex-wrap">
                <Button variant="primary" loading={working} icon={<Archive size={16} />} onClick={backupNow}>Back up now</Button>
                <Button disabled={!backups?.length} icon={<RotateCcw size={16} />} onClick={() => setRollback(true)}>Go back to a backup...</Button>
                {message && <span className="text-sm text-hub-subtext" role="status">{message}</span>}
              </div>
            )}
            <Card padding="none" className="overflow-hidden">
              {backups === null && <p className="p-5 text-sm text-hub-muted">Looking for backups...</p>}
              {empty && (
                <EmptyState compact icon={<Archive size={22} />} title={`No backups of ${profile.name} yet`}
                  body={message || 'One is made every time the server starts. Or make one right now.'}
                  action={{ label: 'Back up now', icon: <Archive size={16} />, onClick: backupNow, disabled: working }} />
              )}
              {!!backups?.length && (
                <table className="w-full text-sm">
                  <caption className="sr-only">Backups of {profile.name}, newest first</caption>
                  <thead>
                    <tr className="text-left text-xs text-hub-muted border-b border-hub-border">
                      <th scope="col" className="font-medium px-5 py-2.5">When</th>
                      <th scope="col" className="font-medium px-3 py-2.5">Why</th>
                      <th scope="col" className="font-medium px-3 py-2.5 text-right">Mods</th>
                      <th scope="col" className="font-medium px-5 py-2.5 text-right">Size</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hub-border">
                    {backups.map(b => (
                      <tr key={b.name}>
                        <td className="px-5 py-2.5 text-hub-text whitespace-nowrap">{new Date(b.createdAt).toLocaleString()}</td>
                        <td className="px-3 py-2.5 text-hub-subtext">{backupReason(b.reason)}{b.game?.label ? `, ${b.game.label}` : ''}</td>
                        <td className="px-3 py-2.5 text-hub-subtext text-right tabular-nums">{b.modCount}</td>
                        <td className="px-5 py-2.5 text-hub-subtext text-right tabular-nums whitespace-nowrap">{b.sizeMb} MB</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            {rollback && <RollbackDialog profile={profile} startWith="list" onClose={() => { setRollback(false); load() }} />}
          </>
        )}
      </div>
    </div>
  )
}

// the backup store's reason in words (an unknown one shows as it is, dashes as spaces)
function backupReason(reason: string): string {
  return isBackupReason(reason) ? REASON_LABELS[reason] : reason.replace(/-/g, ' ')
}
