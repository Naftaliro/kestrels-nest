import { Home, Plus, Settings, Gamepad2 } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'

// In the game page's Server tab (embedded) the shell has Play and App settings already, so
// only Home and the server list are here
export default function Sidebar({ embedded = false }: { embedded?: boolean }) {
  const { activeView, setActiveView, activeProfileId, setActiveProfileId, openServer, profiles, serverStatuses, players, settings } = useAppStore()
  const inServer = ['server', 'editor', 'sandbox', 'raweditor'].includes(activeView)
  // players only see the server list once they've made a server
  const isPlayer = settings?.role === 'player'
  const showServers = !isPlayer || profiles.length > 0

  return (
    <div className="w-52 bg-pz-darker border-r border-pz-border flex flex-col flex-shrink-0 overflow-hidden">
      <div className="p-3 border-b border-pz-border space-y-0.5">
        {!embedded && <NavItem
          icon={<Gamepad2 size={16} />}
          label="Play"
          active={activeView === 'play'}
          onClick={() => { setActiveProfileId(null); setActiveView('play') }}
        />}
        <NavItem
          icon={<Home size={16} />}
          label={isPlayer ? 'Host a server' : 'All servers'}
          active={activeView === 'home'}
          onClick={() => {
            setActiveProfileId(null)
            // a player who never set up server files goes through the server setup first
            if (isPlayer && profiles.length === 0) setActiveView('setup')
            else setActiveView('home')
          }}
        />
      </div>

      <div className={`flex-1 overflow-y-auto p-3 ${showServers ? '' : 'hidden'}`}>
        <div className="flex items-center justify-between mb-2 px-1">
          <span className="text-xs font-semibold text-pz-muted uppercase tracking-wider">Servers</span>
          <button
            onClick={() => setActiveView('create')}
            className="w-8 h-8 -mr-1.5 flex items-center justify-center text-pz-muted hover:text-pz-green hover:bg-pz-border transition-colors rounded-lg"
            title="New server" aria-label="New server"
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="space-y-0.5">
          {profiles.length === 0 && <p className="text-xs text-pz-muted px-1 py-2">None yet.</p>}
          {profiles.map(profile => {
            const status = serverStatuses[profile.id] || 'stopped'
            const selected = inServer && activeProfileId === profile.id
            const online = players[profile.id]?.length || 0
            return (
              <button
                key={profile.id}
                onClick={() => openServer(profile.id)}
                className={`w-full flex items-center gap-2 px-2 min-h-[36px] rounded-lg text-left transition-colors ${
                  selected ? 'bg-pz-green/10 text-pz-green' : 'hover:bg-pz-border text-pz-text'
                }`}
              >
                <div className={`w-2 h-2 rounded-full flex-shrink-0 ${
                  status === 'running' ? 'bg-pz-green' :
                  status === 'starting' ? 'bg-pz-yellow pulse-green' :
                  status === 'stopping' ? 'bg-pz-red pulse-green' :
                  'bg-pz-muted'
                }`} />
                <span className="text-sm truncate flex-1">{profile.name}</span>
                {status === 'running' && <span className="text-xs text-pz-muted">{online}</span>}
              </button>
            )
          })}
        </div>
      </div>
      {!showServers && <div className="flex-1" />}

      {!embedded && <div className="p-3 border-t border-pz-border">
        <NavItem
          icon={<Settings size={16} />}
          label="App settings"
          active={activeView === 'appsettings'}
          onClick={() => { setActiveProfileId(null); setActiveView('appsettings') }}
        />
      </div>}
    </div>
  )
}

function NavItem({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-2 px-2 min-h-[36px] rounded-lg text-sm transition-colors ${
        active ? 'bg-pz-green/10 text-pz-green' : 'text-pz-muted hover:text-pz-text hover:bg-pz-border'
      }`}
    >
      {icon}
      <span className="flex-1 text-left">{label}</span>
    </button>
  )
}
