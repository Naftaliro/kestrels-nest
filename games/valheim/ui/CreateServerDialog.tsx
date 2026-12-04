// "New server": the few things that matter up front (name, world, password, crossplay, how
// hard), the rest is on the Configs tab. Making it starts the server download when needed.

import { useState } from 'react'
import { Server } from 'lucide-react'
import { Button, Details, Dialog, toast } from '../../../core/ui/ds'
import { ServerListingChoice } from '../../../core/ui/game/ServerListing'
import { DEFAULT_VISIBILITY } from '../../../shared/games/listing'
import type { ServerVisibility } from '../../../shared/games/types'
import { valheimGame } from '../module'
import { valheimFriendsJoin, valheimListingProblem } from '../shared/listing'
import { call, hub, FIELD, LABEL, HELP } from './api'
import { useVh } from './store'
import { createProblems, PRESETS } from './logic'
import type { ServerView } from './types'

export default function CreateServerDialog() {
  const { creating, closeCreate, defaultInstallDir, refresh, select, servers } = useVh()
  const [name, setName] = useState('My Valheim server')
  const [world, setWorld] = useState('MyWorld')
  const [password, setPassword] = useState('')
  const [crossplay, setCrossplay] = useState(true)
  const [visibility, setVisibility] = useState<ServerVisibility>(DEFAULT_VISIBILITY)
  const [preset, setPreset] = useState('normal')
  const [installDir, setInstallDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const problems = createProblems({ name, world, password })
  const listingProblem = valheimListingProblem(visibility, password)
  const dir = installDir || servers[0]?.installDir || defaultInstallDir

  const create = async () => {
    setTried(true)
    if (Object.keys(problems).length || listingProblem) return
    setBusy(true)
    const r = await call<{ server: ServerView }>('servers:create', { name, world, password, crossplay, visibility, preset, installDir: dir })
    setBusy(false)
    if (!r.success) { toast({ tone: 'danger', title: "The server wasn't made", body: r.message }); return }
    closeCreate()
    await refresh()
    select(r.server.id)
    if (!r.server.installed) {
      // straight on to the download: nothing works without it
      const st = useVh.getState()
      st.setInstalling(true)
      const i = await call('servers:install', r.server.installDir)
      st.setInstalling(false)
      if (i.success) toast({ tone: 'success', title: 'The Valheim server is installed', body: 'Press Start server when you are ready.' })
      else toast({ tone: 'danger', title: "The server didn't install", body: i.message })
      st.refresh()
    }
  }

  return (
    <Dialog open={creating} onClose={closeCreate} title="New Valheim server" icon={<Server size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={closeCreate}>Cancel</Button><Button variant="primary" loading={busy} onClick={create}>Create server</Button></>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void create() }}>
        <div>
          <label className={LABEL} htmlFor="vh-name">Server name</label>
          <input id="vh-name" className={FIELD} value={name} onChange={e => setName(e.target.value)} maxLength={64} />
          {tried && problems.name && <p className="text-xs text-hub-danger mt-1">{problems.name}</p>}
        </div>
        <ServerListingChoice listing={valheimGame.server?.listing} value={visibility} onChange={setVisibility}
          friendsJoin={valheimFriendsJoin(crossplay)} problem={tried ? listingProblem : undefined} />
        <div>
          <label className={LABEL} htmlFor="vh-world">World</label>
          <input id="vh-world" className={FIELD} value={world} onChange={e => setWorld(e.target.value)} maxLength={64} />
          <p className={HELP}>A new name makes a new world. You can bring in a world from your own game later (Saves tab).</p>
          {tried && problems.world && <p className="text-xs text-hub-danger mt-1">{problems.world}</p>}
        </div>
        <div>
          <label className={LABEL} htmlFor="vh-pw">Password</label>
          <input id="vh-pw" type="password" className={FIELD} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
          <p className={HELP}>At least 5 characters. Leave it empty and anyone with the code or address can join.</p>
          {tried && problems.password && <p className="text-xs text-hub-danger mt-1">{problems.password}</p>}
        </div>
        <label className="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" className="mt-1 w-4 h-4 accent-[#cba6f7]" checked={crossplay} onChange={e => setCrossplay(e.target.checked)} />
          <span>
            <span className="text-sm font-medium text-hub-text">Crossplay (recommended)</span>
            <span className={`${HELP} block`}>Friends join with a short code, nothing to set up on your router, and Xbox and PC Game Pass players can join too. Turn it off only if everyone is on Steam and you'd rather they connect to your address directly.</span>
          </span>
        </label>
        <div>
          <label className={LABEL} htmlFor="vh-preset">Difficulty</label>
          <select id="vh-preset" className={FIELD} value={preset} onChange={e => setPreset(e.target.value)}>
            {PRESETS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
          <p className={HELP}>Valheim's world modifier presets. Fine-tune them later on the Configs tab.</p>
        </div>
        <Details label="Where the server program goes">
          <p className="text-sm text-hub-subtext break-all">{dir}</p>
          <Button size="sm" className="mt-2" onClick={async () => { const r = await hub().dialog.openFolder(); const p = typeof r === 'string' ? r : r?.path; if (p) setInstallDir(p) }}>Choose another folder</Button>
        </Details>
      </form>
    </Dialog>
  )
}
