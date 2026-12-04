// "New server": a few plain choices (name, password, players, who can join, caves, PvP, the
// world's style). Everything else is on the Configs tab. Making the first one starts the
// server download (one install for all DST servers).

import { useState } from 'react'
import { Server, Globe, Home } from 'lucide-react'
import { Button, Dialog, Field, Segmented, Switch, inputClass, toast } from '../../../core/ui/ds'
import { ServerListingNote } from '../../../core/ui/game/ServerListing'
import { dstGame } from '../module'
import { call } from './api'
import { useDst, installServer } from './store'
import { ACCESS_CHOICES, createProblems } from './logic'
import type { Access, ServerView } from './types'

export default function CreateServerDialog() {
  const { creating, closeCreate, refresh, select, playstyles, install } = useDst()
  const [name, setName] = useState('My DST server')
  const [password, setPassword] = useState('')
  const [maxPlayers, setMaxPlayers] = useState(6)
  const [access, setAccess] = useState<Access>('internet')
  const [caves, setCaves] = useState(true)
  const [pvp, setPvp] = useState(false)
  const [playstyle, setPlaystyle] = useState('survival')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const problems = createProblems({ name, password, maxPlayers })

  const create = async () => {
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    const r = await call<{ server: ServerView }>('servers:create', { name, password, maxPlayers, access, caves, pvp, playstyle })
    setBusy(false)
    if (!r.success) { toast({ tone: 'danger', title: "The server wasn't made", body: r.message }); return }
    closeCreate()
    await refresh()
    select(r.server.id)
    if (!install.installed) await installServer(toast)
  }

  return (
    <Dialog open={creating} onClose={closeCreate} title="New Don't Starve Together server" icon={<Server size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={closeCreate}>Cancel</Button><Button variant="primary" loading={busy} onClick={create}>Create server</Button></>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void create() }}>
        <Field label="Server name" htmlFor="dst-name" error={tried ? problems.name : undefined}>
          <input id="dst-name" className={inputClass()} value={name} onChange={e => setName(e.target.value)} maxLength={80} />
        </Field>
        <Field label="Join password" htmlFor="dst-pw" error={tried ? problems.password : undefined} hint="Empty: anyone who finds the server can join.">
          <input id="dst-pw" type="password" className={inputClass()} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" maxLength={64} />
        </Field>
        <div>
          <p className="text-sm font-medium text-hub-subtext mb-1.5">Who can join</p>
          <Segmented<Access> label="Who can join" value={access} onChange={setAccess} options={[
            { id: 'internet', label: ACCESS_CHOICES.internet.label, description: ACCESS_CHOICES.internet.help, icon: <Globe size={16} /> },
            { id: 'home', label: ACCESS_CHOICES.home.label, description: ACCESS_CHOICES.home.help, icon: <Home size={16} /> },
          ]} />
          {access === 'internet' && <ServerListingNote className="mt-2" listing={dstGame.server?.listing} showQuestion={false} />}
        </div>
        <Field label="World style" htmlFor="dst-style" hint={playstyles.find(p => p.id === playstyle)?.help}>
          <select id="dst-style" className={inputClass()} value={playstyle} onChange={e => setPlaystyle(e.target.value)}>
            {playstyles.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </Field>
        <Switch checked={caves} onChange={setCaves} label="Caves" description="A second world under the surface, joined by sinkholes. The server runs it as its own program: about twice the memory (roughly 1.5 GB more)." />
        <Switch checked={pvp} onChange={setPvp} label="Players can hurt each other (PvP)" />
        <Field label="Max players" htmlFor="dst-players" error={tried ? problems.maxPlayers : undefined} hint="Six to eight is comfortable on most PCs.">
          <input id="dst-players" type="number" min={1} max={64} className={inputClass()} value={maxPlayers} onChange={e => setMaxPlayers(Number(e.target.value))} />
        </Field>
      </form>
    </Dialog>
  )
}
