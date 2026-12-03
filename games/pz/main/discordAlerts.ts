// Knox Launcher kept a Discord webhook link on each PZ server profile (discordWebhook, and
// discordPlayerEvents for joins/leaves). The app's server alerts (core/main/notify) own Discord
// now: each link moves over once as a webhook for that server, with the same messages Knox
// posted (online, crashed, stopped, restart warnings; joins/leaves only if they were on), and
// the old fields are cleared so the link only lives in the alerts' secret store.

import { listProfiles, patchProfile } from './profileManager'
import { importLegacyDiscord } from '../../../core/main/notify/state'
import type { LegacyDiscord } from '../../../shared/notify/settings'

export function legacyDiscordOf(profiles: Array<{ id: string; name: string; discordWebhook?: string; discordPlayerEvents?: boolean }>): LegacyDiscord[] {
  return profiles
    .filter(p => typeof p.discordWebhook === 'string' && p.discordWebhook.trim())
    .map(p => ({ gameId: 'pz', profileId: p.id, serverName: p.name, webhook: p.discordWebhook!.trim(), playerEvents: !!p.discordPlayerEvents }))
}

export function moveDiscordToAlerts(): number {
  const legacy = legacyDiscordOf(listProfiles())
  if (!legacy.length) return 0
  const done = importLegacyDiscord(legacy)
  for (const id of done) patchProfile(id, { discordWebhook: undefined, discordPlayerEvents: undefined })
  return done.length
}
