// "New server": name, admin password (or one the app makes), join password, players, and how
// the world starts. The app sets the server up on its first start (the "claim" the game's
// Server Manager would ask for) and makes the world, so nobody has to do it in game. Making it
// starts the server download when needed.

import { useState } from 'react'
import { Server } from 'lucide-react'
import { Button, Details, Dialog, Field, Switch, inputClass, toast } from '../../../core/ui/ds'
import { ServerListingNote } from '../../../core/ui/game/ServerListing'
import { satisfactoryGame } from '../module'
import { call, hub } from './api'
import { useSf, installServer } from './store'
import { createProblems } from './logic'
import type { ServerView } from './types'

export default function CreateServerDialog() {
  const { creating, closeCreate, defaultInstallRoot, refresh, select, startingLocations } = useSf()
  const [name, setName] = useState('My Satisfactory server')
  const [adminPassword, setAdminPassword] = useState('')
  const [joinPassword, setJoinPassword] = useState('')
  const [maxPlayers, setMaxPlayers] = useState(4)
  const [startingLocation, setStartingLocation] = useState('Grass Fields')
  const [skipTutorial, setSkipTutorial] = useState(false)
  const [installDir, setInstallDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const problems = createProblems({ name, adminPassword, joinPassword, maxPlayers })

  const create = async () => {
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    const r = await call<{ server: ServerView }>('servers:create', { name, adminPassword, joinPassword, maxPlayers, startingLocation, skipTutorial, ...(installDir ? { installDir } : {}) })
    setBusy(false)
    if (!r.success) { toast({ tone: 'danger', title: "The server wasn't made", body: r.message }); return }
    closeCreate()
    await refresh()
    select(r.server.id)
    if (!r.server.installed) await installServer(r.server.id, toast)
  }

  return (
    <Dialog open={creating} onClose={closeCreate} title="New Satisfactory server" icon={<Server size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={closeCreate}>Cancel</Button><Button variant="primary" loading={busy} onClick={create}>Create server</Button></>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void create() }}>
        <Field label="Server name" htmlFor="sf-name" error={tried ? problems.name : undefined} hint="What friends see in their Server Manager. Your world gets this name too.">
          <input id="sf-name" className={inputClass()} value={name} onChange={e => setName(e.target.value)} maxLength={64} />
        </Field>
        <ServerListingNote listing={satisfactoryGame.server?.listing} />
        <Field label="Admin password" htmlFor="sf-admin" error={tried ? problems.adminPassword : undefined}
          hint="Leave it empty and the app makes a strong one. Either way the app keeps it safe and uses it to save and stop the server; you can copy it later.">
          <input id="sf-admin" type="password" className={inputClass()} value={adminPassword} onChange={e => setAdminPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Join password (optional)" htmlFor="sf-join" error={tried ? problems.joinPassword : undefined}
          hint="What friends type to join. Empty: anyone with your address can join.">
          <input id="sf-join" type="password" className={inputClass()} value={joinPassword} onChange={e => setJoinPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Max players" htmlFor="sf-players" error={tried ? problems.maxPlayers : undefined} hint="The game's own limit is 4. More works, but each player adds load.">
          <input id="sf-players" type="number" min={1} max={64} className={inputClass()} value={maxPlayers} onChange={e => setMaxPlayers(Number(e.target.value))} />
        </Field>
        <Field label="Where the world starts" htmlFor="sf-start" hint="Grass Fields is the easiest start.">
          <select id="sf-start" className={inputClass()} value={startingLocation} onChange={e => setStartingLocation(e.target.value)}>
            {(startingLocations.length ? startingLocations : ['Grass Fields', 'Rocky Desert', 'Northern Forest', 'Dune Desert']).map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </Field>
        <Switch checked={skipTutorial} onChange={setSkipTutorial} label="Skip the tutorial (onboarding)" description="For players who know the game already." />
        <Details label="Where the server program goes">
          <p className="text-sm text-hub-subtext break-all">{installDir || `${defaultInstallRoot} (a folder per server)`}</p>
          <Button size="sm" className="mt-2" onClick={async () => { const r = await hub().dialog.openFolder(); const p = typeof r === 'string' ? r : r?.path; if (p) setInstallDir(p) }}>Choose another folder</Button>
        </Details>
      </form>
    </Dialog>
  )
}
