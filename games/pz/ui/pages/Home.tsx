// "All servers": the PZ Server tab's first page. A card per server with its state and one
// Start/Stop button; clicking the name (or Manage) opens it. This page is the server list,
// so there's no list column beside the server pages.

import { Plus, Server, Users, Package, ChevronRight } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import type { ServerProfile } from '../store/useAppStore'
import StatusBadge from '../components/StatusBadge'
import StartButton from '../components/StartButton'
import { Button, Card, EmptyState } from '../../../../core/ui/ds'

export default function Home() {
  const { profiles, serverStatuses, players, setActiveView, openServer } = useAppStore()

  if (profiles.length === 0) {
    return (
      <div className="h-full overflow-y-auto fade-in">
        <div className="p-6 max-w-5xl">
          <EmptyState icon={<Server size={28} />} title="No Project Zomboid server yet"
            body="Host one for your friends. It takes about a minute to set up. The app downloads the free dedicated server, starts it, backs up the world every time it starts and tells you when friends can join."
            action={{ label: 'Create a server', icon: <Plus size={16} />, spotlight: 'create-server', onClick: () => setActiveView('create') }} />
        </div>
      </div>
    )
  }

  const running = Object.values(serverStatuses).filter(s => s === 'running').length

  return (
    <div className="h-full overflow-y-auto px-6 py-6 max-[1279px]:px-4 fade-in">
      <div className="max-w-5xl">
        <div className="flex items-center justify-between gap-4 mb-5 flex-wrap">
          <div>
            <h2 className="text-2xl font-semibold text-hub-text">Your servers</h2>
            <p className="text-sm text-hub-subtext mt-0.5">
              {profiles.length} server{profiles.length !== 1 ? 's' : ''}
              {running > 0 && <span className="text-hub-success"> · {running} running</span>}
            </p>
          </div>
          <Button variant="secondary" icon={<Plus size={16} />} spotlight="create-server" onClick={() => setActiveView('create')}>New server</Button>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {profiles.map(profile => (
            <ServerCard
              key={profile.id}
              profile={profile}
              status={serverStatuses[profile.id] || 'stopped'}
              playerCount={players[profile.id]?.length || 0}
              onOpen={() => openServer(profile.id)}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function ServerCard({ profile, status, playerCount, onOpen }: {
  profile: ServerProfile
  status: 'stopped' | 'starting' | 'running' | 'stopping'
  playerCount: number
  onOpen: () => void
}) {
  const active = status !== 'stopped'
  return (
    <Card tone={status === 'running' ? 'success' : 'neutral'} className="flex flex-col gap-4">
      <button onClick={onOpen} className="w-full flex items-center justify-between gap-3 text-left group rounded-lg">
        <div className="flex items-center gap-3 min-w-0">
          <div aria-hidden className={`w-11 h-11 rounded-lg flex items-center justify-center flex-shrink-0 ${active ? 'bg-hub-success/15 text-hub-success' : 'bg-hub-border text-hub-subtext'}`}>
            <Server size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-hub-text truncate group-hover:text-hub-accent transition-colors">{profile.name}</h2>
            <div className="mt-1"><StatusBadge status={status} /></div>
          </div>
        </div>
        <ChevronRight size={18} aria-hidden className="text-hub-muted group-hover:text-hub-text flex-shrink-0" />
      </button>

      <div className="flex items-center gap-4 text-xs text-hub-subtext flex-wrap">
        <span className="flex items-center gap-1.5"><Users size={13} aria-hidden /> {status === 'running' ? `${playerCount} online` : `${profile.maxPlayers} players max`}</span>
        <span className="flex items-center gap-1.5"><Package size={13} aria-hidden /> {profile.mods.length} mod{profile.mods.length !== 1 ? 's' : ''}</span>
        {profile.lastStarted && <span>Last played {new Date(profile.lastStarted).toLocaleDateString()}</span>}
      </div>

      <div className="flex gap-2">
        <StartButton profile={profile} className="flex-1" />
        <Button onClick={onOpen}>Manage</Button>
      </div>
    </Card>
  )
}
