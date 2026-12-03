// A server's state in a word, on the shared Badge: a live dot while it runs or changes.

import type { ServerStatus } from '../store/useAppStore'
import { Badge, type Tone } from '../../../../core/ui/ds'

const LOOK: Record<ServerStatus, { tone: Tone; label: string; dot: boolean; pulse: boolean }> = {
  running: { tone: 'success', label: 'Online', dot: true, pulse: false },
  starting: { tone: 'warn', label: 'Starting up...', dot: true, pulse: true },
  stopping: { tone: 'warn', label: 'Stopping...', dot: true, pulse: true },
  stopped: { tone: 'neutral', label: 'Stopped', dot: false, pulse: false },
}

export default function StatusBadge({ status, showLabel = true }: { status: ServerStatus; showLabel?: boolean }) {
  const c = LOOK[status] || LOOK.stopped
  if (!showLabel) return <span role="img" aria-label={c.label} title={c.label} className={`inline-block w-2 h-2 rounded-full ${status === 'running' ? 'bg-hub-success' : status === 'stopped' ? 'bg-hub-muted' : 'bg-hub-warn animate-pulse motion-reduce:animate-none'}`} />
  return <Badge tone={c.tone} dot={c.dot} pulse={c.pulse}>{c.label}</Badge>
}
