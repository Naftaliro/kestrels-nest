import { describe, it, expect } from 'vitest'
import { parseWebhookUrl, isWebhookUrl, maskWebhook, webhookProblem, scrubWebhooks } from './webhook'

const ID = '123456789012345678'
const TOKEN = 'abcDEF_123-ghiJKLmnopQRSTuvwxYZ0123456789abcdefABCDEF_-xyz'
const GOOD = `https://discord.com/api/webhooks/${ID}/${TOKEN}`

describe('webhook links', () => {
  it('accepts Discord webhook links on discord.com, discordapp.com and the canary/ptb hosts', () => {
    expect(parseWebhookUrl(GOOD)).toEqual({ id: ID, token: TOKEN, url: GOOD })
    for (const host of ['discordapp.com', 'canary.discord.com', 'ptb.discord.com', 'canary.discordapp.com', 'ptb.discordapp.com']) {
      expect(isWebhookUrl(`https://${host}/api/webhooks/${ID}/${TOKEN}`)).toBe(true)
    }
    // trailing slash, spaces around it, a versioned API path
    expect(parseWebhookUrl(`  ${GOOD}/  `)?.url).toBe(GOOD)
    expect(parseWebhookUrl(`https://discord.com/api/v10/webhooks/${ID}/${TOKEN}`)?.url).toBe(GOOD)
    expect(parseWebhookUrl(`https://Discord.com/api/webhooks/${ID}/${TOKEN}`)?.url).toBe(GOOD)
  })

  it('refuses anything else', () => {
    const bad = [
      `http://discord.com/api/webhooks/${ID}/${TOKEN}`,
      `https://discord.com.evil.example/api/webhooks/${ID}/${TOKEN}`,
      `https://evil.example/https://discord.com/api/webhooks/${ID}/${TOKEN}`,
      `https://discord.com@evil.example/api/webhooks/${ID}/${TOKEN}`,
      `https://user:pw@discord.com/api/webhooks/${ID}/${TOKEN}`,
      `https://discord.com:8443/api/webhooks/${ID}/${TOKEN}`,
      `https://discord.com/api/webhooks/${ID}/${TOKEN}?wait=true`,
      `https://discord.com/api/webhooks/${ID}/${TOKEN}#x`,
      `https://discord.com/api/webhooks/${ID}`,
      `https://discord.com/api/webhooks/abc/${TOKEN}`,
      `https://discord.com/api/webhooks/${ID}/${TOKEN}/slack`,
      `https://discord.com/api/webhooks/${ID}/short`,
      `https://cdn.discordapp.com/api/webhooks/${ID}/${TOKEN}`,
      `https://discord.gg/api/webhooks/${ID}/${TOKEN}`,
      `https://discord.com/api/webhooks/${ID}/${TOKEN} extra`,
      'javascript:alert(1)',
      '',
      42,
      null,
    ]
    for (const b of bad) expect(isWebhookUrl(b), String(b)).toBe(false)
  })

  it('masks a link so two can be told apart but the token never shows', () => {
    const m = maskWebhook(GOOD)
    expect(m).toBe('discord.com/api/webhooks/1234…/••••-xyz')
    expect(m).not.toContain(TOKEN)
    expect(m).not.toContain(ID)
    expect(maskWebhook('nonsense')).toBe('discord.com/api/webhooks/…')
  })

  it('says in plain words what is wrong with a pasted link', () => {
    expect(webhookProblem(GOOD)).toBeNull()
    expect(webhookProblem('')).toMatch(/Paste/)
    expect(webhookProblem(GOOD.replace('https', 'http'))).toMatch(/https/)
    expect(webhookProblem('https://example.com/hook')).toMatch(/isn't a Discord link/)
    expect(webhookProblem(`${GOOD}?wait=true`)).toMatch(/without anything after/)
    expect(webhookProblem('https://discord.com/channels/1/2')).toMatch(/Copy Webhook URL/)
  })

  it('scrubs webhook links out of any text', () => {
    const text = `failed posting to ${GOOD} and https://discordapp.com/api/v9/webhooks/${ID}/${TOKEN}?x=1 (retry)`
    const out = scrubWebhooks(text)
    expect(out).not.toContain(TOKEN)
    expect(out).toContain('discord.com/api/webhooks/1234…/••••-xyz')
    expect(out).toContain('(retry)')
  })
})
