// Terraria's Mods tab (modded servers): tModLoader mods from the Steam Workshop. Paste a link
// or id and the app downloads it into the server's own folder (no Steam login needed) and turns
// it on. Players get the server's mods when they join; "Match my tModLoader" turns on the same
// list in your own tModLoader (your list is saved first and can be put back).

import { useCallback, useEffect, useState } from 'react'
import { Package, Plus, Trash2, Power, FolderOpen, RefreshCw, Users, Undo2, Puzzle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorPanel, toast } from '../../../core/ui/ds'
import { call, FIELD, LABEL, HELP } from './api'
import { useTerraria, stateOf } from './store'
import type { ServerView } from './types'

interface Mod { name: string; version?: string; enabled: boolean; workshopId?: string; from: 'workshop' | 'local'; side: string; tooNew?: boolean; problem?: string }
interface ModState { supported: boolean; reason?: string; tmlVersion?: string; mods: Mod[]; pending: string[]; running: boolean }
interface ClientState { found: boolean; enabled: string[]; have: Array<{ name: string; version?: string }>; backups: string[] }

const SIDE: Record<string, string> = { both: 'Server and players', client: 'Players only', server: 'Server only' }

export default function ModsTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useTerraria()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  const modded = servers.filter(s => s.variant === 'tmodloader')
  if (!modded.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Puzzle size={28} />} title="No modded server yet"
          body={servers.length ? 'Your servers are vanilla, which runs without mods. Make a "Modded (tModLoader)" server to add Workshop mods.' : 'tModLoader mods come from the Steam Workshop. Make a "Modded (tModLoader)" server, then add mods to it here.'}
          action={{ label: 'Create a modded server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const s = modded.find(x => x.id === selected) || modded[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        {modded.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="tr-mods-server">Server</label>
            <select id="tr-mods-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {modded.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerMods key={s.id} s={s} />
      </div>
    </div>
  )
}

function ServerMods({ s }: { s: ServerView }) {
  const { states, installLines } = useTerraria()
  const [st, setSt] = useState<ModState | null>(null)
  const [client, setClient] = useState<ClientState | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    call<ModState>('mods:state', s.id).then(r => r.success && setSt(r))
    call<{ client: ClientState }>('mods:client').then(r => r.success && setClient(r.client))
  }, [s.id])
  useEffect(() => { load() }, [load])
  const running = stateOf(s, states) !== 'stopped' && stateOf(s, states) !== 'crashed'
  if (!st) return null
  const run = async (key: string, f: () => Promise<{ success: boolean; message?: string }>, ok?: string) => {
    setBusy(key); setErr(null)
    const r = await f()
    setBusy(null)
    if (!r.success) setErr(r.message || "That didn't work.")
    else if (ok || r.message) toast({ tone: 'success', title: ok || 'Done', body: r.message })
    load()
  }
  const enabled = st.mods.filter(m => m.enabled)
  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Package size={20} />} title={`${s.name}: mods`}
          subtitle={`${enabled.length} on${st.tmlVersion ? ` · tModLoader ${st.tmlVersion}` : ''}. The server loads them when it starts.`} />
        {running && <p className="text-sm text-hub-warn mb-2">Stop the server to change its mods.</p>}
        <form className="flex gap-2 flex-wrap" onSubmit={e => { e.preventDefault(); if (text.trim()) void run('add', () => call('mods:add', s.id, text), 'Mods added').then(() => setText('')) }}>
          <input aria-label="Workshop link or id" className={`${FIELD} flex-1 min-w-[260px]`} value={text} disabled={running} onChange={e => setText(e.target.value)}
            placeholder="Paste Workshop links or ids (steamcommunity.com/sharedfiles/filedetails/?id=...)" />
          <Button type="submit" variant="primary" icon={<Plus size={16} />} loading={busy === 'add'} disabled={running || !text.trim()}>Add</Button>
        </form>
        <p className={HELP}>Downloaded straight from the Workshop into this server's folder; you don't need to subscribe. Several at once: paste them separated by spaces or lines.</p>
        {busy && installLines.length > 0 && <p className="text-sm text-hub-subtext mt-1" aria-live="polite">{installLines[installLines.length - 1]}</p>}
        <div className="flex gap-2 mt-3 flex-wrap">
          <Button size="sm" icon={<RefreshCw size={14} />} loading={busy === 'update'} disabled={running || !st.mods.some(m => m.workshopId)} onClick={() => run('update', () => call('mods:update', s.id), 'Mods updated')}>Update all</Button>
          <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'mods')}>Mods folder</Button>
          <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'modconfigs')}>Mod settings folder</Button>
        </div>
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>

      <Card padding="none">
        {st.mods.length === 0
          ? <div className="p-5"><EmptyState compact icon={<Package size={22} />} title="No mods yet" body="Add one from the Workshop above. Magic Storage (2563309347), Boss Checklist (2669644269) and Recipe Browser (2619954303) are popular first picks." /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {st.mods.map(m => (
                <li key={m.workshopId || m.name} className="px-5 py-3 flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <p className="text-sm text-hub-text">{m.name} {m.version && <span className="text-hub-subtext">{m.version}</span>}</p>
                    <p className="text-xs text-hub-subtext">{m.from === 'workshop' ? `Workshop ${m.workshopId}` : 'Put in the Mods folder by hand'} · {SIDE[m.side] || m.side}</p>
                    {m.problem && <p className="text-xs text-hub-warn">{m.problem}</p>}
                  </div>
                  {m.enabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}
                  {!m.problem && <Button size="sm" icon={<Power size={14} />} disabled={running} loading={busy === `t:${m.name}`} onClick={() => run(`t:${m.name}`, () => call('mods:toggle', s.id, m.name, !m.enabled))}>{m.enabled ? 'Turn off' : 'Turn on'}</Button>}
                  <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={running} loading={busy === `r:${m.name}`} onClick={() => run(`r:${m.name}`, () => call('mods:remove', s.id, m.workshopId ? { workshopId: m.workshopId } : { name: m.name }))}>Remove</Button>
                </li>
              ))}
            </ul>
          )}
      </Card>

      <Card>
        <CardHeader icon={<Users size={18} />} title="Your own tModLoader" subtitle={client?.found ? `${client.enabled.length} mods on in your tModLoader.` : "tModLoader isn't set up on this PC (free on Steam; start it once)."} />
        <p className="text-sm text-hub-subtext">Friends get the server's mods when they join. To play with exactly the server's list yourself, match it here. Friends do the same with your share code.</p>
        <div className="flex gap-2 mt-3 flex-wrap">
          <Button icon={<Users size={16} />} disabled={!client?.found} loading={busy === 'match'} onClick={() => run('match', () => call('mods:matchClient', s.id), 'Your tModLoader matches the server')}>Match my tModLoader</Button>
          {client?.backups.length ? <Button variant="ghost" icon={<Undo2 size={16} />} loading={busy === 'undo'} onClick={() => run('undo', () => call('mods:clientRestore', client.backups[0]), 'Your own list is back')}>Put my list back</Button> : null}
        </div>
      </Card>
    </>
  )
}
