// Plain-words helpers for the Satisfactory screens. No React, so they're tested on their own.

import type { GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import type { LiveInfo, ModMatch, ServerState } from './types'

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info'

const PHASE: Record<string, string> = {
  starting: 'The server program is starting.',
  'signing-in': 'The app is signing in to the server (the first time, it sets the server up for you).',
  'making-world': 'Making your new world. Takes a few seconds.',
  'loading-world': 'Loading your world.',
}

export function serverStatus(state: ServerState, live: LiveInfo | null): { label: string; tone: Tone; detail: string; pulse: boolean } {
  switch (state) {
    case 'starting': return { label: 'Starting', tone: 'warn', detail: 'The server program is starting. About half a minute.', pulse: true }
    case 'stopping': return { label: 'Stopping', tone: 'warn', detail: 'Saving the world, then closing the server.', pulse: true }
    case 'crashed': return { label: 'Stopped unexpectedly', tone: 'danger', detail: live?.problems.length ? live.problems[live.problems.length - 1] : 'The server closed without being asked to. The log below says why.', pulse: false }
    case 'stopped': return { label: 'Stopped', tone: 'neutral', detail: 'Not running.', pulse: false }
    case 'running':
      if (!live || live.phase === 'problem') {
        if (live?.apiProblem) return { label: 'Running, but the app can\'t control it', tone: 'danger', detail: `${live.apiProblem} Stopping still works, but the server may not save first.`, pulse: false }
        return { label: 'Starting', tone: 'warn', detail: PHASE.starting, pulse: true }
      }
      if (live.phase === 'ready') return { label: 'Ready to join', tone: 'success', detail: live.paused ? 'Friends can join now. The factory is paused while nobody is on.' : 'Friends can join now.', pulse: false }
      return { label: 'Starting', tone: 'warn', detail: PHASE[live.phase] || PHASE.starting, pulse: true }
  }
}

export function milestones(state: ServerState, live: LiveInfo | null): Array<{ label: string; done: boolean }> {
  const on = state === 'running' || state === 'starting'
  const signedIn = on && !!live && ['making-world', 'loading-world', 'ready'].includes(live.phase)
  return [
    { label: 'Started', done: on && state === 'running' },
    { label: 'Set up and signed in', done: signedIn },
    { label: 'World loaded, friends can join', done: on && live?.phase === 'ready' },
  ]
}

export function players(n: number, limit?: number): string {
  const base = n === 0 ? 'Nobody online' : n === 1 ? '1 player online' : `${n} players online`
  return limit ? `${base} (room for ${limit})` : base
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

export function playTime(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (h) return `${h} h ${m} min played`
  if (m) return `${m} min played`
  return 'just started'
}

export function snapshotReason(reason: string, undo?: boolean): string {
  if (undo) return 'Before a restore'
  switch (reason) {
    case 'auto': return 'While playing'
    case 'stop': return 'When the server stopped'
    case 'crash': return 'After the server stopped unexpectedly'
    case 'manual': return 'Made by you'
    case 'before-restore': return 'Before a restore'
    case 'before-upload': return 'Before loading an uploaded save'
    case 'before-settings': return 'Before advanced game settings'
    default: return reason
  }
}

export function worldLine(w: { session: string; saves: number; playSeconds: number } | null, session: string): string {
  if (!w) return `World "${session}": not made yet. The app makes it the first time the server starts.`
  return `World "${w.session}": ${w.saves} save${w.saves === 1 ? '' : 's'}, ${playTime(w.playSeconds)}.`
}

export function matchLine(m: ModMatch): string {
  switch (m.state) {
    case 'ok': return `${m.name || m.reference} ${m.have}: matches`
    case 'missing': return `${m.name || m.reference} ${m.want || ''}: you don't have it`.replace(' :', ':')
    case 'different': return `${m.name || m.reference}: you have ${m.have}, the server has ${m.want}`
    case 'extra': return `${m.reference} ${m.have}: not on the server (turn it off to join)`
  }
}

export function matchSummary(list: ModMatch[]): { tone: Tone; text: string } {
  const bad = list.filter(m => m.state !== 'ok').length
  if (!list.length) return { tone: 'success', text: 'No mods needed: the plain game joins.' }
  if (!bad) return { tone: 'success', text: 'Your mods match the server.' }
  return { tone: 'warn', text: `${bad} mod${bad === 1 ? '' : 's'} to sort out before you can join.` }
}

export const SATISFACTORY_ONBOARDING: Record<SetupGoal, GuideStep> = {
  play: { tab: 'launch', target: SPOTLIGHT.play, title: 'Start Satisfactory', body: 'The app starts Satisfactory through Steam. Join a friend\'s server from Server Manager in the main menu.' },
  host: { tab: 'server', target: SPOTLIGHT.createServer, title: 'Create your server', body: 'Name it, and the app downloads the free Satisfactory server (about 16 GB), sets it up and makes your world. No Server Manager steps needed.' },
  join: { tab: 'launch', target: SPOTLIGHT.joinCode, title: "Use your friend's code", body: 'Paste the code they sent: you get their address and see which mods you need before you join.' },
}

export function createProblems(i: { name: string; adminPassword: string; joinPassword: string; maxPlayers: number }): Partial<Record<'name' | 'adminPassword' | 'joinPassword' | 'maxPlayers', string>> {
  const out: Partial<Record<'name' | 'adminPassword' | 'joinPassword' | 'maxPlayers', string>> = {}
  if (!i.name.trim()) out.name = 'Give it a name.'
  else if (/[\\/:*?"<>|]/.test(i.name)) out.name = 'Names can\'t have \\ / : * ? " < > | in them.'
  if (i.adminPassword && i.adminPassword.length < 4) out.adminPassword = 'At least 4 characters, or leave it empty and the app makes one.'
  if (i.joinPassword && i.joinPassword === i.adminPassword) out.joinPassword = 'Use a different one from the admin password.'
  if (!Number.isInteger(i.maxPlayers) || i.maxPlayers < 1 || i.maxPlayers > 64) out.maxPlayers = 'Between 1 and 64 players.'
  return out
}
