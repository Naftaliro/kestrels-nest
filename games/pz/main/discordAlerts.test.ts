import { describe, it, expect } from 'vitest'
import { legacyDiscordOf } from './discordAlerts'
import { migrateLegacyDiscord, defaultNotifySettings, knoxEvents } from '../../../shared/notify/settings'
import { parseWebhookUrl, maskWebhook } from '../../../shared/notify/webhook'

const URL1 = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ'

describe("PZ: Knox's per-server Discord settings", () => {
  it('reads the old fields off the profiles that have a link', () => {
    expect(legacyDiscordOf([
      { id: '1', name: 'Friday night', discordWebhook: ` ${URL1}`, discordPlayerEvents: true },
      { id: '2', name: 'Solo' },
      { id: '3', name: 'Blank', discordWebhook: '  ' },
      { id: '4', name: 'Quiet', discordWebhook: URL1 },
    ])).toEqual([
      { gameId: 'pz', profileId: '1', serverName: 'Friday night', webhook: URL1, playerEvents: true },
      { gameId: 'pz', profileId: '4', serverName: 'Quiet', webhook: URL1, playerEvents: false },
    ])
  })

  it('end to end: a Knox profile becomes a webhook for that server that posts what Knox posted', () => {
    const legacy = legacyDiscordOf([{ id: '42', name: 'Friday night', discordWebhook: URL1, discordPlayerEvents: false }])
    const r = migrateLegacyDiscord(defaultNotifySettings(), legacy, { valid: u => parseWebhookUrl(u)?.url ?? null, mask: maskWebhook, newId: () => 'wh_00000001' })
    expect(r.done).toEqual(['42'])
    expect(r.settings.webhooks).toEqual([{ id: 'wh_00000001', label: 'Friday night', gameId: 'pz', profileId: '42', enabled: true, events: knoxEvents(false), masked: maskWebhook(URL1) }])
    expect(r.secrets).toEqual([{ id: 'wh_00000001', url: URL1 }])
  })
})
