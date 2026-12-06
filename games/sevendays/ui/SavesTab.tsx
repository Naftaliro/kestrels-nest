// 7 Days to Die's Saves tab: a server's world snapshots (while people play and every time it
// stops), going back to one (the world as it is now is kept first, so a restore can be undone).
// A snapshot holds the save the server loads, a random world it generated, the admin list and
// the server's settings.

import { useEffect, useState, useCallback } from 'react'
import { Archive, Camera, History, Plus, Trash2, FolderOpen } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorPanel, IconButton, toast, humanBytes } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, FIELD, LABEL } from './api'
import { useSeven } from './store'
import { snapshotReason, ago, worldLine, worldName } from './logic'
import type { WorldView } from './types'

interface Snap { id: string; createdAt: string; sizeBytes?: number; reason: string; undo?: boolean; manual?: boolean; label?: string; files: number; extra?: { world?: string; game?: string; players?: number } }
interface SavesInfo { snapshots: Snap[]; running: boolean; installed: boolean; world: WorldView | null; saves: Array<{ world: string; game: string; modifiedAtMs: number | null }> }

export default function SavesTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useSeven()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<Archive size={28} />} title="No server worlds yet" body="Backups of a server's world are made while people play and every time it stops. Make a server to start."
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
            <label className={LABEL} htmlFor="sd-saves-server">Server</label>
            <select id="sd-saves-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerSaves key={s.id} id={s.id} name={s.name} everyMinutes={s.snapshots.everyMinutes} />
      </div>
    </div>
  )
}

function ServerSaves({ id, name, everyMinutes }: { id: string; name: string; everyMinutes: number }) {
  const [info, setInfo] = useState<SavesInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<Snap | null>(null)
  const [removing, setRemoving] = useState<Snap | null>(null)
  const { refresh } = useSeven()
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
  const doRemove = async (s: Snap) => {
    setRemoving(null)
    const r = await call('saves:delete', id, s.id)
    if (!r.success) toast({ tone: 'danger', title: "It wasn't removed", body: r.message })
    load()
  }
  const others = info.saves.filter(x => !(info.world && x.world === info.world.world && x.game === info.world.game))

  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Archive size={20} />} title={`${name}: world backups`}
          subtitle={everyMinutes ? `Made every ${everyMinutes} minutes while people play, and each time the server stops.` : 'Made each time the server stops.'}
          actions={<Button variant="primary" icon={<Camera size={16} />} loading={busy === 'snap'} onClick={snap} disabled={!info.world}>Back up now</Button>} />
        <p className="text-sm text-hub-subtext">{worldLine(info.world)}{info.world?.sizeBytes ? ` ${humanBytes(info.world.sizeBytes)}.` : ''}</p>
        {info.running && <p className="text-xs text-hub-subtext mt-1">The server is asked to save first, so a backup of a running world is a finished save.</p>}
        {others.length > 0 && <p className="text-xs text-hub-subtext mt-2">Other saves in this server's folder: {others.map(o => `${worldName(o.world)} "${o.game}"`).join(', ')}. Pick one on the Configs tab (World, Save name).</p>}
        <div className="flex gap-2 mt-3">
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', id, info.world ? 'world' : 'data')}>Open the world folder</Button>
        </div>
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>

      <Card padding="none">
        {info.snapshots.length === 0
          ? <div className="p-5"><EmptyState compact icon={<History size={22} />} title="No backups yet" body="The first one is made when the server stops, once it has made its world." /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {info.snapshots.map(s => (
                <li key={s.id} className="px-5 py-3 flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <p className="text-sm text-hub-text">{new Date(s.createdAt).toLocaleString()} <span className="text-hub-subtext">· {ago(Date.parse(s.createdAt))}</span></p>
                    <p className="text-xs text-hub-subtext">{s.label || snapshotReason(s.reason, s.undo)}{s.extra?.world ? ` · ${worldName(s.extra.world)}${s.extra.game ? ` "${s.extra.game}"` : ''}` : ''}{s.extra?.players ? ` · ${s.extra.players} online` : ''}{s.sizeBytes ? ` · ${humanBytes(s.sizeBytes)}` : ''}</p>
                  </div>
                  {s.undo && <Badge tone="info">Undo point</Badge>}
                  {s.manual && <Badge tone="accent" title="Backups you make yourself are never cleaned up to save space">Kept for good</Badge>}
                  <Button size="sm" icon={<History size={14} />} loading={busy === s.id} onClick={() => setRestoring(s)}>Go back to this</Button>
                  <IconButton size="sm" label="Remove this backup" icon={<Trash2 size={14} />} onClick={() => setRemoving(s)} />
                </li>
              ))}
            </ul>
          )}
      </Card>
      <ConfirmDialog isOpen={!!restoring} title="Go back to this backup?"
        message={`${info.running ? 'The server is running: it will be saved and stopped first. ' : ''}The world goes back to how it was ${restoring ? new Date(restoring.createdAt).toLocaleString() : ''}. The world as it is now is kept as a backup first, so you can undo this.`}
        confirmLabel={info.running ? 'Stop server and go back' : 'Go back'} onCancel={() => setRestoring(null)} onConfirm={() => restoring && doRestore(restoring)} />
      <ConfirmDialog isOpen={!!removing} title="Remove this backup?" message="Only this copy goes. The world itself and the other backups stay."
        confirmLabel="Remove" danger onCancel={() => setRemoving(null)} onConfirm={() => removing && doRemove(removing)} />
    </>
  )
}
