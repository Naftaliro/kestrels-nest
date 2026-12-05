// When something fails: what happened (title), what it means for you (body), what to click
// (actions, the first one primary). The raw error text goes behind "Details" for whoever helps,
// with "Report a problem" next to it.

import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from './Button'
import { Details } from './Details'
import type { ActionSpec } from './EmptyState'
import ReportProblemButton from '../report/ReportProblemButton'

export interface ErrorPanelProps {
  title: string
  body?: ReactNode
  // the raw message, for helpers (behind Details)
  detail?: string
  actions?: ActionSpec[]
  // "Try again": added as the primary action when given
  onRetry?: () => void
  // a "Report a problem" button in the details (true, or the game it's about)
  diagnostics?: boolean | { gameId?: string; serverId?: string }
  compact?: boolean
}

export function ErrorPanel({ title, body, detail, actions = [], onRetry, diagnostics, compact }: ErrorPanelProps) {
  const all: ActionSpec[] = [...(onRetry ? [{ label: 'Try again', onClick: onRetry }] : []), ...actions]
  return (
    <div role="alert" className={`rounded-xl border border-hub-danger/40 bg-hub-danger/5 ${compact ? 'p-4' : 'p-5'} space-y-3`}>
      <div className="flex items-start gap-3">
        <AlertTriangle size={20} className="text-hub-danger flex-shrink-0 mt-0.5" aria-hidden />
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-semibold text-hub-text">{title}</h3>
          {body && <div className="text-sm text-hub-subtext">{body}</div>}
        </div>
      </div>
      {all.length > 0 && (
        <div className="flex gap-2 flex-wrap pl-8">
          {all.map((a, i) => <Button key={a.label} variant={i === 0 ? 'primary' : 'secondary'} icon={a.icon} onClick={a.onClick} disabled={a.disabled}>{a.label}</Button>)}
        </div>
      )}
      {(detail || diagnostics) && (
        <div className="pl-8">
          <Details label="Details for whoever helps you">
            {detail && <pre className="text-xs text-hub-subtext bg-hub-crust rounded-lg p-3 overflow-auto max-h-40 select-text whitespace-pre-wrap">{detail}</pre>}
            {diagnostics && <ReportProblemButton size="sm" className="mt-2" {...(typeof diagnostics === 'object' ? diagnostics : {})} />}
          </Details>
        </div>
      )}
    </div>
  )
}
