import { describe, expect, it } from 'vitest'
import { composeReport, newIssueLink, projectIsPublic, reportFileName, reportTitle, cleanWhat, whatOfReport, MAX_ISSUE_URL, type ReportInput } from './report'
import { scrubText } from './scrub'
import { BRAND } from '../brand'

const facts: ReportInput['facts'] = {
  appVersion: '0.1.0', electron: '44.0.0', system: 'Windows 11 (10.0.26100), x64', mode: 'desktop app', steam: 'found (2 libraries)',
  games: [{ name: 'Valheim', state: 'installed (Steam, build 123)' }, { name: 'WorldBox', state: 'not installed' }],
}
const AT = Date.UTC(2026, 11, 4, 18, 30)

describe('composeReport', () => {
  it('has every part in order, with the game section and logs fenced', () => {
    const text = composeReport({
      what: 'The server stops after a minute.', game: { id: 'valheim', name: 'Valheim' }, server: { id: 's-1', name: 'Alex World', state: 'crashed' },
      includeDiagnostics: true, facts, gameSection: ['Servers: 1'], serverLog: ['line ```with fence```'], appLog: ['[valheim] started'], errors: [], generatedAt: AT,
    })
    const order = ['## What happened', '## About this report', '## App and system', '## Games found', '## Valheim', '## Server log: Alex World', '## Recent app log', '## Recent errors']
    const at = order.map(h => text.indexOf(h))
    expect(at.every(i => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(text).toContain(`Made by ${BRAND.name} 0.1.0 on 2026-12-04 18:30 UTC`)
    expect(text).toContain('- Server: Alex World (crashed)')
    // a fence longer than the backticks inside
    expect(text).toContain('````text\nline ```with fence```\n````')
    expect(text).toContain('## Recent errors\n\nnone')
  })
  it('leaves diagnostics out when asked: only what was written, the version and the system', () => {
    const text = composeReport({ what: 'x', includeDiagnostics: false, facts: { ...facts, linux: { distro: 'Ubuntu 24.04 LTS', desktop: 'KDE (wayland)', package: 'AppImage' } }, generatedAt: AT })
    expect(text).toContain('- Linux: Ubuntu 24.04 LTS')
    expect(text).toContain('- Installed as: AppImage')
    expect(text).toContain('Diagnostics were left out')
    expect(text).not.toContain('## Games found')
    expect(text).not.toContain('Steam:')
  })
})

describe('titles and text', () => {
  it('reportTitle uses the first line, shortened', () => {
    expect(reportTitle('Crash on start\nmore', 'Valheim')).toBe('Valheim: Crash on start')
    expect(reportTitle('', null)).toBe('Problem report')
    expect(reportTitle('x'.repeat(200)).length).toBeLessThanOrEqual(70)
  })
  it('cleanWhat drops control characters and caps the length', () => {
    expect(cleanWhat('a\r\nb\u0007c')).toBe('a\nbc')
    expect(cleanWhat('y'.repeat(10_000)).length).toBe(4000)
  })
  it('reportFileName', () => {
    expect(reportFileName(AT)).toBe(`${BRAND.fileTag}-report-2026-12-04.md`)
  })
})

describe('GitHub', () => {
  it('the placeholder project is not public, a real one is', () => {
    expect(projectIsPublic('https://github.com/OWNER/kestrels-nest')).toBe(false)
    expect(projectIsPublic(BRAND.projectUrl)).toBe(BRAND.projectUrl.includes('/OWNER/') ? false : true)
    expect(projectIsPublic('https://github.com/Naftaliro/kestrels-nest')).toBe(true)
    expect(projectIsPublic('http://github.com/a/b')).toBe(false)
    expect(projectIsPublic('https://gitlab.com/a/b')).toBe(false)
    expect(projectIsPublic('https://github.com/a/b/issues')).toBe(false)
  })
  it('no link while the project is a placeholder', () => {
    expect(newIssueLink({ title: 't', report: 'r' }, 'https://github.com/OWNER/kestrels-nest')).toBeNull()
  })
  it('a short report goes in the link whole', () => {
    const l = newIssueLink({ title: 'Valheim: crash', report: '## What happened\n\nIt crashed & burned' }, 'https://github.com/me/kestrels-nest')!
    expect(l.fullReport).toBe(true)
    const u = new URL(l.url)
    expect(u.origin + u.pathname).toBe('https://github.com/me/kestrels-nest/issues/new')
    expect(u.searchParams.get('title')).toBe('Valheim: crash')
    expect(u.searchParams.get('body')).toBe('## What happened\n\nIt crashed & burned')
  })
  it('a long report: the link asks to paste, and stays under the limit even with a long description', () => {
    const l = newIssueLink({ title: 'x', report: 'log line\n'.repeat(3000), what: 'w'.repeat(4000) }, 'https://github.com/me/kestrels-nest')!
    expect(l.fullReport).toBe(false)
    expect(l.url.length).toBeLessThanOrEqual(MAX_ISSUE_URL)
    const body = new URL(l.url).searchParams.get('body')!
    expect(body).toContain('Paste it below this line')
    expect(body).toContain('## What happened\n\nwww')
  })
  // review R2-L1: the short body took "What happened" as typed, not as scrubbed
  it('a long report: "What happened" in the link comes from the scrubbed report', () => {
    const what = 'It fails to reach 203.0.113.45 from C:\\Users\\alexk\\Desktop'
    const report = scrubText(composeReport({ what, game: null, server: null, includeDiagnostics: true, facts, appLog: ['log line'.repeat(40)].concat(Array(400).fill('more log')), generatedAt: AT }), { homes: ['C:\\Users\\alexk'], users: ['alexk'] })
    expect(whatOfReport(report)).toBe('It fails to reach <ip> from ~\\Desktop')
    const l = newIssueLink({ title: 'x', report }, 'https://github.com/me/kestrels-nest', 2000)!
    expect(l.fullReport).toBe(false)
    const body = new URL(l.url).searchParams.get('body')!
    expect(body).toContain('## What happened\n\nIt fails to reach <ip> from ~\\Desktop')
    expect(body).not.toContain('203.0.113.45')
    expect(body).not.toContain('alexk')
    expect(whatOfReport(composeReport({ what: '', game: null, server: null, includeDiagnostics: false, facts, generatedAt: AT }))).toBe('')
  })
})
