// Plain-words helpers for the Palworld screens. No React, so they're tested on their own.

import type { GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import type { LiveInfo, ServerState } from './types'

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info'

export function serverStatus(state: ServerState, live: LiveInfo | null): { label: string; tone: Tone; detail: string; pulse: boolean } {
  switch (state) {
    case 'starting': return { label: 'Starting', tone: 'warn', detail: 'Loading the world. Usually a few seconds; a brand-new world takes a little longer.', pulse: true }
    case 'stopping': return { label: 'Stopping', tone: 'warn', detail: 'Players get a short warning in game, then the world is saved and the server closes.', pulse: true }
    case 'crashed': return { label: 'Stopped unexpectedly', tone: 'danger', detail: live?.problems.length ? live.problems[live.problems.length - 1] : 'The server closed without being asked to. The log below says why.', pulse: false }
    case 'stopped': return { label: 'Stopped', tone: 'neutral', detail: 'Not running.', pulse: false }
    case 'running':
      if (live?.apiProblem) return { label: 'Running, but the app can\'t control it', tone: 'danger', detail: `${live.apiProblem} Stopping still works, but the server may not save first.`, pulse: false }
      if (live?.ready) return { label: 'Ready to join', tone: 'success', detail: 'Friends can join now.', pulse: false }
      return { label: 'Starting', tone: 'warn', detail: 'Loading the world.', pulse: true }
  }
}

export function milestones(state: ServerState, live: LiveInfo | null): Array<{ label: string; done: boolean }> {
  const on = state === 'running' || state === 'starting'
  return [
    { label: 'Started', done: on },
    { label: 'Friends can join', done: on && !!live?.ready },
    { label: 'App can save and stop it', done: on && !!live?.ready && !!live.version && !live.apiProblem },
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
  if (undo && reason === 'before-import') return 'Before bringing in a co-op world'
  if (undo) return 'Before a restore'
  switch (reason) {
    case 'auto': return 'While playing'
    case 'stop': return 'When the server stopped'
    case 'crash': return 'After the server stopped unexpectedly'
    case 'manual': return 'Made by you'
    case 'before-restore': return 'Before a restore'
    case 'before-import': return 'Before bringing in a co-op world'
    default: return reason
  }
}

export function sideLabel(side: string | undefined): { label: string; help: string } {
  switch (side) {
    case 'both': return { label: 'Everyone', help: 'The server and every player need it.' }
    case 'client': return { label: 'Players', help: 'Only players need it.' }
    case 'server': return { label: 'Server', help: 'Only the server needs it.' }
    default: return { label: 'Not sure', help: "The mod doesn't say; tell friends to get it too, to be safe." }
  }
}

export const CONSOLE_FRIENDS_HELP = [
  'Xbox and PlayStation players can\'t type an address: they find servers in the in-game server list. Turning this on puts your server in that public list (anyone can see it, so set a join password).',
  'Your router has to let players in on the game port (port forwarding), and Steam\'s server list port as well.',
  'Some home routers can\'t loop back to their own address ("hairpin NAT"). If yours can\'t, players at home join through the list or your local address, while friends outside see it normally.',
]

export const HOST_CHOICE_NOTE = 'Pick one before you start the server and invite the host back. The app never edits the save files itself.'

// Community tools for moving the co-op host's character. Third party: not made or checked by
// this app; they rewrite save files, so the app's snapshot is the way back.
export const THIRD_PARTY_TOOLS: Array<{ name: string; url: string; note: string }> = [
  { name: 'palworld-host-save-fixer (vanloads)', url: 'https://github.com/vanloads/palworld-host-save-fixer', note: 'Open source (GPL). Supports Palworld 1.0 saves.' },
]

export const PALWORLD_ONBOARDING: Record<SetupGoal, GuideStep> = {
  play: { tab: 'launch', target: SPOTLIGHT.play, title: 'Start Palworld', body: 'The app starts Palworld through Steam. Join a friend\'s server from Join Multiplayer Game.' },
  host: { tab: 'server', target: SPOTLIGHT.createServer, title: 'Create your server', body: 'Name it, pick a join password, and the app downloads the free Palworld server for you.' },
  join: { tab: 'launch', target: SPOTLIGHT.joinCode, title: "Use your friend's code", body: 'Paste the code they sent: you get their address and see the server\'s rules before you join.' },
}

export function createProblems(i: { name: string; password: string; players: number }): Partial<Record<'name' | 'password' | 'players', string>> {
  const out: Partial<Record<'name' | 'password' | 'players', string>> = {}
  if (!i.name.trim()) out.name = 'Give it a name.'
  else if (i.name.includes('"')) out.name = 'Names can\'t have " in them.'
  if (i.password.includes('"') || /\s/.test(i.password)) out.password = 'No spaces or " in the password.'
  if (!Number.isInteger(i.players) || i.players < 1 || i.players > 32) out.players = 'Between 1 and 32 players.'
  return out
}

export function worldLine(w: { id: string; saved: boolean; players: number; gameBackups: number } | null): string {
  if (!w) return 'No world yet: the server makes one the first time it starts.'
  if (!w.saved) return 'A new world, not saved yet (the server first saves it about a minute after it starts).'
  // the world's folder id (32 hex digits) means nothing to anyone: say what's in it
  const who = w.players === 0 ? 'nobody has joined it yet' : w.players === 1 ? '1 player has joined it' : `${w.players} players have joined it`
  return `Saved world: ${who}.${w.gameBackups ? ` Palworld keeps ${w.gameBackups} backup${w.gameBackups === 1 ? '' : 's'} of its own too.` : ''}`
}
