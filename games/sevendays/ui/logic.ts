// Plain-words helpers for the 7 Days to Die screens. No React, so they're tested on their own.

import type { GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { BUILTIN_WORLDS, MAX_PLAYERS } from '../shared/constants'
import { DIFFICULTY_PRESETS, sandboxCodeProblem } from '../shared/sandbox'
import type { LiveInfo, ServerState } from './types'

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info'

export function serverStatus(state: ServerState, live: LiveInfo | null): { label: string; tone: Tone; detail: string; pulse: boolean } {
  switch (state) {
    case 'starting': return { label: 'Starting', tone: 'warn', detail: 'Loading the world. Usually under a minute; a new random world takes several minutes the first time.', pulse: true }
    case 'stopping': return { label: 'Stopping', tone: 'warn', detail: 'Players get a warning in game, then the world is saved and the server closes.', pulse: true }
    case 'crashed': return { label: 'Stopped unexpectedly', tone: 'danger', detail: live?.problems.length ? live.problems[live.problems.length - 1] : 'The server closed without being asked to. The log below says why.', pulse: false }
    case 'stopped': return { label: 'Stopped', tone: 'neutral', detail: 'Not running.', pulse: false }
    case 'running':
      if (live?.consoleProblem) return { label: "Running, but the app can't control it", tone: 'danger', detail: `${live.consoleProblem} Stopping still works, but the server may not save first.`, pulse: false }
      if (live?.ready) return { label: 'Ready to join', tone: 'success', detail: live.joinable ? 'Friends can join now.' : 'The world is up. Friends can join by address now; the server list shows it in a moment.', pulse: false }
      return { label: 'Starting', tone: 'warn', detail: 'Loading the world.', pulse: true }
  }
}

export function milestones(state: ServerState, live: LiveInfo | null): Array<{ label: string; done: boolean }> {
  const on = state === 'running' || state === 'starting'
  return [
    { label: 'Started', done: on },
    { label: 'World loaded', done: on && !!live?.ready },
    { label: 'On the server list', done: on && !!live?.joinable },
  ]
}

export function players(n: number): string {
  return n === 0 ? 'Nobody online' : n === 1 ? '1 player online' : `${n} players online`
}

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`
  return `${Math.round(h / 24)} days ago`
}

export function snapshotReason(reason: string, undo?: boolean): string {
  if (undo) return 'Before a restore'
  switch (reason) {
    case 'auto': return 'While playing'
    case 'stop': return 'When the server stopped'
    case 'crash': return 'After the server stopped unexpectedly'
    case 'manual': return 'Made by you'
    case 'before-restore': return 'Before a restore'
    default: return reason
  }
}

export function worldName(world: string): string {
  if (world === 'Navezgane') return 'Navezgane (the hand-made map)'
  if (world === 'RWG') return 'A new random world'
  const m = /^Pregen(\d\d)k(\d\d)$/.exec(world)
  return m ? `Ready-made ${Number(m[1])} km map no. ${Number(m[2])}` : world
}

export const WORLD_CHOICES = [...BUILTIN_WORLDS, 'RWG'].map(w => ({ value: w, label: worldName(w) }))

export function worldLine(w: { world: string; game: string; generated: boolean } | null): string {
  if (!w) return 'No world yet: the server makes it the first time it starts.'
  return `World: ${w.generated ? `a random world (${w.world})` : worldName(w.world)}, save "${w.game}".`
}

export function difficultyName(preset: string | null): string {
  if (!preset) return 'Not set'
  if (preset === 'custom') return 'Custom rules'
  return DIFFICULTY_PRESETS.find(p => p.id === preset)?.name ?? 'Custom rules'
}

export interface CreateInput { name: string; password: string; maxPlayers: number; world: string; seed: string; preset: string; customCode: string }

export function createProblems(i: CreateInput): Partial<Record<'name' | 'password' | 'maxPlayers' | 'seed' | 'customCode', string>> {
  const out: Partial<Record<'name' | 'password' | 'maxPlayers' | 'seed' | 'customCode', string>> = {}
  if (!i.name.trim()) out.name = 'Give it a name.'
  else if (/["<>]/.test(i.name)) out.name = 'Names can\'t have " < or > in them.'
  if (/[\s<>"&]/.test(i.password)) out.password = 'No spaces, quotes, < > or & in the password.'
  if (!Number.isInteger(i.maxPlayers) || i.maxPlayers < 1 || i.maxPlayers > MAX_PLAYERS) out.maxPlayers = `Between 1 and ${MAX_PLAYERS} players.`
  if (i.world === 'RWG' && !/^[A-Za-z0-9 _-]{1,40}$/.test(i.seed.trim())) out.seed = 'A seed is a word or number: letters, digits, spaces, _ and -.'
  if (i.preset === 'custom') {
    const why = sandboxCodeProblem(i.customCode.trim())
    if (why) out.customCode = why
  }
  return out
}

/** The game rules code for a choice in the Create dialog. */
export function codeFor(preset: string, customCode: string): string {
  if (preset === 'custom') return customCode.trim()
  return DIFFICULTY_PRESETS.find(p => p.id === preset)?.code ?? DIFFICULTY_PRESETS[1].code
}

export function sideLabel(v: { side: string; playersNeedIt: boolean }): { label: string; tone: Tone } {
  if (v.side === 'unknown') return { label: 'Not sure', tone: 'neutral' }
  return v.playersNeedIt ? { label: 'Everyone needs it', tone: 'warn' } : { label: 'Server only', tone: 'success' }
}

/** How friends start the game when a server runs without the anti-cheat. */
export const NO_EAC_STEPS = [
  'In Steam, press Play on 7 Days to Die.',
  'When Steam asks how to start it, pick "Launch game without EAC". (If the game starts straight away instead, use the 7 Days to Die launcher and untick "Use EAC".)',
  'Then Join a Game, Connect to IP, and type the address and port.',
]

export const SEVENDAYS_ONBOARDING: Record<SetupGoal, GuideStep> = {
  play: { tab: 'launch', target: SPOTLIGHT.play, title: 'Start 7 Days to Die', body: 'The app starts the game through Steam. Join a friend from Join a Game, Connect to IP.' },
  host: { tab: 'server', target: SPOTLIGHT.createServer, title: 'Create your server', body: 'Pick a world and a difficulty, name it, and the app downloads the free 7 Days to Die server for you (about 18 GB).' },
  join: { tab: 'launch', target: SPOTLIGHT.joinCode, title: "Use your friend's code", body: 'Paste the code they sent: you get their address, the rules, and the list of mods you need (if any).' },
}
