// Plain-words helpers for the Valheim screens. No React, so they're tested on their own.

import type { GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import type { LiveInfo, ServerState } from './types'

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info'

// What a server is doing, in the order it happens: started, loaded, friends can join
export function serverStatus(state: ServerState, live: LiveInfo | null): { label: string; tone: Tone; detail: string; pulse: boolean } {
  switch (state) {
    case 'starting': return { label: 'Starting', tone: 'warn', detail: 'Loading the world. A new world takes a minute or two to make.', pulse: true }
    case 'stopping': return { label: 'Stopping', tone: 'warn', detail: 'Saving the world, then closing.', pulse: true }
    case 'crashed': return { label: 'Stopped unexpectedly', tone: 'danger', detail: live?.errors.length ? live.errors[live.errors.length - 1] : 'The server closed without being asked to. The log below says why.', pulse: false }
    case 'stopped': return { label: 'Stopped', tone: 'neutral', detail: 'Not running.', pulse: false }
    case 'running':
      if (live?.joinable) return { label: 'Ready to join', tone: 'success', detail: live.joinCode ? 'Friends can join with the code below.' : 'Friends can join now.', pulse: false }
      if (live?.ready) return { label: 'Almost ready', tone: 'info', detail: "The world is loaded; it's signing in so friends can find it.", pulse: true }
      return { label: 'Starting', tone: 'warn', detail: 'Loading the world.', pulse: true }
  }
}

export function milestones(state: ServerState, live: LiveInfo | null): Array<{ label: string; done: boolean }> {
  const on = state === 'running' || state === 'starting'
  return [
    { label: 'Started', done: on },
    { label: 'World loaded', done: on && !!live?.ready },
    { label: 'Friends can join', done: on && !!live?.joinable },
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
  const d = Math.round(h / 24)
  return `${d} days ago`
}

export function sideLabel(side: string | undefined): { label: string; help: string } {
  switch (side) {
    case 'both': return { label: 'Everyone', help: 'The server and every player need it.' }
    case 'client': return { label: 'Players', help: 'Only players need it.' }
    case 'server': return { label: 'Server', help: 'Only the server needs it.' }
    default: return { label: 'Not sure', help: "The mod doesn't say; players get it to be safe." }
  }
}

export function snapshotReason(reason: string, undo?: boolean): string {
  if (undo) return 'Before a restore'
  switch (reason) {
    case 'auto': return 'While playing'
    case 'stop': return 'When the server stopped'
    case 'crash': return 'After the server stopped unexpectedly'
    case 'manual': return 'Made by you'
    case 'before-restore': return 'Before a restore'
    case 'before-upload': return 'Before bringing in a world'
    default: return reason
  }
}

// Older versions labelled an undo point with the backup's id ("Before restoring
// 20261203-134233"); say the time instead, as new ones (and the other games) do. The id is
// the local time the backup was made
export function snapshotLabel(label: string | undefined): string | undefined {
  const m = label?.match(/^Before restoring (\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/)
  if (!m) return label
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number)
  return `Before going back to ${new Date(y, mo - 1, d, h, mi, s).toLocaleString()}`
}

export const VALHEIM_ONBOARDING: Record<SetupGoal, GuideStep> = {
  play: { tab: 'mods', target: 'new-profile', title: 'Make a mod profile', body: 'A profile is a set of mods. Make one, add mods from Thunderstore, then press Play.' },
  host: { tab: 'server', target: SPOTLIGHT.createServer, title: 'Create your server', body: 'Name it, set a password, and the app downloads the Valheim server for you.' },
  join: { tab: 'launch', target: SPOTLIGHT.joinCode, title: "Use your friend's code", body: 'Paste the code they sent. You get their mods at the same versions in a new profile.' },
}

export const PRESETS: Array<{ value: string; label: string }> = [
  { value: 'normal', label: 'Normal' }, { value: 'casual', label: 'Casual' }, { value: 'easy', label: 'Easy' },
  { value: 'hard', label: 'Hard' }, { value: 'hardcore', label: 'Hardcore' }, { value: 'immersive', label: 'Immersive' }, { value: 'hammer', label: 'Hammer (build mode)' },
]

// the checks a new server's fields get before the main side's own
export function createProblems(i: { name: string; world: string; password: string }): Partial<Record<'name' | 'world' | 'password', string>> {
  const out: Partial<Record<'name' | 'world' | 'password', string>> = {}
  if (!i.name.trim()) out.name = 'Give it a name.'
  if (!i.world.trim()) out.world = 'Give the world a name.'
  else if (/[\\/:*?"<>|]/.test(i.world)) out.world = "World names can't have \\ / : * ? \" < > |."
  if (i.password && i.password.length < 5) out.password = 'At least 5 characters.'
  else if (i.password && i.name.toLowerCase().includes(i.password.toLowerCase())) out.password = "Valheim doesn't allow a password that's part of the server name."
  return out
}
