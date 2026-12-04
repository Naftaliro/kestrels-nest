// Plain-words helpers for the Don't Starve Together screens. No React, so they're tested on
// their own.

import type { GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import type { LiveInfo, ModChoice, ModOption, ServerState } from './types'

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info'

export function serverStatus(state: ServerState, live: LiveInfo | null, caves: boolean): { label: string; tone: Tone; detail: string; pulse: boolean } {
  switch (state) {
    case 'starting': {
      if (live?.ready.master && caves && !live.ready.caves) return { label: 'Starting', tone: 'warn', detail: 'The surface is up; the caves are loading and linking to it.', pulse: true }
      return { label: 'Starting', tone: 'warn', detail: caves ? 'Loading both worlds. A brand-new world takes about half a minute to make.' : 'Loading the world. A brand-new world takes about half a minute to make.', pulse: true }
    }
    case 'stopping': return { label: 'Stopping', tone: 'warn', detail: 'Saving both worlds, then closing them.', pulse: true }
    case 'crashed': return { label: 'Stopped unexpectedly', tone: 'danger', detail: live?.problems.length ? live.problems[live.problems.length - 1] : 'A world closed without being asked to, so the other one was saved and stopped too. The log below says why.', pulse: false }
    case 'stopped': return { label: 'Stopped', tone: 'neutral', detail: 'Not running.', pulse: false }
    case 'running': return { label: 'Ready to join', tone: 'success', detail: caves ? 'Both worlds are up. Friends can join now.' : 'Friends can join now.', pulse: false }
  }
}

export function milestones(state: ServerState, live: LiveInfo | null, caves: boolean): Array<{ label: string; done: boolean }> {
  const on = state === 'running' || state === 'starting'
  return [
    { label: 'Surface world up', done: on && !!live?.ready.master },
    ...(caves ? [{ label: 'Caves up and linked', done: on && !!live?.ready.caves }] : []),
    { label: 'Friends can join', done: state === 'running' },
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
    case 'before-new-world': return 'Before a new world was made'
    default: return reason
  }
}

export function sideLabel(side: string | undefined): { label: string; help: string } {
  switch (side) {
    case 'all': return { label: 'Everyone', help: 'Players get it by themselves when they join.' }
    case 'client': return { label: 'Players only', help: "A player's own mod: friends subscribe to it themselves. The share code lists it." }
    case 'server': return { label: 'Server only', help: 'Only the server runs it; friends need nothing.' }
    default: return { label: 'Checking', help: 'The app finds out once it has downloaded the mod.' }
  }
}

export const ACCESS_CHOICES = {
  internet: { label: 'Friends over the internet', help: 'Listed in the game\'s server browser. Needs a free server token from your Klei account (the app shows you how).' },
  home: { label: 'Only my home network', help: 'Friends on the same Wi-Fi or network find it under LAN. No token needed, and nobody outside can join.' },
} as const

// a mod option's current value as the index of its choice, or the default's
export function choiceOf(o: ModOption, values: Record<string, unknown>): number {
  const v = o.name in values ? values[o.name] : o.default
  const i = o.choices.findIndex(c => c.value === v)
  return i >= 0 ? i : o.choices.findIndex(c => c.value === o.default)
}

export function choiceText(c: ModChoice | undefined): string {
  if (!c) return 'Not set'
  return c.label || String(c.value)
}

// what changed between two sets of option values, only the mod's own names
export function changedOptions(options: ModOption[], before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const o of options) {
    if (o.heading || !(o.name in after)) continue
    if (after[o.name] !== (o.name in before ? before[o.name] : o.default)) out[o.name] = after[o.name]
  }
  return out
}

export function createProblems(i: { name: string; password: string; maxPlayers: number }): Partial<Record<'name' | 'password' | 'maxPlayers', string>> {
  const out: Partial<Record<'name' | 'password' | 'maxPlayers', string>> = {}
  if (!i.name.trim()) out.name = 'Give it a name.'
  if (/[\r\n]/.test(i.password) || i.password.length > 64) out.password = 'One line, at most 64 characters.'
  if (!Number.isInteger(i.maxPlayers) || i.maxPlayers < 1 || i.maxPlayers > 64) out.maxPlayers = 'Between 1 and 64 players.'
  return out
}

export const DST_ONBOARDING: Record<SetupGoal, GuideStep> = {
  play: { tab: 'launch', target: SPOTLIGHT.play, title: "Start Don't Starve Together", body: 'The app starts the game through Steam. Friends\' servers are under Browse Games.' },
  host: { tab: 'server', target: SPOTLIGHT.createServer, title: 'Create your server', body: 'Pick a name, who can join and whether there are caves. The app downloads the free server and sets up both worlds.' },
  join: { tab: 'launch', target: SPOTLIGHT.joinCode, title: "Use your friend's code", body: 'Paste the code they sent: you see where to join and which mods to get first.' },
}
