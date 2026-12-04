// Since V3.0 most game rules (difficulty, day length, loot, blood moons, XP...) live in one
// serverconfig.xml value, SandboxCode, made by the game's Sandbox Options screen ("Copy code").
// The old separate properties (GameDifficulty, DayNightLength, LootAbundance...) are ignored.
//
// The code's layout (worked out on the real V3.4 server with `getsandboxoptions`, see
// docs/SEVENDAYS.md section 2): letters A-Z as digits 0-25; one version letter ("A"), then
// three letters per option that differs from the game's default: two for the option's number,
// one for the chosen step. "AAAJABJACJADJARFBNC" = A | AA:J AB:J AC:J AD:J AR:F BN:C
// (Ranged, melee, block and terrain damage at step 9 = 150%, damage taken at step 5 = 75%,
// zombies smell you at a jog). The steps' meanings live in the game, so the app only names
// the few options it knows and asks the running server for the rest.

export interface DifficultyPreset {
  id: 'scavenger' | 'adventurer' | 'nomad' | 'warrior' | 'survivalist' | 'insane'
  name: string
  /** The game's own description (Localization.csv sandboxPresetDesc*). */
  blurb: string
  code: string
  /** What it changes, from the server's own `getsandboxoptions` on V3.4 (docs/SEVENDAYS.md). */
  summary: string
}

// Each code was loaded by the real V3.4.0 server and read back with `gso` (docs/SEVENDAYS.md).
export const DIFFICULTY_PRESETS: DifficultyPreset[] = [
  { id: 'scavenger', name: 'Scavenger', blurb: 'Beginner: a cakewalk in the apocalypse, training wheels included.', code: 'AAAKABKACKADKARDBNB', summary: 'You deal 200% damage and take 50%; zombies smell you only when you walk.' },
  { id: 'adventurer', name: 'Adventurer', blurb: 'Default/Easy: the apocalypse can still be somewhat merciful.', code: 'AAAJABJACJADJARFBNC', summary: 'You deal 150% damage and take 75%; zombies smell you at a jog.' },
  { id: 'nomad', name: 'Nomad', blurb: 'Normal: your resolve is thicker than blackstrap coffee.', code: 'A', summary: 'Everything at the game\'s normal values.' },
  { id: 'warrior', name: 'Warrior', blurb: 'Hard: now it really hurts, but at least concussions are free.', code: 'AAAGABGACGADGARJ', summary: 'You deal 85% damage and take 150%.' },
  { id: 'survivalist', name: 'Survivalist', blurb: 'Brutal: getting wrecked is part of the fun.', code: 'AAAEABEACEADEARKBNE', summary: 'You deal 65% damage and take 200%; zombies smell you at a sprint.' },
  { id: 'insane', name: 'Insane', blurb: 'Insane: the apocalypse, where you\'ll regret every mistake.', code: 'AAADABDACDADDARLBNF', summary: 'You deal 50% damage and take 250%; zombies smell you at nightmare range.' },
]

export const DEFAULT_SANDBOX_CODE = 'AAAJABJACJADJARFBNC'

/** The option numbers the app knows by name (the rest it reads from the running server). */
export const KNOWN_OPTIONS: Record<number, string> = {
  0: 'RangedDamage', 1: 'MeleeDamage', 2: 'BlockDamage', 3: 'TerrainDamage', 17: 'IncomingDamage', 39: 'AISmellMode',
}

export interface SandboxEntry { option: number; step: number }

/** Reads a code into its options, or null when it isn't one the game would take. */
export function decodeSandboxCode(code: string): { version: number; entries: SandboxEntry[] } | null {
  const c = code.trim()
  if (!/^[A-Z]+$/.test(c) || (c.length - 1) % 3 !== 0 || c.length > 3 * 300 + 1) return null
  const d = (ch: string) => ch.charCodeAt(0) - 65
  const entries: SandboxEntry[] = []
  for (let i = 1; i < c.length; i += 3) entries.push({ option: d(c[i]) * 26 + d(c[i + 1]), step: d(c[i + 2]) })
  if (new Set(entries.map(e => e.option)).size !== entries.length) return null
  return { version: d(c[0]), entries }
}

export function encodeSandboxCode(entries: SandboxEntry[], version = 0): string {
  const l = (n: number) => String.fromCharCode(65 + n)
  return l(version) + [...entries].sort((a, b) => a.option - b.option).map(e => l(Math.floor(e.option / 26)) + l(e.option % 26) + l(e.step)).join('')
}

/** A problem with a pasted code in plain words, or null. */
export function sandboxCodeProblem(code: string): string | null {
  const c = code.trim()
  if (!c) return 'Paste the code from the game (Sandbox Options, Copy code), or pick a difficulty.'
  if (/[^A-Za-z]/.test(c)) return 'A code is only letters, A to Z.'
  if (!decodeSandboxCode(c.toUpperCase())) return "That doesn't look like a whole code. Copy it again from the game's Sandbox Options."
  return null
}

export function presetForCode(code: string): DifficultyPreset | undefined {
  const c = code.trim().toUpperCase()
  const dec = decodeSandboxCode(c)
  if (!dec) return undefined
  const key = (es: SandboxEntry[]) => es.map(e => `${e.option}:${e.step}`).sort().join(',')
  // Warrior has been posted both with and without the default smell setting (BND): the same rules
  const strip = (es: SandboxEntry[]) => es.filter(e => !(e.option === 39 && e.step === 3))
  return DIFFICULTY_PRESETS.find(p => key(strip(decodeSandboxCode(p.code)!.entries)) === key(strip(dec.entries)))
}

/** One line of `getsandboxoptions`: "Option RangedDamage: 9/150% (default: 7/100%)". */
export interface SandboxOptionLine { name: string; step: number; label: string; defaultStep: number; defaultLabel: string; group?: string }

export function parseSandboxOptions(lines: string[]): { code?: string; options: SandboxOptionLine[] } {
  let code: string | undefined
  let group: string | undefined
  const options: SandboxOptionLine[] = []
  for (const l of lines) {
    const c = /^Sandbox Code:\s*([A-Z]*)\s*$/.exec(l.trim())
    if (c) { code = c[1]; continue }
    const g = /^\*\*\*\s*(.+?)\s*\*\*\*$/.exec(l.trim())
    if (g) { group = g[1]; continue }
    const m = /^Option (\w+): (\d+)\/(.*?) \(default: (\d+)\/(.*)\)\s*$/.exec(l.trim())
    if (m) options.push({ name: m[1], step: Number(m[2]), label: m[3], defaultStep: Number(m[4]), defaultLabel: m[5], ...(group ? { group } : {}) })
  }
  return { ...(code !== undefined ? { code } : {}), options }
}

const OPTION_WORDS: Record<string, string> = {
  RangedDamage: 'Your damage with guns and bows', MeleeDamage: 'Your melee damage', BlockDamage: 'Your damage to blocks',
  TerrainDamage: 'Your damage to the ground', IncomingDamage: 'Damage you take', AISmellMode: 'Zombies smell you when you',
  XPMultiplier: 'Experience', DayNightLength: 'Minutes per day', BloodMoonFrequency: 'Blood moon every',
  LootRespawnDays: 'Loot comes back after (days)', DropOnDeath: 'On death you drop', ZombieMove: 'Zombies by day',
  ZombieMoveNight: 'Zombies at night', ZombieBMMove: 'Zombies on blood moons', EnemySpawnMode: 'Enemies spawn',
}

/** The options a code changes, in plain words where the app knows them. */
export function describeOptions(options: SandboxOptionLine[]): string[] {
  return options.filter(o => o.step !== o.defaultStep).map(o => `${OPTION_WORDS[o.name] || o.name.replace(/([a-z])([A-Z])/g, '$1 $2')}: ${o.label} (normally ${o.defaultLabel})`)
}
