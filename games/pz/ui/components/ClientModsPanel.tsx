// The mods in the profile Project Zomboid's own game uses (the main menu's mod list, for
// single-player and before joining): turn them on and off, change the load order, add any
// mod the game can load. Each change is written to the game's list right away. Servers keep
// their own lists (below this on the Mods tab).

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUp, ArrowDown, X, Plus, Package, Search } from 'lucide-react'
import { Badge, Button, Card, CardHeader, ErrorPanel, toast } from '../../../../core/ui/ds'
import { profilesApi } from '../../../../core/ui/mods/api'

interface ClientMod { id: string; name: string; enabled: boolean; workshopId?: string; requires?: string[] }
interface Installed { id: string; name: string; workshopId?: string; folder?: string; requires: string[] }
type R<T> = Promise<{ success: boolean; message?: string } & Partial<T>>

const api = () => (window as unknown as { hub: { games: { pz: { clientMods: {
  installed(): R<{ mods: Installed[] }>
  profile(id: string): R<{ profile: { id: string; name: string; mods: ClientMod[] }; zomboidFound: boolean }>
  setList(id: string, mods: ClientMod[]): R<object>
} } } } }).hub.games.pz.clientMods

export default function ClientModsPanel({ refresh }: { refresh: number }) {
  const [active, setActive] = useState<{ id: string; name: string } | null | undefined>(undefined)
  const [mods, setMods] = useState<ClientMod[]>([])
  const [installed, setInstalled] = useState<Installed[]>([])
  const [found, setFound] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    const l = await profilesApi.list('pz')
    if (!l.success) { setErr(l.message || "The mod profiles didn't load."); return }
    const p = l.profiles.find(x => x.id === l.active)
    if (!p || p.vanilla || l.diagnosing) { setActive(null); return }
    const [r, i] = await Promise.all([api().profile(p.id), api().installed()])
    if (!r.success || !r.profile) { setErr(r.message || "The profile didn't load."); return }
    setErr(null)
    setActive({ id: p.id, name: p.name })
    setMods(r.profile.mods)
    setFound(r.zomboidFound !== false)
    if (i.success && i.mods) setInstalled(i.mods)
  }, [])
  useEffect(() => { void load() }, [load, refresh])
  useEffect(() => profilesApi.onChanged(g => { if (g === 'pz') void load() }), [load])

  const save = async (next: ClientMod[]) => {
    if (!active) return
    const before = mods
    setMods(next)
    const r = await api().setList(active.id, next)
    if (!r.success) { setMods(before); toast({ tone: 'danger', title: "The change wasn't saved", body: r.message }) }
  }
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= mods.length) return
    const next = [...mods]
    ;[next[i], next[j]] = [next[j], next[i]]
    void save(next)
  }
  const missing = (m: ClientMod) => installed.length > 0 && !installed.some(x => x.id === m.id)
  const needsOff = (m: ClientMod) => m.enabled ? (m.requires || []).filter(r => !mods.some(x => x.id === r && x.enabled)) : []
  const addable = useMemo(() => {
    const s = q.trim().toLowerCase()
    return installed.filter(m => !mods.some(x => x.id === m.id) && (!s || m.name.toLowerCase().includes(s) || m.id.toLowerCase().includes(s))).slice(0, 60)
  }, [installed, mods, q])

  if (err) return <Card tone="danger"><ErrorPanel compact title="Your game's mods didn't load" body={err} onRetry={load} /></Card>
  if (active === undefined) return null
  if (active === null) return null

  return (
    <Card data-testid="pz-client-mods">
      <CardHeader icon={<Package size={18} />} title={`Mods in "${active.name}"`}
        subtitle="Top to bottom is the order the game loads them. Changes go straight to the game's mod list."
        actions={<Button size="sm" icon={<Plus size={14} />} onClick={() => setAdding(a => !a)}>{adding ? 'Done adding' : 'Add mods'}</Button>} />
      {!found && <p className="text-sm text-hub-warn mb-3">Project Zomboid's Zomboid folder wasn't found. Start the game once so it makes it.</p>}

      {mods.length === 0 && !adding && <p className="text-sm text-hub-subtext">No mods in this profile yet. "Add mods" lists every mod you have from the Workshop or in Zomboid/mods.</p>}
      <ul className="divide-y divide-hub-border">
        {mods.map((m, i) => {
          const off = needsOff(m)
          return (
            <li key={m.id} className="flex items-center gap-3 py-2">
              <input type="checkbox" className="w-4 h-4 accent-[#cba6f7] flex-shrink-0" aria-label={`${m.name} on`} checked={m.enabled}
                onChange={e => save(mods.map(x => (x.id === m.id ? { ...x, enabled: e.target.checked } : x)))} />
              <span className="flex-1 min-w-0">
                <span className={`block text-sm truncate ${m.enabled ? 'text-hub-text' : 'text-hub-subtext'}`}>{m.name}</span>
                <span className="block text-xs text-hub-muted truncate">{m.id}{m.workshopId ? ` · Workshop ${m.workshopId}` : ' · Zomboid/mods'}</span>
              </span>
              {missing(m) && <Badge tone="warn" title="Subscribe to it in Steam; the game skips mods it can't find.">Not on this PC</Badge>}
              {off.length > 0 && <Badge tone="warn" title={`Needs ${off.join(', ')} on`}>Needs {off.length === 1 ? off[0] : `${off.length} mods`}</Badge>}
              <span className="flex gap-1">
                <button className="p-2 rounded hover:bg-hub-card text-hub-subtext disabled:opacity-30" aria-label={`Move ${m.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
                <button className="p-2 rounded hover:bg-hub-card text-hub-subtext disabled:opacity-30" aria-label={`Move ${m.name} down`} disabled={i === mods.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
                <button className="p-2 rounded hover:bg-hub-card text-hub-subtext" aria-label={`Take ${m.name} out of this profile`} onClick={() => save(mods.filter(x => x.id !== m.id))}><X size={14} /></button>
              </span>
            </li>
          )
        })}
      </ul>

      {adding && (
        <div className="mt-3 rounded-lg border border-hub-border p-3">
          <label className="relative block">
            <Search size={14} className="absolute left-3 top-3 text-hub-muted" aria-hidden />
            <input className="w-full h-10 pl-8 pr-3 rounded-lg bg-hub-base border border-hub-border text-sm text-hub-text focus:outline-none focus:border-hub-accent" placeholder="Search your mods" aria-label="Search your mods" value={q} onChange={e => setQ(e.target.value)} />
          </label>
          {installed.length === 0 && <p className="text-sm text-hub-subtext mt-2">No mods found on this PC. Subscribe to some on the Steam Workshop; they show up here once Steam has downloaded them.</p>}
          <ul className="mt-2 max-h-72 overflow-y-auto divide-y divide-hub-border">
            {addable.map(m => (
              <li key={m.id} className="flex items-center gap-3 py-1.5">
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-hub-text truncate">{m.name}</span>
                  <span className="block text-xs text-hub-muted truncate">{m.id}{m.requires.length ? ` · needs ${m.requires.join(', ')}` : ''}</span>
                </span>
                <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => {
                  // what it needs comes first, so the order is right
                  const need = m.requires.filter(r => !mods.some(x => x.id === r)).map(r => installed.find(x => x.id === r)).filter((x): x is Installed => !!x)
                  const row = (x: Installed): ClientMod => ({ id: x.id, name: x.name, enabled: true, requires: x.requires, ...(x.workshopId ? { workshopId: x.workshopId } : {}) })
                  void save([...mods, ...need.map(row), row(m)])
                }}>Add</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
