// Making a new world without the server's interactive menu. The dedicated server makes a world
// on its own with -world <file> -autocreate <size> (and -worldname, -seed), but it has no
// option for difficulty or Corruption/Crimson. Its "copied seed" codes do carry them:
// "<size>.<difficulty>.<evil>.<number>" (checked on 1.4.6.2 2026-12-03: "1.2.2.555" made a
// small Expert Crimson world with seed 555, "2.1.1.555" a medium Classic Corruption one; an
// evil of 3 is not a code and becomes a plain text seed). The interactive menu is not an
// option: on Windows it crashes the 1.4.6 server when its output isn't a console window
// (Console.Clear in the secret-seeds step). Pure.

export type WorldSize = 'small' | 'medium' | 'large'
export type Difficulty = 'classic' | 'expert' | 'master' | 'journey'
export type Evil = 'random' | 'corruption' | 'crimson'

export interface NewWorldOptions {
  name: string
  size: WorldSize
  difficulty: Difficulty
  evil: Evil
  /** What the player typed (a number, a word, or a copied seed code); empty = random. */
  seed?: string
}

export const SIZE_CODE: Record<WorldSize, number> = { small: 1, medium: 2, large: 3 }
export const DIFFICULTY_CODE: Record<Difficulty, number> = { classic: 1, expert: 2, master: 3, journey: 4 }
export const EVIL_CODE: Record<Evil, number | null> = { random: null, corruption: 1, crimson: 2 }

export const SIZE_LABEL: Record<WorldSize, string> = { small: 'Small', medium: 'Medium', large: 'Large' }
export const DIFFICULTY_LABEL: Record<Difficulty, string> = { classic: 'Classic', expert: 'Expert', master: 'Master', journey: 'Journey' }
export const EVIL_LABEL: Record<Evil, string> = { random: 'Random', corruption: 'Corruption', crimson: 'Crimson' }

/** The game's own limits (CLI.WorldNameLengthTooLong / SeedLengthTooLong). */
export const MAX_WORLD_NAME = 27
export const MAX_SEED = 50

const CODE = /^([1-3])\.([1-4])\.([12])\.(\d{1,10})$/
const MAX_INT = 2147483647

export function isSeedCode(seed: string): boolean {
  const m = seed.trim().match(CODE)
  return !!m && Number(m[4]) <= MAX_INT
}

/** What a copied seed code says, or null when it isn't one. */
export function readSeedCode(seed: string): { size: WorldSize; difficulty: Difficulty; evil: Evil; number: number } | null {
  const m = seed.trim().match(CODE)
  if (!m || Number(m[4]) > MAX_INT) return null
  const size = (Object.keys(SIZE_CODE) as WorldSize[]).find(k => SIZE_CODE[k] === Number(m[1]))!
  const difficulty = (Object.keys(DIFFICULTY_CODE) as Difficulty[]).find(k => DIFFICULTY_CODE[k] === Number(m[2]))!
  const evil = (Object.keys(EVIL_CODE) as Evil[]).find(k => EVIL_CODE[k] === Number(m[3]))!
  return { size, difficulty, evil, number: Number(m[4]) }
}

/** A world name as a file name (the game does the same: spaces become _ and odd characters go). */
export function worldFileName(name: string): string {
  const base = name.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, MAX_WORLD_NAME)
  return `${base || 'World'}.wld`
}

export interface WorldCheck {
  ok: boolean
  problems: Partial<Record<'name' | 'seed', string>>
}

export function checkNewWorld(o: NewWorldOptions): WorldCheck {
  const problems: WorldCheck['problems'] = {}
  const name = (o.name || '').trim()
  if (!name) problems.name = 'Give the world a name.'
  else if (name.length > MAX_WORLD_NAME) problems.name = `World names can be ${MAX_WORLD_NAME} characters at most.`
  else if (/["\r\n\0]/.test(name)) problems.name = "A world name can't have quotes or line breaks in it."
  const seed = (o.seed || '').trim()
  if (seed.length > MAX_SEED) problems.seed = `Seeds can be ${MAX_SEED} characters at most.`
  else if (/["\r\n\0]/.test(seed)) problems.seed = "A seed can't have quotes or line breaks in it."
  return { ok: !Object.keys(problems).length, problems }
}

export interface AutocreatePlan {
  /** -autocreate <1..3> */
  autocreate: number
  worldName: string
  /** -seed: a code with the choices in it, or the player's own text */
  seed: string
  /** difficulty= for the server's config file (0..3): autocreate reads it for any seed */
  configDifficulty: number
  /** what the choices end up as, for the screen ("the seed decides" when it can't be set) */
  result: { size: WorldSize; difficulty: Difficulty; evil: Evil | 'from-seed' }
  notes: string[]
}

/**
 * How to make this world with -autocreate. A number seed (or none) gets a code with the size,
 * difficulty and evil in it; a copied code is used as it is (it already says all three); a
 * word seed can't carry the evil (the seed decides it; the difficulty goes through the config
 * file's difficulty=) and the screen says so. random: a number for a blank seed (tests pass their own).
 */
export function planAutocreate(o: NewWorldOptions, random: () => number = () => Math.floor(Math.random() * MAX_INT)): AutocreatePlan {
  const seed = (o.seed || '').trim()
  const name = o.name.trim()
  const code = readSeedCode(seed)
  if (code) {
    return {
      autocreate: SIZE_CODE[code.size], worldName: name, seed, configDifficulty: DIFFICULTY_CODE[code.difficulty] - 1,
      result: { size: code.size, difficulty: code.difficulty, evil: code.evil },
      notes: ['The seed code decides the size, difficulty and evil.'],
    }
  }
  const evil = EVIL_CODE[o.evil]
  if (seed === '' || (/^\d{1,10}$/.test(seed) && Number(seed) <= MAX_INT)) {
    const n = seed === '' ? random() : Number(seed)
    // a random evil: pick one now, so the code stays valid (the game picks 50/50 too)
    const e = evil ?? (random() % 2 === 0 ? 1 : 2)
    return {
      autocreate: SIZE_CODE[o.size], worldName: name,
      seed: `${SIZE_CODE[o.size]}.${DIFFICULTY_CODE[o.difficulty]}.${e}.${n}`, configDifficulty: DIFFICULTY_CODE[o.difficulty] - 1,
      result: { size: o.size, difficulty: o.difficulty, evil: e === 1 ? 'corruption' : 'crimson' },
      notes: [],
    }
  }
  return {
    autocreate: SIZE_CODE[o.size], worldName: name, seed, configDifficulty: DIFFICULTY_CODE[o.difficulty] - 1,
    result: { size: o.size, difficulty: o.difficulty, evil: 'from-seed' },
    notes: ["With a word for a seed, the seed decides Corruption or Crimson. Use a number (or leave the seed empty) to choose it."],
  }
}
