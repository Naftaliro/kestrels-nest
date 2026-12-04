// "New server": the things that matter up front (name, world, difficulty, join password, max
// players); everything else is on the Configs tab. The admin console the app uses stays on
// this PC with no password. Making the first server starts the download of the server program.

import { useState } from 'react'
import { Server } from 'lucide-react'
import { Button, Details, Dialog, Field, inputClass, toast } from '../../../core/ui/ds'
import { ServerListingChoice } from '../../../core/ui/game/ServerListing'
import { DEFAULT_VISIBILITY } from '../../../shared/games/listing'
import type { ServerVisibility } from '../../../shared/games/types'
import { sevenDaysGame } from '../module'
import { DIFFICULTY_PRESETS } from '../shared/sandbox'
import { call, hub } from './api'
import { useSeven, installServer } from './store'
import { createProblems, codeFor, WORLD_CHOICES } from './logic'
import type { ServerView } from './types'

const BRANCHES = [
  { value: 'public', label: 'The current version (recommended)' },
  { value: 'latest_experimental', label: 'Experimental (the next version, may break)' },
]

export default function CreateServerDialog() {
  const { creating, closeCreate, defaultInstallRoot, refresh, select, servers } = useSeven()
  const [name, setName] = useState('My 7 Days server')
  const [password, setPassword] = useState('')
  const [visibility, setVisibility] = useState<ServerVisibility>(DEFAULT_VISIBILITY)
  const [maxPlayers, setMaxPlayers] = useState(8)
  const [world, setWorld] = useState('Navezgane')
  const [seed, setSeed] = useState('MyGame')
  const [preset, setPreset] = useState('adventurer')
  const [customCode, setCustomCode] = useState('')
  const [branch, setBranch] = useState('public')
  const [installDir, setInstallDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const problems = createProblems({ name, password, maxPlayers, world, seed, preset, customCode })
  const shared = servers.find(s => s.branch === branch && s.installed)

  const create = async () => {
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    const r = await call<{ server: ServerView }>('servers:create', {
      name, password, visibility, maxPlayers, world, ...(world === 'RWG' ? { seed } : {}), sandboxCode: codeFor(preset, customCode), branch,
      ...(installDir ? { installDir } : {}),
    })
    setBusy(false)
    if (!r.success) { toast({ tone: 'danger', title: "The server wasn't made", body: r.message }); return }
    closeCreate()
    await refresh()
    select(r.server.id)
    // straight on to the download: nothing works without it
    if (!r.server.installed) await installServer(r.server.id, toast)
  }

  return (
    <Dialog open={creating} onClose={closeCreate} title="New 7 Days to Die server" icon={<Server size={18} />} size="lg"
      footer={<><Button variant="ghost" onClick={closeCreate}>Cancel</Button><Button variant="primary" loading={busy} onClick={create}>Create server</Button></>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void create() }}>
        <Field label="Server name" htmlFor="sd-name" error={tried ? problems.name : undefined} hint="What players see when they join.">
          <input id="sd-name" className={inputClass()} value={name} onChange={e => setName(e.target.value)} maxLength={64} />
        </Field>
        <ServerListingChoice listing={sevenDaysGame.server?.listing} value={visibility} onChange={setVisibility} />
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="World" htmlFor="sd-world" hint={world === 'RWG' ? 'The server makes it the first time it starts: several minutes, and more memory.' : 'Ready to play straight away.'}>
            <select id="sd-world" className={inputClass()} value={world} onChange={e => setWorld(e.target.value)}>
              {WORLD_CHOICES.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
            </select>
          </Field>
          {world === 'RWG'
            ? (
              <Field label="Seed" htmlFor="sd-seed" error={tried ? problems.seed : undefined} hint="Any word: the same seed always makes the same map (6 km).">
                <input id="sd-seed" className={inputClass()} value={seed} onChange={e => setSeed(e.target.value)} maxLength={40} />
              </Field>
            )
            : (
              <Field label="Max players" htmlFor="sd-players" error={tried ? problems.maxPlayers : undefined} hint="Eight is what the game is made for.">
                <input id="sd-players" type="number" min={1} max={64} className={inputClass()} value={maxPlayers} onChange={e => setMaxPlayers(Number(e.target.value))} />
              </Field>
            )}
        </div>
        {world === 'RWG' && (
          <Field label="Max players" htmlFor="sd-players2" error={tried ? problems.maxPlayers : undefined} hint="Eight is what the game is made for.">
            <input id="sd-players2" type="number" min={1} max={64} className={inputClass()} value={maxPlayers} onChange={e => setMaxPlayers(Number(e.target.value))} />
          </Field>
        )}
        <fieldset>
          <legend className="block text-sm font-medium text-hub-text mb-2">Difficulty</legend>
          <div className="grid gap-2 md:grid-cols-2" role="radiogroup">
            {[...DIFFICULTY_PRESETS.map(p => ({ id: p.id, name: p.name, blurb: p.summary })), { id: 'custom', name: 'My own rules', blurb: 'Paste a code from the game (New Game, Sandbox Options, Copy code).' }].map(p => (
              <label key={p.id} className={`rounded-lg border px-3 py-2 cursor-pointer text-sm ${preset === p.id ? 'border-hub-accent bg-hub-accent/10' : 'border-hub-border hover:border-hub-muted'}`}>
                <input type="radio" name="sd-preset" className="sr-only" checked={preset === p.id} onChange={() => setPreset(p.id)} />
                <span className="font-semibold text-hub-text">{p.name}</span>{p.id === 'adventurer' && <span className="text-hub-subtext"> (the game's default)</span>}
                <span className="block text-xs text-hub-subtext mt-0.5">{p.blurb}</span>
              </label>
            ))}
          </div>
          {preset === 'custom' && (
            <Field className="mt-3" label="Game rules code" htmlFor="sd-code" error={tried ? problems.customCode : undefined} hint="Covers difficulty, day length, loot, XP, blood moons and more. You can change it later on the Configs tab.">
              <input id="sd-code" className={`${inputClass()} font-mono`} value={customCode} onChange={e => setCustomCode(e.target.value.toUpperCase())} maxLength={400} />
            </Field>
          )}
        </fieldset>
        <Field label="Join password" htmlFor="sd-pw" error={tried ? problems.password : undefined}
          hint="What friends type to join. Leave it empty and anyone who finds the server can join.">
          <input id="sd-pw" type="password" className={inputClass()} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <Details label="Game version and where the server program goes">
          <Field label="Game version" htmlFor="sd-branch" hint="Friends need the same version. Servers on the same version share one copy of the program.">
            <select id="sd-branch" className={inputClass()} value={branch} onChange={e => setBranch(e.target.value)}>
              {BRANCHES.map(b => <option key={b.value} value={b.value}>{b.label}</option>)}
            </select>
          </Field>
          <p className="text-sm text-hub-subtext break-all mt-3">{shared ? `Uses the copy "${shared.name}" already has: ${shared.installDir}` : installDir || `${defaultInstallRoot} (about 18 GB)`}</p>
          {!shared && <Button size="sm" className="mt-2" onClick={async () => { const r = await hub().dialog.openFolder(); const p = typeof r === 'string' ? r : r?.path; if (p) setInstallDir(p) }}>Choose another folder</Button>}
        </Details>
      </form>
    </Dialog>
  )
}
