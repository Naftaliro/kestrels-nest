// "Report a problem" on the main side: the remembered log lines, the system facts, and who
// may build or copy a report from a browser on a headless host.

import { describe, expect, it } from 'vitest'
import { LineRing, captureConsole, recentAppLog, rememberServerLine, recentServerLines } from './recentLines'
import { desktopName, gameLines, linuxDistro, linuxPackage, windowsName } from './systemFacts'
import { remoteDecision, type GuardContext } from '../remote/channels'
import { composeReport } from '../../../shared/report/report'
import { scrubText } from '../../../shared/report/scrub'

const g: GuardContext = { knownFolders: () => [], samePath: (a, b) => a === b, inside: () => false }

describe('recent lines', () => {
  it('keeps the newest lines, split and capped', () => {
    const r = new LineRing(3)
    r.push('a\nb')
    r.push('')
    r.push('c\r\nd')
    expect(r.last(10)).toEqual(['b', 'c', 'd'])
    r.push('x'.repeat(2000))
    expect(r.last(1)[0].length).toBeLessThan(700)
    expect(r.last(0)).toEqual([])
  })
  it('copies console output and still prints it', () => {
    const printed: string[] = []
    const con = { log: (...a: unknown[]) => printed.push(a.join(' ')), info: () => {}, warn: () => {}, error: (...a: unknown[]) => printed.push(a.join(' ')), debug: () => {} }
    captureConsole(con)
    con.log('[valheim] started %s', 's-1')
    con.error('boom', { code: 1 })
    expect(printed).toEqual(['[valheim] started %s s-1', 'boom [object Object]'])
    const last = recentAppLog(2)
    expect(last[0]).toMatch(/^\d\d:\d\d:\d\d info \[valheim\] started s-1$/)
    expect(last[1]).toMatch(/error boom \{ code: 1 \}$/)
  })
  it('keeps each server apart', () => {
    rememberServerLine('valheim', 's-1', 'one')
    rememberServerLine('valheim', 's-2', 'two')
    rememberServerLine('dst', 's-1', 'three')
    expect(recentServerLines('valheim', 's-1', 5)).toEqual(['one'])
    expect(recentServerLines('valheim', 'nope', 5)).toEqual([])
  })
})

describe('system facts', () => {
  it('Windows 10 and 11', () => {
    expect(windowsName('10.0.26100', 'x64')).toBe('Windows 11 (10.0.26100), x64')
    expect(windowsName('10.0.19045', 'x64')).toBe('Windows 10 (10.0.19045), x64')
  })
  it('desktops', () => {
    expect(desktopName({ XDG_CURRENT_DESKTOP: 'KDE', XDG_SESSION_TYPE: 'wayland' })).toBe('KDE (wayland)')
    expect(desktopName({ XDG_CURRENT_DESKTOP: 'gamescope' })).toBe('Steam Game Mode (gamescope)')
    expect(desktopName({})).toBe('none (no desktop)')
    expect(desktopName({ DISPLAY: ':0' })).toBe('unknown (x11)')
  })
  it('how the app was installed', () => {
    const ubuntu = 'ID=ubuntu\nID_LIKE=debian\nPRETTY_NAME="Ubuntu 24.04.1 LTS"'
    const arch = 'ID=arch\nPRETTY_NAME="Arch Linux"'
    expect(linuxPackage({ env: { APPIMAGE: '/x.AppImage' }, packaged: true, execPath: '/tmp/.mount/kn', osRelease: ubuntu })).toBe('AppImage')
    expect(linuxPackage({ env: { FLATPAK_ID: 'x' }, packaged: true, execPath: '/app/kn', osRelease: ubuntu })).toBe('Flatpak')
    expect(linuxPackage({ env: {}, packaged: true, execPath: "/opt/Kestrel's Nest/kestrels-nest", osRelease: ubuntu })).toBe('.deb package')
    expect(linuxPackage({ env: {}, packaged: true, execPath: "/opt/Kestrel's Nest/kestrels-nest", osRelease: arch })).toBe('pacman package')
    expect(linuxPackage({ env: {}, packaged: false, execPath: '/x/electron', osRelease: ubuntu })).toBe('not packaged (development run)')
    expect(linuxDistro(ubuntu, '6.8.0-45-generic', 'x64')).toBe('Ubuntu 24.04.1 LTS (kernel 6.8.0-45-generic, x64)')
  })
  it('a line per game', () => {
    const lines = gameLines([
      { id: 'valheim', installed: true, install: { dir: '/g/Valheim', library: '/g', buildId: '123', proton: { prefix: '/p', userDir: '/p/u' } } },
      { id: 'worldbox', installed: false },
      { id: 'pz', installed: false, error: 'locked' },
    ], id => id.toUpperCase())
    expect(lines).toEqual([
      { name: 'VALHEIM', state: 'installed (Steam, Proton, build 123)' },
      { name: 'WORLDBOX', state: 'not installed' },
      { name: 'PZ', state: "couldn't check (locked)" },
    ])
  })
})

describe('headless rules', () => {
  it('a full device may build a report, a view-only one may not (it quotes logs)', () => {
    expect(remoteDecision('hub:report:build', [{}], g, 'full').ok).toBe(true)
    const v = remoteDecision('hub:report:build', [{}], g, 'view')
    expect(v.ok).toBe(false)
  })
  it('the host\'s clipboard and save dialog are never reachable from a browser', () => {
    for (const c of ['hub:report:copy', 'hub:report:save', 'diagnostics:copy']) {
      expect(remoteDecision(c, ['x'], g, 'full').ok, c).toBe(false)
      expect(remoteDecision(c, ['x'], g, 'view').ok, c).toBe(false)
    }
  })
})

describe('a whole report, scrubbed', () => {
  it('nothing personal survives from any part', () => {
    const text = composeReport({
      what: 'My server at 203.0.113.45 stopped, password hunter22. Mail me at mitch@example.com',
      game: { id: 'valheim', name: 'Valheim' }, server: { id: 's-1', name: 'Mitch World', state: 'crashed' }, includeDiagnostics: true,
      facts: { appVersion: '0.1.0', system: 'Windows 11 (10.0.26100), x64', mode: 'desktop app', steam: 'found (1 library)', games: [] },
      gameSection: ['- Mitch World (s-1): world Dedicated, port 2456', 'Game: Steam at C:\\Users\\mitchb\\Steam\\steamapps\\common\\Valheim'],
      serverLog: ['Session "Mitch World" with join code 482913 and IP 203.0.113.45:2456 is active', 'Got connection SteamID 76561198012345678'],
      appLog: ['20:00:01 info [valheim] start -password "hunter22"', '20:00:02 info alerts to https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUv'],
      errors: ['[2026-12-04 20:00:03] screen: TypeError at C:\\Users\\mitchb\\AppData\\Local\\x.js'],
      generatedAt: Date.UTC(2026, 11, 4),
    })
    const out = scrubText(text, { secrets: ['hunter22'], homes: ['C:\\Users\\mitchb'], users: ['mitchb'] })
    for (const p of ['203.0.113.45', 'hunter22', 'mitch@example.com', 'mitchb', '76561198012345678', '482913', 'AbCdEfGhIjKlMnOpQrStUv']) expect(out, p).not.toContain(p)
    expect(out).toContain('My server at <ip> stopped, password <secret>.')
    expect(out).toContain('Game: Steam at ~\\Steam\\steamapps\\common\\Valheim')
  })
})
