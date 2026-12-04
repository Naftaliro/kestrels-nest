// "New server": the few things that matter up front (name, join password, max players,
// who can find it); the rest is on the Configs tab. The admin password is made by the app and
// kept hidden. Making it starts the server download when needed.

import { useState } from 'react'
import { Server } from 'lucide-react'
import { Button, Details, Dialog, Field, inputClass, toast } from '../../../core/ui/ds'
import { ServerListingChoice } from '../../../core/ui/game/ServerListing'
import { DEFAULT_VISIBILITY } from '../../../shared/games/listing'
import type { ServerVisibility } from '../../../shared/games/types'
import { palworldGame } from '../module'
import { call, hub } from './api'
import { usePal, installServer } from './store'
import { createProblems } from './logic'
import type { ServerView } from './types'

export default function CreateServerDialog() {
  const { creating, closeCreate, defaultInstallRoot, refresh, select } = usePal()
  const [name, setName] = useState('My Palworld server')
  const [password, setPassword] = useState('')
  const [playersN, setPlayersN] = useState(8)
  const [visibility, setVisibility] = useState<ServerVisibility>(DEFAULT_VISIBILITY)
  const [installDir, setInstallDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const problems = createProblems({ name, password, players: playersN })

  const create = async () => {
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    const r = await call<{ server: ServerView }>('servers:create', { name, password, players: playersN, visibility, ...(installDir ? { installDir } : {}) })
    setBusy(false)
    if (!r.success) { toast({ tone: 'danger', title: "The server wasn't made", body: r.message }); return }
    closeCreate()
    await refresh()
    select(r.server.id)
    // straight on to the download: nothing works without it
    if (!r.server.installed) await installServer(r.server.id, toast)
  }

  return (
    <Dialog open={creating} onClose={closeCreate} title="New Palworld server" icon={<Server size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={closeCreate}>Cancel</Button><Button variant="primary" loading={busy} onClick={create}>Create server</Button></>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void create() }}>
        <Field label="Server name" htmlFor="pw-name" error={tried ? problems.name : undefined}>
          <input id="pw-name" className={inputClass()} value={name} onChange={e => setName(e.target.value)} maxLength={64} />
        </Field>
        <ServerListingChoice listing={palworldGame.server?.listing} value={visibility} onChange={setVisibility} />
        <Field label="Join password" htmlFor="pw-pw" error={tried ? problems.password : undefined}
          hint="What friends type to join. Leave it empty and anyone with the address can join. The admin password is separate: the app makes one and keeps it for you.">
          <input id="pw-pw" type="password" className={inputClass()} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Max players" htmlFor="pw-players" error={tried ? problems.players : undefined} hint="Eight is comfortable for most PCs; Palworld allows up to 32.">
          <input id="pw-players" type="number" min={1} max={32} className={inputClass()} value={playersN} onChange={e => setPlayersN(Number(e.target.value))} />
        </Field>
        <Details label="Where the server program goes">
          <p className="text-sm text-hub-subtext break-all">{installDir || `${defaultInstallRoot} (a folder per server)`}</p>
          <Button size="sm" className="mt-2" onClick={async () => { const r = await hub().dialog.openFolder(); const p = typeof r === 'string' ? r : r?.path; if (p) setInstallDir(p) }}>Choose another folder</Button>
        </Details>
      </form>
    </Dialog>
  )
}
