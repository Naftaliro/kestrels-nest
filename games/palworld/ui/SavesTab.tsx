// Palworld's Saves tab: a server's world snapshots (while people play and every time it
// stops), going back to one (the world as it is now is kept first), and bringing in a co-op
// world from the game on this PC. The game's own backups (in the world's backup folder) keep
// running alongside; the app never touches them.

import { useEffect, useState, useCallback } from 'react'
import { Archive, Camera, History, Plus, Upload } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorPanel, toast, humanBytes } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, FIELD, LABEL } from './api'
import { usePal } from './store'
import { snapshotReason, ago, worldLine } from './logic'
import type { WorldView } from './types'
import ImportCoopDialog from './ImportCoopDialog'

interface Snap { id: string; createdAt: string; sizeBytes?: number; reason: string; undo?: boolean; manual?: boolean; label?: string; files: number; extra?: { world?: string; players?: number } }
interface SavesInfo { snapshots: Snap[]; running: boolean; installed: boolean; world: WorldView | null; worlds: Array<{ id: string; active: boolean; saved: boolean }> }

export default function SavesTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = usePal()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<Archive size={28} />} title="No server worlds yet" body="Backups of a server's world are made while people play and every time it stops. Make a server to start, or bring in a co-op world once you have one."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const s = servers.find(x => x.id === selected) || servers[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl space-y-4">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="pw-saves-server">Server</label>
            <select id="pw-saves-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerSaves key={s.id} id={s.id} name={s.name} everyMinutes={s.snapshots.everyMinutes} keepGameBackups={s.keepGameBackups} />
      </div>
    </div>
  )
}

function ServerSaves({ id, name, everyMinutes, keepGameBackups }: { id: string; name: string; everyMinutes: number; keepGameBackups: boolean }) {
  const [info, setInfo] = useState<SavesInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<Snap | null>(null)
  const [importing, setImporting] = useState(false)
  const { refresh } = usePal()
  const load = useCallback(() => call<SavesInfo>('saves:list', id).then(r => r.success && setInfo(r)), [id])
  useEffect(() => { void load() }, [load])

  if (!info) return null
  const snap = async () => {
    setBusy('snap'); setErr(null)
    const r = await call('saves:snapshot', id)
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'Backup made' }); else setErr(r.message || "The backup wasn't made.")
    load()
  }
  const doRestore = async (s: Snap) => {
    setRestoring(null); setBusy(s.id); setErr(null)
    if (info.running) {
      const st = await call('servers:stop', id)
      if (!st.success) { setBusy(null); setErr(st.message || "The server didn't stop."); return }
    }
    const r = await call<{ undoId?: string }>('saves:restore', id, s.id)
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'World restored', body: 'The world as it was just before is kept as a backup ("Before a restore"), in case you want it back.' })
    else setErr(r.message || "The restore didn't work.")
    load(); refresh()
  }

  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Archive size={20} />} title={`${name}: world backups`}
          subtitle={everyMinutes ? `Made every ${everyMinutes} minutes while people play, and each time the server stops.` : 'Made each time the server stops.'}
          actions={<Button variant="primary" icon={<Camera size={16} />} loading={busy === 'snap'} onClick={snap} disabled={!info.world?.saved}>Back up now</Button>} />
        <p className="text-sm text-hub-subtext">{worldLine(info.world)}</p>
        {info.world && !info.world.saved && <p className="text-sm text-hub-subtext mt-1">There's nothing to back up yet: a brand-new world is first saved about a minute after the server starts.</p>}
        <p className="text-xs text-hub-subtext mt-2">{keepGameBackups ? "Palworld's own backups stay on too (in the world's backup folder): the app never removes them." : "Palworld's own backups are turned off on the Configs tab. The app's backups still work."}</p>
        <div className="flex gap-2 mt-3">
          <Button icon={<Upload size={16} />} onClick={() => setImporting(true)} disabled={!info.installed}>Bring in a co-op world</Button>
        </div>
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>

      <Card padding="none">
        {info.snapshots.length === 0
          ? <div className="p-5"><EmptyState compact icon={<History size={22} />} title="No backups yet" body="The first one is made when the server stops after its world has been saved." /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {info.snapshots.map(s => (
                <li key={s.id} className="px-5 py-3 flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <p className="text-sm text-hub-text">{new Date(s.createdAt).toLocaleString()} <span className="text-hub-subtext">· {ago(Date.parse(s.createdAt))}</span></p>
                    <p className="text-xs text-hub-subtext">{s.label || snapshotReason(s.reason, s.undo)}{s.extra?.players ? ` · ${s.extra.players} online` : ''}{s.sizeBytes ? ` · ${humanBytes(s.sizeBytes)}` : ''}</p>
                  </div>
                  {s.undo && <Badge tone="info">Undo point</Badge>}
                  {s.manual && <Badge tone="accent" title="Backups you make yourself are never cleaned up to save space">Kept for good</Badge>}
                  <Button size="sm" icon={<History size={14} />} loading={busy === s.id} onClick={() => setRestoring(s)}>Go back to this</Button>
                </li>
              ))}
            </ul>
          )}
      </Card>
      <ConfirmDialog isOpen={!!restoring} title="Go back to this backup?"
        message={`${info.running ? 'The server is running: it will be saved and stopped first. ' : ''}The world goes back to how it was ${restoring ? new Date(restoring.createdAt).toLocaleString() : ''}. The world as it is now is kept as a backup first, so you can undo this.`}
        confirmLabel={info.running ? 'Stop server and go back' : 'Go back'} onCancel={() => setRestoring(null)} onConfirm={() => restoring && doRestore(restoring)} />
      <ImportCoopDialog open={importing} onClose={() => setImporting(false)} id={id} running={info.running} onDone={() => { setImporting(false); load(); refresh() }} />
    </>
  )
}
