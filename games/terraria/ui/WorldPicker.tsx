// Choosing a world: a new one (name, size, difficulty, evil, optional seed) or one that's
// already there (the player's Terraria or tModLoader worlds, or another server's).

import { useEffect, useState } from 'react'
import { Field, Segmented, inputClass } from '../../../core/ui/ds'
import { DIFFICULTY_LABEL, EVIL_LABEL, SIZE_LABEL, type Difficulty, type Evil, type NewWorldOptions, type WorldSize } from '../shared/worldGen'
import type { Variant } from '../shared/constants'
import { call, HELP } from './api'
import type { WorldSourceView } from './types'

export type WorldChoice = { mode: 'new'; world: NewWorldOptions } | { mode: 'existing'; source: number; file: string } | { mode: 'existing'; source: null; file: '' }

const opts = <T extends string>(labels: Record<T, string>, help?: Partial<Record<T, string>>) => (Object.keys(labels) as T[]).map(id => ({ id, label: labels[id], ...(help?.[id] ? { description: help[id] } : {}) }))

export function NewWorldFields({ world, onChange, errors, idPrefix }: { world: NewWorldOptions; onChange: (w: NewWorldOptions) => void; errors?: { worldName?: string; seed?: string }; idPrefix: string }) {
  return (
    <div className="space-y-3">
      <Field label="World name" htmlFor={`${idPrefix}-wname`} error={errors?.worldName}>
        <input id={`${idPrefix}-wname`} className={inputClass()} value={world.name} maxLength={27} onChange={e => onChange({ ...world, name: e.target.value })} />
      </Field>
      <div>
        <p className="text-sm font-medium text-hub-subtext mb-1.5">Size</p>
        <Segmented<WorldSize> label="World size" value={world.size} onChange={size => onChange({ ...world, size })} options={opts(SIZE_LABEL, { small: 'Quick to explore', medium: 'Good for 3-6 players', large: 'Lots of room' })} />
      </div>
      <div>
        <p className="text-sm font-medium text-hub-subtext mb-1.5">Difficulty</p>
        <Segmented<Difficulty> label="Difficulty" size="sm" value={world.difficulty} onChange={difficulty => onChange({ ...world, difficulty })} options={opts(DIFFICULTY_LABEL)} />
        <p className={HELP}>Journey worlds need Journey characters; Expert and Master are harder with better loot.</p>
      </div>
      <div>
        <p className="text-sm font-medium text-hub-subtext mb-1.5">World evil</p>
        <Segmented<Evil> label="World evil" size="sm" value={world.evil} onChange={evil => onChange({ ...world, evil })} options={opts(EVIL_LABEL)} />
      </div>
      <Field label="Seed (optional)" htmlFor={`${idPrefix}-seed`} error={errors?.seed} hint="Leave empty for a random world. A number keeps your size, difficulty and evil; a word seed decides the evil itself.">
        <input id={`${idPrefix}-seed`} className={inputClass()} value={world.seed || ''} maxLength={50} onChange={e => onChange({ ...world, seed: e.target.value })} />
      </Field>
    </div>
  )
}

export function ExistingWorldList({ serverId, variant, value, onChange }: { serverId?: string; variant: Variant; value: { source: number | null; file: string }; onChange: (v: { source: number; file: string }) => void }) {
  const [sources, setSources] = useState<WorldSourceView[] | null>(null)
  useEffect(() => { call<{ sources: WorldSourceView[] }>('worlds:sources', serverId || '').then(r => setSources(r.success ? r.sources : [])) }, [serverId])
  if (!sources) return <p className="text-sm text-hub-subtext">Looking for worlds...</p>
  // a vanilla server can take any world; a modded one only 1.4.4 worlds (shown, but greyed out)
  const shown = sources.filter(src => src.serverId !== serverId && src.worlds.length)
  if (!shown.length) return <p className="text-sm text-hub-subtext">No worlds found on this PC. Make a new one instead.</p>
  return (
    <div className="space-y-3 max-h-72 overflow-y-auto" role="radiogroup" aria-label="Worlds">
      {shown.map(src => (
        <div key={src.index}>
          <p className="text-xs font-semibold text-hub-muted uppercase tracking-wide mb-1">{src.label}</p>
          <ul className="space-y-1">
            {src.worlds.map(w => {
              const on = value.source === src.index && value.file === w.file
              const blocked = variant === 'tmodloader' && w.tooNew
              return (
                <li key={w.file}>
                  <button type="button" role="radio" aria-checked={on} disabled={blocked} onClick={() => onChange({ source: src.index, file: w.file })}
                    className={`w-full text-left rounded-lg border px-3 py-2 text-sm ${on ? 'border-hub-accent bg-hub-accent/10' : 'border-hub-border hover:border-hub-accent/50'} ${blocked ? 'opacity-50 cursor-not-allowed' : ''}`}>
                    <span className="text-hub-text font-medium">{w.name}</span>
                    <span className="text-hub-subtext"> · {[w.size, w.difficulty, w.versionLabel, w.modded ? 'modded' : null].filter(Boolean).join(' · ')}</span>
                    {blocked && <span className="block text-xs text-hub-warn">Made by a newer Terraria: tModLoader (1.4.4) can't load it.</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}
