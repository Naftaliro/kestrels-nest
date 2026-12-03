import { useState } from 'react'
import { Play, Square, AlertTriangle, X, AlertCircle } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import type { ServerProfile } from '../store/useAppStore'
import { applyFix } from '../lib/fixes'
import { useBusyFor } from '../lib/leaveGuard'
import { pzApi } from '../api'
import { Button, IconButton, Dialog } from '../../../../core/ui/ds'

// Start/Stop in one button. Before starting it runs the pre-start checks and,
// if something would break the server, explains it with a button to fix it.
export default function StartButton({ profile, className = '', big = false }: { profile: ServerProfile; className?: string; big?: boolean }) {
  const { serverStatuses, clearProblems } = useAppStore()
  const status = serverStatuses[profile.id] || 'stopped'
  const [busy, setBusy] = useState(false)
  const [issues, setIssues] = useState<ServerPreflightIssue[] | null>(null)
  const [error, setError] = useState('')
  // its game files are updating or its world is being rolled back: not now, and why
  const { blocked } = useBusyFor(profile)

  // the backup before a new game version converts the world failed: Start anyway means without it
  const [noBackup, setNoBackup] = useState(false)

  const start = async (force = false, withoutBackup = false) => {
    setBusy(true)
    setError('')
    try {
      if (!force) {
        const found = await pzApi.server.preflight(profile.id)
        if (found.some(i => i.level === 'error')) {
          setNoBackup(false)
          setIssues(found)
          return
        }
      }
      setIssues(null)
      clearProblems(profile.id)
      const result = await pzApi.server.start(profile.id, withoutBackup ? { withoutBackup: true } : undefined)
      if (result.needsConfirm === 'no-backup') {
        setNoBackup(true)
        setIssues([{ level: 'error', message: result.message }])
      } else if (!result.success) setError(result.message)
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    setBusy(true)
    try { await pzApi.server.stop(profile.id) } finally { setBusy(false) }
  }

  const fix = async (issue: ServerPreflightIssue) => {
    setIssues(null)
    const msg = await applyFix(issue, profile)
    if (msg) setError(msg)
  }

  const size = big ? 'lg' : 'md'
  const iconSize = big ? 18 : 16

  return (
    <>
      {status === 'stopped' ? (
        blocked ? (
          <span className={`flex flex-col items-center gap-1 ${className}`} title={blocked}>
            <Button variant="primary" size={size} block disabled icon={<Play size={iconSize} />}>Start</Button>
            {big && <span className="text-xs text-hub-muted max-w-48 text-center leading-tight">{blocked}</span>}
          </span>
        ) : (
          <Button variant="primary" size={size} className={className} loading={busy} icon={<Play size={iconSize} />} onClick={() => start()}>
            {busy ? 'Checking...' : 'Start'}
          </Button>
        )
      ) : status === 'stopping' ? (
        <Button size={size} className={className} loading>Stopping...</Button>
      ) : (
        <Button variant="danger" size={size} className={className} disabled={busy} icon={<Square size={iconSize} />} onClick={stop}>Stop</Button>
      )}

      {error && (
        <div role="alert" className="fixed bottom-6 right-6 z-50 bg-hub-card border border-hub-danger/40 rounded-xl p-4 max-w-sm shadow-2xl flex gap-3">
          <AlertCircle size={18} className="text-hub-danger flex-shrink-0 mt-0.5" aria-hidden />
          <div className="text-sm text-hub-text flex-1">{error}</div>
          <IconButton label="Close" size="sm" icon={<X size={14} />} onClick={() => setError('')} className="-mr-2 -mt-2" />
        </div>
      )}

      <Dialog
        open={!!issues}
        onClose={() => setIssues(null)}
        icon={<AlertTriangle size={20} className="text-hub-danger" />}
        title={noBackup ? "The world couldn't be backed up" : "Hold on, this server won't start properly yet"}
        description={noBackup ? 'So it was left off:' : 'Fix these first:'}
        footer={<>
          <Button variant="ghost" onClick={() => start(true, noBackup)}>Start anyway</Button>
          <Button variant="primary" onClick={() => setIssues(null)}>OK</Button>
        </>}
      >
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {issues?.map((issue, i) => (
            <div key={i} className="flex items-start gap-3 bg-hub-mantle rounded-lg p-3">
              <AlertTriangle size={14} aria-hidden className={`flex-shrink-0 mt-1 ${issue.level === 'error' ? 'text-hub-danger' : 'text-hub-warn'}`} />
              <p className="text-sm text-hub-text flex-1">{issue.message}</p>
              {issue.fix && <Button size="sm" className="flex-shrink-0" onClick={() => fix(issue)}>Fix</Button>}
            </div>
          ))}
        </div>
      </Dialog>
    </>
  )
}
