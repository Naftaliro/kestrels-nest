// Plain-words helpers for the Terraria screens. No React, so they're tested on their own.

import type { GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { checkNewWorld, DIFFICULTY_LABEL, EVIL_LABEL, SIZE_LABEL, type NewWorldOptions } from '../shared/worldGen'
import { VARIANT_LABEL, type Variant } from '../shared/constants'
import type { LiveInfo, ServerState, WorldView } from './types'

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info'

export function serverStatus(state: ServerState, live: LiveInfo | null, makingWorld: boolean): { label: string; tone: Tone; detail: string; pulse: boolean } {
  switch (state) {
    case 'starting': return { label: 'Starting', tone: 'warn', detail: makingWorld ? 'Making the new world first: a small world takes under a minute, a large one a few minutes.' : 'Loading the world.', pulse: true }
    case 'stopping': return { label: 'Stopping', tone: 'warn', detail: 'Saving the world, then closing the server.', pulse: true }
    case 'crashed': return { label: 'Stopped unexpectedly', tone: 'danger', detail: live?.problems.length ? live.problems[live.problems.length - 1] : 'The server closed without being asked to. The log below says why.', pulse: false }
    case 'stopped': return { label: 'Stopped', tone: 'neutral', detail: 'Not running.', pulse: false }
    case 'running':
      if (live?.ready) return { label: 'Ready to join', tone: 'success', detail: 'Friends can join now.', pulse: false }
      return { label: 'Starting', tone: 'warn', detail: makingWorld ? 'Making the new world first.' : 'Loading the world.', pulse: true }
  }
}

export function milestones(state: ServerState, live: LiveInfo | null): Array<{ label: string; done: boolean }> {
  const on = state === 'running' || state === 'starting'
  return [
    { label: 'Started', done: on },
    { label: 'World loaded', done: on && !!live?.ready },
    { label: 'Friends can join', done: on && !!live?.ready },
  ]
}

// the same words as the other games' servers
export const players = (n: number) => (n === 0 ? 'Nobody online' : n === 1 ? '1 player online' : `${n} players online`)

// Which server program it is, for "Files and log". The version is unknown for a program the
// app didn't install itself: then it says nothing rather than "null"
export function programLine(s: { variant: 'vanilla' | 'tmodloader'; version: string | null; dotnet: string | null }): string {
  if (s.variant === 'tmodloader') return `tModLoader${s.version ? ` ${s.version}` : ''}${s.dotnet ? ` with .NET ${s.dotnet}` : ''}, from the official release.`
  return `Terraria server${s.version ? ` ${s.version}` : ''}, from the official release.`
}

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}

const cap = (s?: string) => (s ? s[0].toUpperCase() + s.slice(1) : '')

export function worldLine(w: WorldView | null, pending: NewWorldOptions | null): string {
  if (pending) return `New world "${pending.name}" (${SIZE_LABEL[pending.size]}, ${DIFFICULTY_LABEL[pending.difficulty]}, ${EVIL_LABEL[pending.evil]}) is made on the first start.`
  if (!w) return 'No world yet.'
  return `World "${w.name}"${w.size ? ` · ${cap(w.size)}` : ''}${w.difficulty ? ` · ${cap(w.difficulty)}` : ''}${w.versionLabel ? ` · ${w.versionLabel}` : ''}${w.modded ? ' · modded' : ''}`
}

export const variantLine = (v: Variant) => (v === 'tmodloader'
  ? 'Modded (tModLoader): Workshop mods, Terraria 1.4.4. Players need tModLoader (free on Steam).'
  : 'Vanilla: the newest Terraria, no mods. Players join from Terraria itself.')

export { VARIANT_LABEL }

export function createProblems(i: { name: string; players: number; world: NewWorldOptions | null }): Partial<Record<'name' | 'players' | 'worldName' | 'seed' | 'world', string>> {
  const out: Partial<Record<'name' | 'players' | 'worldName' | 'seed' | 'world', string>> = {}
  if (!i.name.trim()) out.name = 'Give it a name.'
  if (!Number.isInteger(i.players) || i.players < 1 || i.players > 255) out.players = 'Between 1 and 255.'
  if (i.world) {
    const c = checkNewWorld(i.world)
    if (c.problems.name) out.worldName = c.problems.name
    if (c.problems.seed) out.seed = c.problems.seed
  }
  return out
}

export const TERRARIA_ONBOARDING: Record<SetupGoal, GuideStep> = {
  play: { tab: 'launch', target: SPOTLIGHT.play, title: 'Start Terraria', body: 'The app starts Terraria (or tModLoader) through Steam. Join a server from Multiplayer, Join via IP.' },
  host: { tab: 'server', target: SPOTLIGHT.createServer, title: 'Create your server', body: 'Pick Vanilla or Modded, name the world, and the app downloads the official server for you.' },
  join: { tab: 'launch', target: SPOTLIGHT.joinCode, title: "Use your friend's code", body: "Paste the code they sent: you get their address and, for a modded server, the same mods turned on in your tModLoader." },
}

// ── Mod settings (Configs tab) ──

export const MOD_CONFIG_PREFIX = 'tml-'

export interface ModConfigGroup {
  mod: string
  files: Array<{ id: string; config: string; tags: string[]; dim: boolean }>
}

// A server's mod settings files by mod, A to Z; in a mod, the ones that count on a server
// before the ones that don't (client-side, mod off or gone)
export function groupModConfigs(files: Array<{ id: string; label: string; group?: string; tags?: string[] }>): ModConfigGroup[] {
  const by = new Map<string, ModConfigGroup['files']>()
  for (const f of files) {
    const mod = f.group || f.label.split(' · ')[0]
    const config = f.label.startsWith(`${mod} · `) ? f.label.slice(mod.length + 3) : f.label
    const tags = f.tags || []
    const dim = tags.some(t => t === 'Client-side' || t === 'Mod off' || t === 'Not installed')
    by.set(mod, [...(by.get(mod) || []), { id: f.id, config, tags, dim }])
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([mod, list]) => ({ mod, files: list.sort((a, b) => Number(a.dim) - Number(b.dim) || a.config.localeCompare(b.config)) }))
}
