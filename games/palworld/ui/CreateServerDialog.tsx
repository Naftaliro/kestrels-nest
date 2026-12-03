// "New server": the few things that matter up front (name, join password, max players,
// console friends); the rest is on the Configs tab. The admin password is made by the app and
// kept hidden. Making it starts the server download when needed.

import { useState } from 'react'
import { Server } from 'lucide-react'
import { Button, Details, Dialog, toast } from '../../../core/ui/ds'
import { call, hub, FIELD, LABEL, HELP } from './api'
import { usePal, installServer } from './store'
import { createProblems, CONSOLE_FRIENDS_HELP } from './logic'
import type { ServerView } from './types'

export default function CreateServerDialog() {
  const { creating, closeCreate, defaultInstallRoot, refresh, select } = usePal()
  const [name, setName] = useState('My Palworld server')
  const [password, setPassword] = useState('')
  const [playersN, setPlayersN] = useState(8)
  const [consoleFriends, setConsoleFriends] = useState(false)
  const [installDir, setInstallDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const problems = createProblems({ name, password, players: playersN })

  const create = async () => {
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    const r = await call<{ server: ServerView }>('servers:create', { name, password, players: playersN, consoleFriends, ...(installDir ? { installDir } : {}) })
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
        <div>
          <label className={LABEL} htmlFor="pw-name">Server name</label>
          <input id="pw-name" className={FIELD} value={name} onChange={e => setName(e.target.value)} maxLength={64} />
          {tried && problems.name && <p className="text-xs text-hub-danger mt-1">{problems.name}</p>}
        </div>
        <div>
          <label className={LABEL} htmlFor="pw-pw">Join password</label>
          <input id="pw-pw" type="password" className={FIELD} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
          <p className={HELP}>What friends type to join. Leave it empty and anyone with the address can join. The admin password is separate: the app makes one and keeps it for you.</p>
          {tried && problems.password && <p className="text-xs text-hub-danger mt-1">{problems.password}</p>}
        </div>
        <div>
          <label className={LABEL} htmlFor="pw-players">Max players</label>
          <input id="pw-players" type="number" min={1} max={32} className={FIELD} value={playersN} onChange={e => setPlayersN(Number(e.target.value))} />
          <p className={HELP}>Eight is comfortable for most PCs; Palworld allows up to 32.</p>
          {tried && problems.players && <p className="text-xs text-hub-danger mt-1">{problems.players}</p>}
        </div>
        <label className="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" className="mt-1 w-4 h-4 accent-[#cba6f7]" checked={consoleFriends} onChange={e => setConsoleFriends(e.target.checked)} />
          <span>
            <span className="text-sm font-medium text-hub-text">Let console (Xbox/PlayStation) friends join</span>
            <span className={`${HELP} block`}>{CONSOLE_FRIENDS_HELP[0]} {CONSOLE_FRIENDS_HELP[2]}</span>
          </span>
        </label>
        <Details label="Where the server program goes">
          <p className="text-sm text-hub-subtext break-all">{installDir || `${defaultInstallRoot} (a folder per server)`}</p>
          <Button size="sm" className="mt-2" onClick={async () => { const r = await hub().dialog.openFolder(); const p = typeof r === 'string' ? r : r?.path; if (p) setInstallDir(p) }}>Choose another folder</Button>
        </Details>
      </form>
    </Dialog>
  )
}
