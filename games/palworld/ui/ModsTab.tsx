// Palworld's Mods tab: server mods, the official 1.0 way (Windows dedicated server only,
// experimental in Palworld itself). Subscribe to a mod in Steam, let Steam download it, then
// add it here: it is copied to the server and turned on. The server sets mods up itself on its
// next start. "Start without mods" is there for when a mod breaks it. (On Linux the shell shows
// "not on your OS" instead of this tab.)

import { useCallback, useEffect, useState } from 'react'
import { Package, Plus, Trash2, Play, Power, FolderOpen, AlertTriangle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorPanel, toast } from '../../../core/ui/ds'
import { call, FIELD, LABEL, HELP } from './api'
import { usePal, stateOf } from './store'
import { sideLabel } from './logic'

interface Mod { folder: string; packageName: string; name: string; version?: string; author?: string; enabled: boolean; side: { side: string }; missing: string[]; problem?: string }
interface ModState { support: { workshop: boolean; reason: string }; masterOn: boolean; mods: Mod[]; running: boolean }
interface Item { workshopId: string; name: string; packageName?: string; version?: string; problem?: string; side?: { side: string } }

export default function ModsTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = usePal()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Package size={28} />} title="No server yet" body="Palworld server mods come from the Steam Workshop. Make a server first, then add mods to it here."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const s = servers.find(x => x.id === selected) || servers[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="pw-mods-server">Server</label>
            <select id="pw-mods-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerMods key={s.id} id={s.id} name={s.name} />
      </div>
    </div>
  )
}

function ServerMods({ id, name }: { id: string; name: string }) {
  const { states, servers, refresh } = usePal()
  const sv = servers.find(x => x.id === id)!
  const running = stateOf(sv, states) !== 'stopped' && stateOf(sv, states) !== 'crashed'
  const [st, setSt] = useState<ModState | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => call<ModState>('mods:state', id).then(r => r.success && setSt(r)), [id])
  useEffect(() => { void load() }, [load, running])
  if (!st) return null
  const run = async (key: string, channel: string, ...args: unknown[]) => {
    setBusy(key); setErr(null)
    const r = await call(channel, id, ...args)
    setBusy(null)
    if (!r.success) setErr(r.message || "That didn't work.")
    load(); refresh()
    return r.success
  }
  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Package size={20} />} title={`${name}: server mods`}
          subtitle="Palworld calls server mods experimental. The server sets them up itself the next time it starts."
          actions={<Button variant="primary" icon={<Plus size={16} />} disabled={running} onClick={() => setAdding(true)}>Add from the Workshop</Button>} />
        {running && <p className="text-sm text-hub-warn">Stop the server to change its mods.</p>}
        <div className="flex gap-2 flex-wrap mt-2">
          {st.mods.length > 0 && <Button size="sm" icon={<Power size={14} />} loading={busy === 'all'} disabled={running} onClick={() => run('all', 'mods:all', !st.masterOn)}>{st.masterOn ? 'Turn all mods off' : 'Turn mods on'}</Button>}
          {st.mods.length > 0 && !running && <Button size="sm" variant="ghost" icon={<Play size={14} />} loading={busy === 'nomods'} onClick={async () => { if (await run('nomods', 'mods:startWithout')) toast({ tone: 'success', title: 'Starting once without mods' }) }}>Start once without mods</Button>}
          <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', id, 'mods')}>Mods folder</Button>
        </div>
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>
      <Card padding="none">
        {st.mods.length === 0
          ? <div className="p-5"><EmptyState compact icon={<Package size={22} />} title="No server mods" body="Subscribe to a Palworld mod on the Steam Workshop, let Steam download it, then add it here." /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {st.mods.map(m => (
                <li key={m.folder} className="px-5 py-3 flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <p className="text-sm text-hub-text">{m.name}{m.version ? <span className="text-hub-subtext"> · {m.version}</span> : null}</p>
                    <p className="text-xs text-hub-subtext">{m.author ? `${m.author} · ` : ''}Needed by: {sideLabel(m.side.side).label}</p>
                    {m.problem && <p className="text-xs text-hub-danger flex items-center gap-1"><AlertTriangle size={12} aria-hidden />{m.problem}</p>}
                    {m.missing.length > 0 && <p className="text-xs text-hub-warn">Needs: {m.missing.join(', ')}</p>}
                  </div>
                  <Badge tone={m.enabled ? 'success' : 'neutral'}>{m.enabled ? 'On' : 'Off'}</Badge>
                  {!m.problem && <Button size="sm" disabled={running} loading={busy === m.folder} onClick={() => run(m.folder, 'mods:toggle', m.packageName, !m.enabled)}>{m.enabled ? 'Turn off' : 'Turn on'}</Button>}
                  <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={running} aria-label={`Remove ${m.name}`} loading={busy === `rm:${m.folder}`} onClick={() => run(`rm:${m.folder}`, 'mods:remove', m.folder)}>Remove</Button>
                </li>
              ))}
            </ul>
          )}
      </Card>
      <AddDialog open={adding} onClose={() => setAdding(false)} onAdd={async (wid) => { if (await run(`add:${wid}`, 'mods:add', wid)) { setAdding(false); toast({ tone: 'success', title: 'Mod added and turned on' }) } }} busy={busy?.startsWith('add:') ?? false} />
    </>
  )
}

function AddDialog({ open, onClose, onAdd, busy }: { open: boolean; onClose: () => void; onAdd: (id: string) => void; busy: boolean }) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [pick, setPick] = useState('')
  useEffect(() => { if (open) { setPick(''); call<{ items: Item[] }>('mods:workshop').then(r => setItems(r.success ? r.items : [])) } }, [open])
  const usable = (items || []).filter(i => i.packageName)
  return (
    <Dialog open={open} onClose={onClose} title="Add a mod from the Workshop" icon={<Package size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!pick} onClick={() => onAdd(pick)}>Add to the server</Button></>}>
      {items === null ? <p className="text-sm text-hub-subtext">Looking at your Workshop downloads...</p> : usable.length === 0
        ? <p className="text-sm text-hub-subtext">No Palworld mods in your Workshop downloads yet. Subscribe to one on the Steam Workshop and let Steam download it (start Palworld once if it doesn't), then come back.</p>
        : (
          <>
            <label className={LABEL} htmlFor="pw-ws">Mod</label>
            <select id="pw-ws" className={FIELD} value={pick} onChange={e => setPick(e.target.value)}>
              <option value="">Pick a mod</option>
              {usable.map(i => <option key={i.workshopId} value={i.workshopId}>{i.name}{i.version ? ` (${i.version})` : ''}</option>)}
            </select>
            <p className={HELP}>It's copied to the server's Mods folder and turned on. Your own game keeps its copy.</p>
          </>
        )}
    </Dialog>
  )
}
