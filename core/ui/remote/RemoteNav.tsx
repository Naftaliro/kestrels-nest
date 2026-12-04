// The sidebar's "Remote" list: the headless hosts this app is paired with, each with its
// state (online, offline, needs pairing). A click opens the host in a window of its own, or
// Settings when the host needs something first. Not there at all until a host is added in
// Settings (and never in a browser on a headless host).

import { Server } from 'lucide-react'
import { statusText, statusTone, needsPairing, type RemoteHostView } from '../../../shared/remote/client'
import { openHost, remoteClientAvailable, showHostInSettings, useRemoteHosts } from './remoteHostsStore'

const RAIL = 'max-[1099px]:hidden'
const DOT = { success: 'bg-hub-success', neutral: 'bg-hub-surface2', warn: 'bg-hub-warn', danger: 'bg-hub-danger' }

function HostRow({ h }: { h: RemoteHostView }) {
  const tone = statusTone(h.status)
  const label = h.open ? 'Open in its window' : statusText(h.status)
  return (
    <li>
      <button onClick={() => (needsPairing(h.status) ? showHostInSettings(h.id) : void openHost(h.id))}
        title={`${h.name} (${h.origin}): ${statusText(h.status)}`}
        className="w-full flex items-center gap-3 p-2 max-[1099px]:justify-center rounded-lg text-left transition-colors hover:bg-hub-card">
        <span className="relative w-10 h-10 flex-shrink-0 rounded-lg bg-hub-card border border-hub-border flex items-center justify-center text-hub-subtext" aria-hidden>
          <Server size={18} />
          <span className={`absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full border-2 border-hub-mantle ${DOT[tone]}`} />
        </span>
        <span className={`min-w-0 flex-1 ${RAIL}`}>
          <span className="block text-sm truncate text-hub-text">{h.name}</span>
          <span className="flex items-center gap-1.5 text-xs text-hub-muted">
            <span aria-hidden className={`w-1.5 h-1.5 rounded-full ${DOT[tone]}`} />
            {label}
          </span>
        </span>
      </button>
    </li>
  )
}

export default function RemoteNav() {
  const hosts = useRemoteHosts(s => s.hosts)
  if (!remoteClientAvailable() || !hosts.length) return null
  return (
    <div className="mx-3 mb-2 pt-2 border-t border-hub-border max-h-[40%] overflow-y-auto flex-shrink-0" aria-label="Remote hosts" role="group">
      <p className={`px-2 pb-1 text-xs font-medium text-hub-muted ${RAIL}`}>Remote hosts</p>
      <ul className="space-y-1">
        {hosts.map(h => <HostRow key={h.id} h={h} />)}
      </ul>
    </div>
  )
}
