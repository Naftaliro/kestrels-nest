// World settings in plain words, written as each shard's worldgenoverride.lua. Preset ids and
// option values are the game's own (scripts/map/levels/forest.lua, caves.lua and
// map/customize.lua in the server's scripts, checked 2026-12-04).
//
// What the game does with the file (scripts/shardindex.lua): it's only read when a shard makes
// a NEW world; afterwards the game writes the world's real settings back into it at every save.
// So these choices shape a new world; changing them for an existing one means starting a new
// world (the app snapshots the old one first).

import { isTable, readLua, tableGet, writeLua, luaTable, LuaReadError, type LuaValue } from './luaData'

export type Playstyle = 'survival' | 'relaxed' | 'endless' | 'wilderness' | 'lightsout'

export interface PlaystyleDef {
  id: Playstyle
  label: string
  help: string
  // the forest's presets (worldgen and settings share ids)
  forest: string
  // what the game's settings preset turns on; the caves get the same (their own preset has none)
  overrides: Record<string, string>
}

export const PLAYSTYLES: PlaystyleDef[] = [
  { id: 'survival', label: 'Survival', help: 'The standard game. When everyone dies, the world starts over.', forest: 'SURVIVAL_TOGETHER', overrides: {} },
  {
    id: 'relaxed', label: 'Relaxed', help: 'Hunger, cold and the dark can\'t kill you, fewer attacks, and the world never resets.', forest: 'RELAXED',
    overrides: { ghostsanitydrain: 'none', portalresurection: 'always', temperaturedamage: 'nonlethal', hunger: 'nonlethal', darkness: 'nonlethal', lessdamagetaken: 'always', healthpenalty: 'none', wildfires: 'never', hounds: 'rare', resettime: 'none', shadowcreatures: 'rare', brightmarecreatures: 'rare' },
  },
  { id: 'endless', label: 'Endless', help: 'The world never resets, you can come back to life at the portal, and things grow back.', forest: 'ENDLESS', overrides: { portalresurection: 'always', basicresource_regrowth: 'always', resettime: 'none', ghostsanitydrain: 'none' } },
  { id: 'wilderness', label: 'Wilderness', help: 'Everyone starts somewhere random, and dying means starting over as a new character.', forest: 'WILDERNESS', overrides: { spawnmode: 'scatter', basicresource_regrowth: 'always', ghostenabled: 'none', ghostsanitydrain: 'none', resettime: 'none' } },
  { id: 'lightsout', label: 'Lights Out', help: 'It\'s always night. Bring light.', forest: 'LIGHTS_OUT', overrides: { day: 'onlynight' } },
]

export const CAVE_PRESET = 'DST_CAVE'

export interface WorldSetting {
  key: string
  label: string
  help?: string
  // 'worldgen': only when the world is made; 'settings': the world's rules
  kind: 'worldgen' | 'settings'
  default: string
  choices: Array<{ value: string; label: string }>
}

const freq = [
  { value: 'never', label: 'None' }, { value: 'rare', label: 'Less' }, { value: 'default', label: 'Normal' },
  { value: 'often', label: 'More' }, { value: 'always', label: 'Lots' },
]
const season = [
  { value: 'noseason', label: 'Skip it' }, { value: 'veryshortseason', label: 'Very short' }, { value: 'shortseason', label: 'Short' },
  { value: 'default', label: 'Normal' }, { value: 'longseason', label: 'Long' }, { value: 'verylongseason', label: 'Very long' }, { value: 'random', label: 'Random' },
]
const onOff = [{ value: 'none', label: 'Off' }, { value: 'always', label: 'On' }]
const lethal = [{ value: 'default', label: 'Can kill you' }, { value: 'nonlethal', label: 'Can\'t kill you' }]

export const WORLD_SETTINGS: WorldSetting[] = [
  { key: 'world_size', label: 'World size', kind: 'worldgen', default: 'default', choices: [{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'default', label: 'Large (normal)' }, { value: 'huge', label: 'Huge' }] },
  {
    key: 'season_start', label: 'First season', kind: 'worldgen', default: 'default',
    choices: [{ value: 'default', label: 'Autumn (normal)' }, { value: 'winter', label: 'Winter' }, { value: 'spring', label: 'Spring' }, { value: 'summer', label: 'Summer' }, { value: 'autumn|spring', label: 'Autumn or spring' }, { value: 'winter|summer', label: 'Winter or summer' }, { value: 'autumn|winter|spring|summer', label: 'Random' }],
  },
  {
    key: 'day', label: 'Day and night', kind: 'settings', default: 'default',
    choices: [
      { value: 'default', label: 'Normal' }, { value: 'longday', label: 'Long days' }, { value: 'longdusk', label: 'Long evenings' }, { value: 'longnight', label: 'Long nights' },
      { value: 'noday', label: 'No day' }, { value: 'nodusk', label: 'No evening' }, { value: 'nonight', label: 'No night' },
      { value: 'onlyday', label: 'Only day' }, { value: 'onlydusk', label: 'Only evening' }, { value: 'onlynight', label: 'Only night' },
    ],
  },
  { key: 'autumn', label: 'Autumn', kind: 'settings', default: 'default', choices: season },
  { key: 'winter', label: 'Winter', kind: 'settings', default: 'default', choices: season },
  { key: 'spring', label: 'Spring', kind: 'settings', default: 'default', choices: season },
  { key: 'summer', label: 'Summer', kind: 'settings', default: 'default', choices: season },
  { key: 'specialevent', label: 'Seasonal events (Hallowed Nights, Winter\'s Feast...)', kind: 'settings', default: 'default', choices: [{ value: 'default', label: 'When they\'re on' }, { value: 'none', label: 'Never' }] },
  { key: 'hounds', label: 'Hound attacks', kind: 'settings', default: 'default', choices: freq },
  { key: 'wildfires', label: 'Wildfires in summer', kind: 'settings', default: 'default', choices: freq },
  { key: 'portalresurection', label: 'Come back to life at the portal', kind: 'settings', default: 'none', choices: onOff },
  { key: 'healthpenalty', label: 'Less max health after coming back to life', kind: 'settings', default: 'always', choices: onOff },
  { key: 'resettime', label: 'World resets when everyone is dead', kind: 'settings', default: 'default', choices: [{ value: 'none', label: 'Never' }, { value: 'slow', label: 'Slowly' }, { value: 'default', label: 'Normal' }, { value: 'fast', label: 'Quickly' }, { value: 'always', label: 'Right away' }] },
  { key: 'hunger', label: 'Hunger', kind: 'settings', default: 'default', choices: lethal },
  { key: 'temperaturedamage', label: 'Freezing and overheating', kind: 'settings', default: 'default', choices: lethal },
  { key: 'lessdamagetaken', label: 'Damage players take', kind: 'settings', default: 'none', choices: [{ value: 'always', label: 'Less' }, { value: 'none', label: 'Normal' }, { value: 'more', label: 'More' }] },
  {
    key: 'extrastartingitems', label: 'Extra starting items for people who join later', kind: 'settings', default: 'default',
    choices: [{ value: '0', label: 'Always' }, { value: '5', label: 'After day 5' }, { value: 'default', label: 'After day 10' }, { value: '15', label: 'After day 15' }, { value: '20', label: 'After day 20' }, { value: 'none', label: 'Never' }],
  },
  { key: 'dropeverythingondespawn', label: 'Leaving drops', kind: 'settings', default: 'default', choices: [{ value: 'default', label: 'Only what you hold' }, { value: 'always', label: 'Everything' }] },
]

export interface WorldChoice {
  playstyle: Playstyle
  // setting key -> value (only ones that differ from the playstyle's)
  settings: Record<string, string>
}

export const DEFAULT_WORLD: WorldChoice = { playstyle: 'survival', settings: {} }

export function playstyleOf(id: unknown): PlaystyleDef {
  return PLAYSTYLES.find(p => p.id === id) || PLAYSTYLES[0]
}

// the values the user picked that the game knows (anything else is dropped)
export function cleanSettings(s: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const w of WORLD_SETTINGS) {
    const v = s[w.key]
    if (typeof v === 'string' && w.choices.some(c => c.value === v)) out[w.key] = v
  }
  return out
}

export function worldgenOverride(shard: 'master' | 'caves', w: WorldChoice): string {
  const ps = playstyleOf(w.playstyle)
  const preset = shard === 'master' ? ps.forest : CAVE_PRESET
  const settings = cleanSettings(w.settings)
  // the caves follow the surface for day, seasons and the like; the world size and the
  // playstyle's own rules count for them too
  const overrides: Record<string, string> = shard === 'master'
    ? { ...settings }
    : { ...ps.overrides, ...(settings.world_size ? { world_size: settings.world_size } : {}) }
  const body = luaTable({
    override_enabled: true,
    worldgen_preset: preset,
    settings_preset: preset,
    overrides: luaTable(Object.fromEntries(Object.entries(overrides).sort(([a], [b]) => a.localeCompare(b))) as Record<string, LuaValue>),
  })
  return `-- Written by Kestrel's Nest. Used when this world is first made; the game keeps it up to date after that.\nreturn ${writeLua(body)}\n`
}

// What a shard's worldgenoverride.lua says, as plain choices (the game rewrites the file after
// saves, so a world that exists shows what it really uses)
export function readWorldgenOverride(src: string): { choice: WorldChoice; preset?: string; problem?: string } {
  if (!src.trim()) return { choice: DEFAULT_WORLD }
  let r
  try { r = readLua(src) } catch (e) { return { choice: DEFAULT_WORLD, problem: e instanceof LuaReadError ? e.message : String(e) } }
  const t = r.returned
  if (!isTable(t)) return { choice: DEFAULT_WORLD, problem: 'The world settings file is made in code.' }
  const preset = tableGet(t, 'settings_preset') ?? tableGet(t, 'preset') ?? tableGet(t, 'worldgen_preset')
  const ps = PLAYSTYLES.find(p => p.forest === preset) || PLAYSTYLES[0]
  const ov = tableGet(t, 'overrides')
  const settings: Record<string, string> = {}
  if (isTable(ov)) {
    for (const e of ov.entries) {
      if (typeof e.key !== 'string' || typeof e.value !== 'string') continue
      const w = WORLD_SETTINGS.find(x => x.key === e.key)
      // only the ones that differ from the playstyle's own and the game's normal
      if (w && e.value !== (ps.overrides[e.key] ?? w.default) && w.choices.some(c => c.value === e.value)) settings[e.key] = e.value as string
    }
  }
  return { choice: { playstyle: ps.id, settings }, ...(typeof preset === 'string' ? { preset } : {}) }
}

// the value a setting has in a world choice (the user's, the playstyle's, or the game's normal)
export function settingValue(w: WorldChoice, key: string): string {
  const s = WORLD_SETTINGS.find(x => x.key === key)
  return w.settings[key] ?? playstyleOf(w.playstyle).overrides[key] ?? s?.default ?? 'default'
}
