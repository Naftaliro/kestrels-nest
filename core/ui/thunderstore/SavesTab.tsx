// The Saves tab of a Thunderstore client game: the game's own save folder, copies of it you can
// go back to (made by you, and before every modded run), and restoring one with an undo copy.

import { useEffect, useState, useCallback } from 'react'
import { Archive, FolderOpen, Play, RotateCcw, Save, Trash2 } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, ErrorPanel, toast } from '../ds'
import ConfirmDialog from '../components/ConfirmDialog'
import { call } from './api'
import { bytes, reasonOfId, snapshotReason } from './logic'

interface Snap { id: string; createdAt: string; label?: string; sizeBytes?: number; undo?: boolean }
interface SaveRow { id: string; name: string; sizeBytes?: number; modifiedAt?: string; snapshots: Snap[] }

export default function ThunderstoreSavesTab({ game, nav }: GameTabProps) {
  const gid = game.id
  const [v, setV] = useState<{ dir: string | null; saves: SaveRow[] } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<{ save: SaveRow; snap: Snap } | null>(null)
  const load = useCallback(async () => {
    const r = await call<{ dir: string | null; saves: SaveRow[] }>(gid, 'saves:list')
    if (r.success) setV(r); else setErr(r.message || "The saves didn't load.")
  }, [gid])
  useEffect(() => { void load() }, [load])

  const run = async (label: string, fn: () => Promise<{ success: boolean; message?: string }>, done?: string) => {
    setBusy(label); setErr(null)
    const r = await fn()
    setBusy(null)
    if (!r.success) setErr(r.message || 'Something went wrong.')
    else toast({ tone: 'success', title: r.message || done || 'Done' })
    await load()
  }

  if (!v) return <div className="p-6 text-hub-subtext">{err || 'Loading...'}</div>
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <Card>
          <CardHeader level={2} icon={<Archive size={20} />} title="Your saves"
            subtitle={`Copies of ${game.name}'s saves you can go back to. One is made by itself before every game with mods, since a broken mod can ruin a save. Unchanged files are shared between copies, so they take little space.`} />
          <div className="flex gap-2 flex-wrap">
            <Button variant="ghost" icon={<FolderOpen size={16} />} onClick={() => run('open', () => call(gid, 'saves:openFolder'))}>Open the save folder</Button>
          </div>
          {/* the path only on request (plain words up front, no paths) */}
          {v.dir && <Details label="Where they are"><p className="text-sm text-hub-subtext break-all">{v.dir}</p></Details>}
          {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
        </Card>
        {!v.saves.length && <EmptyState icon={<Save size={28} />} title="No saves yet" body={`${game.name} hasn't saved anything on this PC yet. Play once; the saves show up here.`}
          action={{ label: 'Go to Play', icon: <Play size={18} />, onClick: () => nav.openTab('launch') }} />}
        {v.saves.map(s => (
          <Card key={s.id}>
            <CardHeader icon={<Save size={18} />} title={s.name} subtitle={`${bytes(s.sizeBytes)}${s.modifiedAt ? ` · changed ${new Date(s.modifiedAt).toLocaleString()}` : ''}`} />
            <Button icon={<Archive size={16} />} loading={busy === `s:${s.id}`} onClick={() => run(`s:${s.id}`, () => call(gid, 'saves:snapshot', s.id), 'Copy made')}>Keep a copy now</Button>
            {s.snapshots.length > 0 && (
              <ul className="divide-y divide-hub-border mt-3">
                {s.snapshots.map(n => (
                  <li key={n.id} className="py-2 flex items-center gap-3 flex-wrap">
                    <span className="text-sm text-hub-text flex-1 min-w-[200px]">{new Date(n.createdAt).toLocaleString()}</span>
                    <Badge tone={n.undo ? 'warn' : 'neutral'}>{n.label || snapshotReason(reasonOfId(n.id), n.undo)}</Badge>
                    <span className="text-xs text-hub-subtext">{bytes(n.sizeBytes)}</span>
                    <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => setRestoring({ save: s, snap: n })}>Go back to this</Button>
                    <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label="Delete this copy" onClick={() => run(`d:${n.id}`, () => call(gid, 'saves:delete', s.id, n.id), 'Copy deleted')} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
      </div>
      <ConfirmDialog isOpen={!!restoring} title="Go back to this copy?"
        message={`${game.name} must be closed. The save as it is now is kept as a copy first, so you can change your mind.`}
        confirmLabel="Go back" onCancel={() => setRestoring(null)}
        onConfirm={async () => { const r = restoring!; setRestoring(null); await run('restore', () => call(gid, 'saves:restore', r.save.id, r.snap.id)) }} />
    </div>
  )
}
