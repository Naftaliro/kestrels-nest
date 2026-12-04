import { describe, it, expect, vi } from 'vitest'
import { trayMenuTemplate, trayTooltip, type TrayServer } from './trayMenu'
import { retryAfterOf, httpsWebhookPost } from './discordPost'

const servers: TrayServer[] = [
  { gameId: 'valheim', gameName: 'Valheim', profileId: 'w1', name: 'My world', state: 'running' },
  { gameId: 'pz', gameName: 'Project Zomboid', profileId: 'p1', name: 'Friday night', state: 'stopping' },
]

describe('the tray menu', () => {
  it('lists running servers with Open and Stop, then Quit', () => {
    const d = { showWindow: vi.fn(), openServer: vi.fn(), stopServer: vi.fn(async () => undefined), quit: vi.fn() }
    const m = trayMenuTemplate(servers, d)
    expect(m.map(i => i.label ?? i.type)).toEqual(["Open Kestrel's Nest", 'separator', '2 servers running', 'Valheim: My world (running)', 'Project Zomboid: Friday night (stopping)', 'separator', "Quit Kestrel's Nest"])
    const sub = m[3].submenu as Array<{ label: string; enabled?: boolean; click: () => void }>
    sub[0].click()
    expect(d.openServer).toHaveBeenCalledWith('valheim', 'w1')
    sub[1].click()
    expect(d.stopServer).toHaveBeenCalledWith('valheim', 'w1')
    // already stopping: Stop is greyed out
    expect((m[4].submenu as Array<{ enabled?: boolean }>)[1].enabled).toBe(false)
    ;(m[6] as { click: () => void }).click()
    expect(d.quit).toHaveBeenCalled()
  })

  it('says when nothing runs', () => {
    const m = trayMenuTemplate([], { showWindow: vi.fn(), openServer: vi.fn(), stopServer: vi.fn(), quit: vi.fn() })
    expect(m[2]).toEqual({ label: 'No servers running', enabled: false })
    expect(trayTooltip([])).toBe("Kestrel's Nest")
    expect(trayTooltip(servers.slice(0, 1))).toBe("Kestrel's Nest: 1 server running")
  })
})

describe('posting to Discord', () => {
  it("reads Discord's wait from the header or the body", () => {
    expect(retryAfterOf('2', '')).toBe(2000)
    expect(retryAfterOf(undefined, '{"retry_after": 1.5, "global": false}')).toBe(1500)
    expect(retryAfterOf(undefined, 'nope')).toBeUndefined()
    expect(retryAfterOf('99999', '')).toBe(600_000)
  })

  it('refuses to post anywhere but a Discord webhook (no network touched)', async () => {
    expect(await httpsWebhookPost('https://example.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz', '{}')).toEqual({ status: 400, error: 'not a webhook link' })
    expect(await httpsWebhookPost('http://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz', '{}')).toMatchObject({ status: 400 })
  })
})
