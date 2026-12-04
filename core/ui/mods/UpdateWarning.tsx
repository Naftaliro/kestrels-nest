// "Valheim updated. Some mods may break." Shown at the top of a game's page when the game (or
// a server the app runs) got a new Steam build since its mod profile last ran without
// problems. Actions: check mods for updates, play anyway, roll back to the last working setup.

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowUpCircle, Play, History, Undo2 } from 'lucide-react'
import { Button, Details, toast } from '../ds'
import { updatesApi, profilesApi, shortBuild, whenText, type UpdateWarning as Warning } from './api'

export default function UpdateWarning({ gameId, gameName, onCheckMods }: { gameId: string; gameName: string; onCheckMods: () => void }) {
  const [warnings, setWarnings] = useState<Warning[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [undo, setUndo] = useState<{ profileId: string; name: string } | null>(null)

  const load = useCallback(async () => {
    const r = await updatesApi.status(gameId).catch(() => null)
    if (r?.success) setWarnings(r.warnings)
  }, [gameId])
  useEffect(() => { void load() }, [load])
  useEffect(() => profilesApi.onChanged(g => { if (g === gameId) void load() }), [gameId, load])

  if (!warnings.length && !undo) return null
  return (
    <div className="px-6 max-[1279px]:px-4 pt-3 space-y-2" data-testid="update-warning">
      {warnings.map(w => {
        const who = w.kind === 'server' ? `${gameName}'s ${w.label.replace(/^Server /, 'server ')}` : gameName
        return (
          <div key={w.targetKey} role="alert" className="rounded-xl border border-hub-warn/50 bg-hub-warn/10 px-4 py-3">
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="text-hub-warn flex-shrink-0 mt-0.5" aria-hidden />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-hub-text">{who} updated. Some mods may break.</p>
                <p className="text-sm text-hub-subtext mt-0.5">
                  {w.profileName ? `"${w.profileName}"` : 'Your mods'} {w.lastGoodAt ? `last worked ${whenText(w.lastGoodAt)}, on the version before this update.` : 'were set up for the version before this update.'}
                  {' '}Mod authors usually catch up within days.
                </p>
                <div className="flex gap-2 flex-wrap mt-2">
                  <Button size="sm" variant="primary" icon={<ArrowUpCircle size={14} />} onClick={onCheckMods}>Check mods for updates</Button>
                  <Button size="sm" icon={<Play size={14} />} loading={busy === `ack:${w.targetKey}`} onClick={async () => {
                    setBusy(`ack:${w.targetKey}`)
                    // the game itself: dismiss and start it with the profile that's on; a server: dismiss
                    const launch = w.kind === 'client'
                    const r = await updatesApi.playAnyway(gameId, w.targetKey, launch).catch(() => null)
                    setBusy(null)
                    if (launch && r?.success) {
                      if (r.launched) toast({ tone: 'success', title: `Starting ${gameName}`, body: w.profileName ? `With "${w.profileName}".` : undefined })
                      else toast({ tone: 'info', title: "The warning is gone, but the game didn't start from here", body: r.launchMessage })
                    }
                    await load()
                  }}>{w.kind === 'client' ? 'Play anyway' : 'Use it anyway'}</Button>
                  <Button size="sm" icon={<History size={14} />} disabled={!w.canRollback} loading={busy === `rb:${w.targetKey}`}
                    title={w.canRollback ? undefined : 'No working setup saved yet: one is saved after a session that ends without problems.'}
                    onClick={async () => {
                      setBusy(`rb:${w.targetKey}`)
                      const r = await updatesApi.rollback(gameId, w.targetKey)
                      setBusy(null)
                      if (r.success) {
                        toast({ tone: 'success', title: 'Back to the last working setup', body: r.notes?.join(' ') })
                        if (w.profileId) setUndo({ profileId: w.profileId, name: w.profileName || 'the profile' })
                      } else toast({ tone: 'danger', title: "The rollback didn't work", body: r.message })
                      await load()
                    }}>Roll back to last working setup</Button>
                </div>
                {!w.canRollback && <p className="text-xs text-hub-subtext mt-1">There's no working setup saved yet to roll back to: one is saved after a game session that ends without problems.</p>}
                <Details label="What can and can't be rolled back">
                  <ul className="text-xs text-hub-subtext space-y-1 list-disc pl-4">
                    <li>The rollback brings back the mods, their versions and their settings as they were after the last good session. It can be undone.</li>
                    {w.advice.map(a => <li key={a}>{a}</li>)}
                    <li>Steam build {shortBuild(w.fromBuild)} → {shortBuild(w.toBuild)}.</li>
                  </ul>
                </Details>
              </div>
            </div>
          </div>
        )
      })}
      {undo && (
        <div className="rounded-xl border border-hub-border bg-hub-card px-4 py-2 flex items-center gap-3" role="status">
          <p className="text-sm text-hub-text flex-1">"{undo.name}" is back to its last working setup.</p>
          <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} loading={busy === 'undo'} onClick={async () => {
            setBusy('undo')
            const r = await updatesApi.undoRollback(gameId, undo.profileId)
            setBusy(null)
            if (r.success) { toast({ tone: 'success', title: 'Rollback undone' }); setUndo(null) } else toast({ tone: 'danger', title: "That didn't work", body: r.message })
            await load()
          }}>Undo rollback</Button>
          <Button size="sm" variant="ghost" onClick={() => setUndo(null)}>Dismiss</Button>
        </div>
      )}
    </div>
  )
}
