import { describe, it, expect } from 'vitest'
import { alertText, discordEmbed, playerBurstEmbed, testEmbed, webhookBody, escapeDiscord, MOCHA_EMBED } from './format'
import type { AlertEvent } from './events'

const AT = Date.UTC(2026, 11, 3, 12, 0, 0)
const pz = { gameId: 'pz', profileId: 'p1', serverName: 'Friday night' }

describe('alert text for the app', () => {
  it('says what happened in plain words, with the server name', () => {
    expect(alertText({ ...pz, kind: 'server-ready', address: '1.2.3.4:16261' }, 'Project Zomboid')).toEqual({
      tone: 'success', title: 'Friday night is up', body: 'Friends join at 1.2.3.4:16261.',
    })
    expect(alertText({ ...pz, kind: 'server-ready', back: true }, 'Project Zomboid').title).toBe('Friday night is back up')
    expect(alertText({ ...pz, kind: 'server-crashed', how: 'restarting' }, 'Project Zomboid')).toMatchObject({ tone: 'danger', title: 'Friday night crashed', body: 'Starting it again.' })
    expect(alertText({ ...pz, kind: 'server-crashed', how: 'start-failed', detail: 'Port in use.' }, 'Project Zomboid')).toMatchObject({ title: "Friday night couldn't start", body: 'Port in use. Open it to see why.' })
    expect(alertText({ ...pz, kind: 'player-joined', player: 'alice', online: 3 }, 'Project Zomboid')).toMatchObject({ title: 'alice joined', body: 'Friday night (3 players online)' })
    expect(alertText({ ...pz, kind: 'player-left', player: 'bob', online: 1 }, 'Project Zomboid').body).toBe('Friday night (1 player online)')
    expect(alertText({ ...pz, kind: 'server-restarting', minutes: 5, reason: 'to update mods' }, 'Project Zomboid')).toMatchObject({ title: 'Friday night restarts in 5 minutes', body: 'Restarting to update mods.' })
  })

  it('falls back to "<game> server" without a name and covers every kind', () => {
    const base = { gameId: 'valheim' }
    const all: AlertEvent[] = [
      { ...base, kind: 'server-started' }, { ...base, kind: 'server-ready', joinCode: '123456' }, { ...base, kind: 'server-stopped' },
      { ...base, kind: 'server-crashed' }, { ...base, kind: 'server-restarting', minutes: 1 }, { ...base, kind: 'server-saved' },
      { ...base, kind: 'player-joined', player: 'x' }, { ...base, kind: 'player-left', player: 'x' }, { ...base, kind: 'backup-done' },
      { ...base, kind: 'backup-failed' }, { ...base, kind: 'update-available', what: 'game', version: '0.220' },
      { ...base, kind: 'update-available', what: 'mods', names: ['a', 'b', 'c', 'd', 'e'] }, { ...base, kind: 'mod-problem', detail: 'Needs BepInEx 5', mod: 'ValheimPlus' },
    ]
    for (const e of all) {
      const t = alertText(e, 'Valheim')
      expect(t.title.length).toBeGreaterThan(3)
    }
    expect(alertText(all[0], 'Valheim').title).toBe('Valheim server is starting')
    expect(alertText(all[1], 'Valheim').body).toBe('Join code: 123456.')
    expect(alertText(all[4], 'Valheim').title).toBe('Valheim server restarts in 1 minute')
    expect(alertText(all[11], 'Valheim').body).toBe('a, b, c and 2 more.')
    expect(alertText(all[12], 'Valheim').title).toBe('Problem with ValheimPlus')
  })
})

describe('Discord embeds', () => {
  it("reads like Knox Launcher's posts, in Mocha colours", () => {
    const ready = discordEmbed({ ...pz, kind: 'server-ready', address: '1.2.3.4:16261' }, 'Project Zomboid', AT)
    expect(ready).toEqual({
      description: '🟢 **Friday night** is online\nJoin at `1.2.3.4:16261`',
      color: MOCHA_EMBED.green, timestamp: '2026-12-03T12:00:00.000Z', footer: { text: 'Project Zomboid' },
    })
    expect(discordEmbed({ ...pz, kind: 'server-crashed', how: 'restarting' }, 'PZ', AT).description).toBe('💥 **Friday night** crashed, restarting it...')
    expect(discordEmbed({ ...pz, kind: 'server-crashed', how: 'gave-up' }, 'PZ', AT).description).toBe('💥 **Friday night** keeps crashing, so it was left off. The host needs to take a look.')
    expect(discordEmbed({ ...pz, kind: 'server-crashed', how: 'start-failed' }, 'PZ', AT).description).toBe("⚠️ **Friday night** couldn't start. The host needs to take a look.")
    expect(discordEmbed({ ...pz, kind: 'server-stopped' }, 'PZ', AT)).toMatchObject({ description: '🔴 **Friday night** was stopped', color: MOCHA_EMBED.overlay })
    expect(discordEmbed({ ...pz, kind: 'server-restarting', minutes: 5, reason: 'to update mods' }, 'PZ', AT)).toMatchObject({ description: '🔄 **Friday night** restarts in 5 minutes to update mods', color: MOCHA_EMBED.yellow })
    expect(discordEmbed({ ...pz, kind: 'player-joined', player: 'alice', online: 2 }, 'PZ', AT).description).toBe('➡️ alice joined (2 players online)')
    expect(discordEmbed({ ...pz, kind: 'mod-problem', detail: 'missing', mod: 'Brita' }, 'PZ', AT).color).toBe(MOCHA_EMBED.peach)
  })

  it("can't be made to ping or format by a player's name", () => {
    const e = discordEmbed({ ...pz, kind: 'player-joined', player: '@everyone _x_ **y** [z](http://a)' }, 'PZ', AT)
    expect(e.description).not.toContain('@everyone')
    expect(e.description).toContain('@​everyone')
    expect(e.description).toContain('\\_x\\_')
    expect(e.description).toContain('\\*\\*y\\*\\*')
    expect(e.description).toContain('\\[z\\]')
    expect(escapeDiscord('a`b|c>d')).toBe('a\\`b\\|c\\>d')
    expect(discordEmbed({ ...pz, kind: 'server-ready', address: 'a`b' }, 'PZ', AT).description).toContain("`a'b`")
  })

  it('turns a burst of joins and leaves into one embed, last word per player', () => {
    const j = (player: string, online: number) => ({ ...pz, kind: 'player-joined' as const, player, online })
    const l = (player: string, online: number) => ({ ...pz, kind: 'player-left' as const, player, online })
    const one = playerBurstEmbed([j('alice', 1)], 'PZ', AT)
    expect(one.description).toBe('➡️ alice joined (1 player online)')
    const many = playerBurstEmbed([j('alice', 1), j('bob', 2), j('carol', 3), l('dave', 2), j('erin', 3), l('erin', 2)], 'PZ', AT)
    expect(many.description).toBe('**Friday night**\n➡️ alice, bob, carol joined\n⬅️ dave, erin left\n2 players online')
    expect(many.color).toBe(MOCHA_EMBED.blue)
    const leaving = playerBurstEmbed([l('a', 1), l('b', 0)], 'PZ', AT)
    expect(leaving.color).toBe(MOCHA_EMBED.overlay)
    expect(leaving.description).toContain('0 players online')
    const crowd = playerBurstEmbed(Array.from({ length: 20 }, (_, i) => j(`p${i}`, i + 1)), 'PZ', AT)
    expect(crowd.description).toContain('and 5 more joined')
  })

  it('builds the webhook body: max 10 embeds, no mentions, our name', () => {
    const embeds = Array.from({ length: 12 }, () => testEmbed('Friday night', 'GameHub', AT))
    const body = JSON.parse(webhookBody(embeds, 'GameHub'))
    expect(body.username).toBe('GameHub')
    expect(body.embeds).toHaveLength(10)
    expect(body.allowed_mentions).toEqual({ parse: [] })
    expect(body.embeds[0].description).toBe('👋 **Friday night** is connected to GameHub. Server updates will show up in this channel.')
    expect(body.embeds[0].color).toBe(MOCHA_EMBED.mauve)
  })
})
