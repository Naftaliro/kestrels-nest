// One thing being done (a download, an install), with a bar and a line in plain words:
// "120 MB of 340 MB · about 2 minutes left", "Waiting for its turn", the problem when it fails.

import { CheckCircle2, XCircle, Loader2, Clock } from 'lucide-react'
import { progressText, type ProgressInfo } from './logic'
import { Button } from './Button'

export interface ProgressRowProps extends ProgressInfo {
  title: string
  onCancel?: () => void
  onRetry?: () => void
}

export function ProgressRow({ title, onCancel, onRetry, ...p }: ProgressRowProps) {
  const pct = typeof p.pct === 'number' ? Math.min(100, Math.max(0, p.pct)) : null
  const icon = p.state === 'done' ? <CheckCircle2 size={16} className="text-hub-success" />
    : p.state === 'failed' ? <XCircle size={16} className="text-hub-danger" />
    : p.state === 'waiting' ? <Clock size={16} className="text-hub-muted" />
    : <Loader2 size={16} className="text-hub-accent animate-spin motion-reduce:animate-none" />
  const bar = p.state === 'failed' ? 'bg-hub-danger' : p.state === 'done' ? 'bg-hub-success' : 'bg-hub-accent'
  const width = p.state === 'done' ? 100 : pct ?? 0
  return (
    <div className="flex items-center gap-3 py-2">
      <div aria-hidden>{icon}</div>
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-baseline gap-3">
          <span className="text-sm text-hub-text truncate flex-1">{title}</span>
          <span className={`text-xs ${p.state === 'failed' ? 'text-hub-danger' : 'text-hub-muted'}`} aria-live="polite">{progressText({ now: Date.now(), ...p })}</span>
        </div>
        <div className="h-1.5 rounded-full bg-hub-border overflow-hidden" role="progressbar" aria-label={title}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct === null ? undefined : Math.round(pct)}>
          {pct === null && p.state === 'running'
            ? <div className={`h-full w-1/3 ${bar} rounded-full animate-pulse motion-reduce:animate-none`} />
            : <div className={`h-full ${bar} rounded-full transition-[width] duration-300`} style={{ width: `${width}%` }} />}
        </div>
      </div>
      {onCancel && p.state === 'running' && <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
      {onRetry && p.state === 'failed' && <Button size="sm" variant="secondary" onClick={onRetry}>Try again</Button>}
    </div>
  )
}
