// Plain-words helpers for the screens of a Thunderstore client game. No React, so they're
// tested on their own.

import type { GuideStep, SetupGoal } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info'

export const modName = (fullName: string) => fullName.split('-').slice(1).join('-').replace(/_/g, ' ') || fullName

// Who in a lobby needs a mod. The game is hosted by a player, so "server" means the host
export function lobbySide(side: string | undefined): { label: string; help: string; tone: Tone } {
  switch (side) {
    case 'both': return { label: 'Everyone', help: 'Everyone in the lobby needs it, the host too.', tone: 'accent' }
    case 'client': return { label: 'Just you', help: "Only changes your own game; friends don't need it.", tone: 'info' }
    case 'server': return { label: 'Host only', help: 'Only the player hosting the lobby needs it.', tone: 'info' }
    default: return { label: 'Everyone', help: "The mod doesn't say who needs it, so everyone gets it to be safe.", tone: 'neutral' }
  }
}

export function issueText(i: { kind: string; mod?: string; dependency?: string }): string {
  switch (i.kind) {
    case 'missingDependency': return `${modName(i.mod || '')} needs ${i.dependency}, which isn't here. Add it, or re-add ${modName(i.mod || '')}.`
    case 'disabledDependency': return `${modName(i.mod || '')} needs ${modName(i.dependency || '')}, which is turned off.`
    case 'outdatedDependency': return `${modName(i.mod || '')} needs a newer ${modName(i.dependency || '')}.`
    case 'duplicate': return 'A mod is in here twice.'
    default: return i.kind
  }
}

export function bytes(n: number | undefined): string {
  if (!n) return '0 KB'
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function snapshotReason(reason: string, undo?: boolean): string {
  if (undo) return 'Before a restore'
  switch (reason) {
    case 'manual': return 'Made by you'
    case 'before-play': return 'Before playing with mods'
    case 'before-restore': return 'Before a restore'
    default: return reason
  }
}

// the reason is the part of a snapshot id after the time: 20261203-101500-000_before-play
export const reasonOfId = (id: string) => id.split('_').slice(1).join('_')

// where the setup guide sends someone: no servers in these games, so "host" means "make the
// mods your lobby will use, then share them"
export function clientOnboarding(gameName: string): Record<SetupGoal, GuideStep> {
  return {
    play: { tab: 'mods', target: 'new-profile', title: 'Make a mod profile', body: 'A profile is a set of mods. Make one, add mods from Thunderstore, then press Play.' },
    host: { tab: 'mods', target: 'new-profile', title: 'Pick the mods for your lobby', body: `${gameName} is hosted from inside the game. Make a profile with the mods you want, then press Share: friends get exactly the same mods.` },
    join: { tab: 'launch', target: SPOTLIGHT.joinCode, title: "Use your friend's code", body: "Paste the code the host sent. You get their mods at the same versions, ready to play." },
  }
}
