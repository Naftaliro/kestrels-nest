// One server: back to the list, its name and status, a switcher when there's more than one,
// and its sections. There's no server list column next to it any more (the list is the page
// "All servers" goes back to), so the page keeps its width at 1280 px and on the rail.

import { LayoutDashboard, Package, Settings, Terminal, AlertTriangle } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import type { ServerTab } from '../store/useAppStore'
import StatusBadge from '../components/StatusBadge'
import OverviewPanel from '../components/OverviewPanel'
import ModsPanel from '../components/ModsPanel'
import SettingsPanel from '../components/SettingsPanel'
import ConsolePanel from '../components/ConsolePanel'
import { modWarningCount } from '../lib/mods'
import { PageHeader, Tabs, Badge, inputClass, type TabItem } from '../../../../core/ui/ds'

export default function ServerPage() {
  const { profiles, activeProfileId, serverStatuses, serverTab, setServerTab, problems, setActiveView, setActiveProfileId, openServer } = useAppStore()
  const profile = profiles.find(p => p.id === activeProfileId)
  if (!profile) return null

  const status = serverStatuses[profile.id] || 'stopped'
  const modWarnings = modWarningCount(profile)
  const warn = (n: number | undefined, what: string) => n
    ? <Badge tone="warn" icon={<AlertTriangle size={11} aria-hidden />} title={`${n} ${what}`}>{n}</Badge>
    : undefined

  const tabs: Array<TabItem<ServerTab>> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={14} />, badge: warn(problems[profile.id]?.length, 'problems') },
    { id: 'mods', label: 'Mods', icon: <Package size={14} />, badge: warn(modWarnings, 'mod warnings') },
    { id: 'settings', label: 'Settings', icon: <Settings size={14} /> },
    { id: 'console', label: 'Console', icon: <Terminal size={14} /> },
  ]

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <PageHeader
        onBack={() => { setActiveProfileId(null); setActiveView('home') }}
        backLabel="All servers"
        title={<span className="flex items-center gap-3 min-w-0"><span className="truncate">{profile.name}</span><StatusBadge status={status} /></span>}
        actions={profiles.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-hub-subtext">
            <span className="whitespace-nowrap max-[1439px]:sr-only">Switch to</span>
            <select className={inputClass('w-52')} value={profile.id} onChange={e => openServer(e.target.value, serverTab)} aria-label="Switch to another server">
              {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
      >
        <Tabs label="Server sections" tabs={tabs} value={serverTab} onChange={setServerTab} className="-mb-px" />
      </PageHeader>

      <div className="flex-1 min-h-0">
        {serverTab === 'overview' && <OverviewPanel profile={profile} />}
        {serverTab === 'mods' && <ModsPanel profile={profile} />}
        {serverTab === 'settings' && <SettingsPanel profile={profile} />}
        {serverTab === 'console' && <ConsolePanel profile={profile} />}
      </div>
    </div>
  )
}
