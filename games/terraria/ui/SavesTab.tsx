// Terraria's Saves tab: snapshots of a server's world (its .wld, the tModLoader .twld, the
// game's own .bak files, plus serverconfig.txt and the ban list), made while people play and
// every time it stops; going back to one (the world as it is now is kept first). Terraria's own
// rolling backups (.bak) keep working alongside.

import { useEffect, useState, useCallback } from 'react'
import { Archive, Camera, History, Plus } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorPanel, toast, humanBytes } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, FIELD, LABEL } from './api'
import { useTerraria } from './store'
import { ago, worldLine } from './logic'
import type { ServerView, WorldView } from './types'

interface Snap { id: string; createdAt: string; sizeBytes?: number; reason: string; undo?: boolean; manual?: boolean; label?: string; files: number; extra?: { world?: string; worldName?: string; players?: number } }
interface SavesInfo { snapshots: Snap[]; running: boolean; worlds: WorldView[] }

const REASONS: Record<string, string> = { stop: 'When the server stopped', crash: 'After the server stopped unexpectedly', auto: 'While people played', manual: 'Made by you', 'before-restore': 'Before a restore', 'before-import': 'Before a world was brought in' }

export default function SavesTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useTerraria()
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
            <label className={LABEL} htmlFor="tr-saves-server">Server</label>
            <select id="tr-saves-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerSaves key={s.id} s={s} />
      </div>
    </div>
  )
}

function ServerSaves({ s }: { s: ServerView }) {
  const [info, setInfo] = useState<SavesInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<Snap | null>(null)
  const { refresh } = useTerraria()
  const load = useCallback(() => call<SavesInfo>('saves:list', s.id).then(r => r.success && setInfo(r)), [s.id])
  useEffect(() => { void load() }, [load, s.running])
  if (!info) return null
  const snap = async () => {
    setBusy('snap'); setErr(null)
    const r = await call('saves:snapshot', s.id)
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'Backup made' }); else setErr(r.message || "The backup wasn't made.")
    load()
  }
  const doRestore = async (x: Snap) => {
    setRestoring(null); setBusy(x.id); setErr(null)
    if (info.running) {
      const st = await call('servers:stop', s.id)
      if (!st.success) { setBusy(null); setErr(st.message || "The server didn't stop."); return }
    }
    const r = await call('saves:restore', s.id, x.id)
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'World restored', body: 'The world as it was just before is kept as a backup ("Before a restore").' })
    else setErr(r.message || "The restore didn't work.")
    load(); refresh()
  }
  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Archive size={20} />} title={`${s.name}: world backups`}
          subtitle={s.snapshots.everyMinutes ? `Made every ${s.snapshots.everyMinutes} minutes while people play, and each time the server stops.` : 'Made each time the server stops.'}
          actions={<Button variant="primary" icon={<Camera size={16} />} loading={busy === 'snap'} onClick={snap} disabled={!s.world}>Back up now</Button>} />
        <p className="text-sm text-hub-subtext">{worldLine(s.world, s.newWorld)}</p>
        {info.running && <p className="text-xs text-hub-subtext mt-1">While it runs, the server saves first, so the backup is a finished save.</p>}
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>
      <Card padding="none">
        {info.snapshots.length === 0
          ? <div className="p-5"><EmptyState compact icon={<History size={22} />} title="No backups yet" body="The first one is made when the server stops after its world exists." /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {info.snapshots.map(x => (
                <li key={x.id} className="px-5 py-3 flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <p className="text-sm text-hub-text">{new Date(x.createdAt).toLocaleString()} <span className="text-hub-subtext">· {ago(Date.parse(x.createdAt))}</span></p>
                    <p className="text-xs text-hub-subtext">{x.label || REASONS[x.reason] || x.reason}{x.extra?.worldName || x.extra?.world ? ` · ${x.extra.worldName || x.extra.world!.replace(/\.wld$/, '')}` : ''}{x.extra?.players ? ` · ${x.extra.players} online` : ''}{x.sizeBytes ? ` · ${humanBytes(x.sizeBytes)}` : ''}</p>
                  </div>
                  {x.undo && <Badge tone="info">Undo point</Badge>}
                  {x.manual && <Badge tone="accent" title="Backups you make yourself are never cleaned up to save space">Kept for good</Badge>}
                  <Button size="sm" icon={<History size={14} />} loading={busy === x.id} onClick={() => setRestoring(x)}>Go back to this</Button>
                </li>
              ))}
            </ul>
          )}
      </Card>
      <ConfirmDialog isOpen={!!restoring} title="Go back to this backup?"
        message={`${info.running ? 'The server is running: it will be saved and stopped first. ' : ''}The world goes back to how it was ${restoring ? new Date(restoring.createdAt).toLocaleString() : ''}. The world as it is now is kept as a backup first, so you can undo this.`}
        confirmLabel={info.running ? 'Stop server and go back' : 'Go back'} onCancel={() => setRestoring(null)} onConfirm={() => restoring && doRestore(restoring)} />
    </>
  )
}
