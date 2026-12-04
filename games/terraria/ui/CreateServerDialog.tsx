// "New server": Vanilla or Modded (tModLoader), a name, the world (new or one you have), and
// the join password. Everything else is on the Configs tab. Making it starts the download.

import { useState } from 'react'
import { Server, Sparkles, Puzzle } from 'lucide-react'
import { Button, Details, Dialog, Field, Segmented, inputClass, toast } from '../../../core/ui/ds'
import { ServerListingNote } from '../../../core/ui/game/ServerListing'
import { terrariaGame } from '../module'
import type { NewWorldOptions } from '../shared/worldGen'
import type { Variant } from '../shared/constants'
import { call, hub } from './api'
import { useTerraria, installServer } from './store'
import { createProblems, variantLine } from './logic'
import { ExistingWorldList, NewWorldFields } from './WorldPicker'
import type { ServerView } from './types'

export default function CreateServerDialog() {
  const { creating, closeCreate, defaultInstallRoot, refresh, select } = useTerraria()
  const [variant, setVariant] = useState<Variant>('vanilla')
  const [name, setName] = useState('Our Terraria server')
  const [password, setPassword] = useState('')
  const [playersN, setPlayersN] = useState(8)
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [world, setWorld] = useState<NewWorldOptions>({ name: 'Our World', size: 'medium', difficulty: 'classic', evil: 'random' })
  const [existing, setExisting] = useState<{ source: number | null; file: string }>({ source: null, file: '' })
  const [installDir, setInstallDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const problems = createProblems({ name, players: playersN, world: mode === 'new' ? world : null })
  const missingWorld = mode === 'existing' && existing.source === null

  const create = async () => {
    setTried(true)
    if (Object.keys(problems).length || missingWorld) return
    setBusy(true)
    const r = await call<{ server: ServerView }>('servers:create', {
      variant, name, password, players: playersN, ...(installDir ? { installDir } : {}),
      world: mode === 'new' ? { mode: 'new', ...world } : { mode: 'existing', source: existing.source, file: existing.file },
    })
    setBusy(false)
    if (!r.success) { toast({ tone: 'danger', title: "The server wasn't made", body: r.message }); return }
    closeCreate()
    await refresh()
    select(r.server.id)
    if (!r.server.installed) await installServer(r.server.id, toast)
  }

  return (
    <Dialog open={creating} onClose={closeCreate} title="New Terraria server" icon={<Server size={18} />} size="lg"
      footer={<><Button variant="ghost" onClick={closeCreate}>Cancel</Button><Button variant="primary" loading={busy} onClick={create}>Create server</Button></>}>
      <form className="space-y-5" onSubmit={e => { e.preventDefault(); void create() }}>
        <div>
          <p className="text-sm font-medium text-hub-subtext mb-1.5">Kind of server</p>
          <Segmented<Variant> label="Kind of server" value={variant} onChange={setVariant} options={[
            { id: 'vanilla', label: 'Vanilla', icon: <Sparkles size={16} />, description: 'The newest Terraria, no mods' },
            { id: 'tmodloader', label: 'Modded (tModLoader)', icon: <Puzzle size={16} />, description: 'Workshop mods, Terraria 1.4.4' },
          ]} />
          <p className="text-xs text-hub-subtext mt-1">{variantLine(variant)} This can't be changed later: make another server for the other kind.</p>
        </div>
        <Field label="Server name" htmlFor="tr-name" error={tried ? problems.name : undefined}>
          <input id="tr-name" className={inputClass()} value={name} onChange={e => setName(e.target.value)} maxLength={64} />
        </Field>
        <ServerListingNote listing={terrariaGame.server?.listing} />
        <div>
          <p className="text-sm font-medium text-hub-subtext mb-1.5">World</p>
          <Segmented<'new' | 'existing'> label="World" size="sm" value={mode} onChange={setMode} options={[{ id: 'new', label: 'Make a new world' }, { id: 'existing', label: 'Use a world I have' }]} />
          <div className="mt-3">
            {mode === 'new'
              ? <NewWorldFields idPrefix="tr-new" world={world} onChange={setWorld} errors={tried ? { worldName: problems.worldName, seed: problems.seed } : undefined} />
              : <ExistingWorldList variant={variant} value={existing} onChange={setExisting} />}
            {tried && missingWorld && <p className="text-sm text-hub-danger mt-2">Pick a world.</p>}
          </div>
        </div>
        <Field label="Join password" htmlFor="tr-pw" hint="What friends type to join. Leave it empty and anyone with the address can join.">
          <input id="tr-pw" type="password" className={inputClass()} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Max players" htmlFor="tr-players" error={tried ? problems.players : undefined} hint="Eight is plenty for most friend groups.">
          <input id="tr-players" type="number" min={1} max={255} className={inputClass()} value={playersN} onChange={e => setPlayersN(Number(e.target.value))} />
        </Field>
        <Details label="Where the server goes">
          <p className="text-sm text-hub-subtext break-all">{installDir || `${defaultInstallRoot} (a folder per server)`}</p>
          <Button size="sm" className="mt-2" onClick={async () => { const r = await hub().dialog.openFolder(); const p = typeof r === 'string' ? r : r?.path; if (p) setInstallDir(p) }}>Choose another folder</Button>
        </Details>
      </form>
    </Dialog>
  )
}
