// Discord webhooks: the link check and the "Send test message" for a link that isn't saved
// yet. Everything else (which servers post where, batching, retries) is the alert service in
// core/main/notify; games publish alerts instead of posting themselves.

import { ipcMain } from 'electron'
import { BRAND } from '../../../shared/brand'
import { parseWebhookUrl, webhookProblem } from '../../../shared/notify/webhook'
import { testEmbed, webhookBody, MOCHA_EMBED } from '../../../shared/notify/format'
import { httpsWebhookPost } from '../notify/discordPost'
import { classify, resultMessage } from '../notify/discordQueue'

export { isWebhookUrl } from '../../../shared/notify/webhook'
export { escapeDiscord } from '../../../shared/notify/format'

// Knox's names for the Mocha embed colours
export const DISCORD_COLORS = { green: MOCHA_EMBED.green, red: MOCHA_EMBED.red, yellow: MOCHA_EMBED.yellow, blue: MOCHA_EMBED.blue, gray: MOCHA_EMBED.overlay }

export function setupDiscordHandlers() {
  ipcMain.handle('discord:test', async (_event, url: unknown, serverName: unknown) => {
    const parsed = parseWebhookUrl(url)
    if (!parsed) return { success: false, message: webhookProblem(typeof url === 'string' ? url : '') || "That doesn't look like a Discord webhook link." }
    const r = await httpsWebhookPost(parsed.url, webhookBody([testEmbed(typeof serverName === 'string' && serverName ? serverName.slice(0, 80) : 'This server', BRAND.shortName)], BRAND.shortName))
    return classify(r) === 'ok' ? { success: true } : { success: false, message: resultMessage(r) }
  })
}
