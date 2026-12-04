import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseJoinLink, findJoinLink, joinLink, webJoinLink, codeFromPaste, JOIN_LINK_MAX } from './links'
import { BRAND } from './brand'
import { encodeShareCode, decodeShareCode } from './share/shareCode'

const P = BRAND.protocol
const CODE = `${BRAND.shareCodePrefix}.abcDEF123_-xyz.0123456789ab`

describe('join links', () => {
  it('round-trips a real share code', async () => {
    const code = await encodeShareCode({ v: 1, game: 'pz', mods: [{ source: 'workshop', id: '123456', side: 'both' }] })
    const r = parseJoinLink(joinLink(code))
    expect(r).toEqual({ ok: true, code })
    if (r.ok) expect((await decodeShareCode(r.code)).ok).toBe(true)
  })

  it('takes the plain form, a trailing slash and any case of the scheme', () => {
    expect(parseJoinLink(`${P}://join/${CODE}`)).toEqual({ ok: true, code: CODE })
    expect(parseJoinLink(`${P}://join/${CODE}/`)).toEqual({ ok: true, code: CODE })
    expect(parseJoinLink(`${P.toUpperCase()}://JOIN/${CODE}`)).toEqual({ ok: true, code: CODE })
  })

  it('turns down anything that is not exactly a join link', () => {
    const bad = [
      undefined, 42, '', CODE,
      `https://join/${CODE}`,
      `${P}://join/`,
      `${P}://open/${CODE}`,
      `${P}:join/${CODE}`,
      `${P}://join/${CODE}?x=1`,
      `${P}://join/${CODE}#frag`,
      `${P}://join/${CODE}/extra`,
      `${P}://join/../${CODE}`,
      `${P}://join/%47H1.abcdefgh.0123456789ab`,
      `${P}://join/${CODE} --inspect`,
      `${P}://join/${CODE}\n`,
      `${P}://join/XX1.abcdefgh.0123456789ab`,
      `${P}://join/${BRAND.shareCodePrefix}.short.0123456789ab`,
      `${P}://join/${BRAND.shareCodePrefix}.abcdefgh.0123456789`,
      `${P}://join/${BRAND.shareCodePrefix}.abcdefgh.0123456789xz`,
      `${P}://join/${BRAND.shareCodePrefix}.abc\u00e9defgh.0123456789ab`,
    ]
    for (const b of bad) expect(parseJoinLink(b).ok, String(b)).toBe(false)
  })

  it('has a length limit', () => {
    const long = `${P}://join/${BRAND.shareCodePrefix}.${'a'.repeat(JOIN_LINK_MAX)}.0123456789ab`
    expect(parseJoinLink(long)).toEqual({ ok: false, error: 'That link is too long.' })
  })

  it('finds the link on a command line and ignores everything else', () => {
    expect(findJoinLink(['C:\\app\\kestrels-nest.exe', '--started-with-windows', `${P}://join/${CODE}`])).toBe(CODE)
    expect(findJoinLink(['/opt/kestrels-nest/kestrels-nest', `${P}://join/nope`, `${P}://join/${CODE}`])).toBe(CODE)
    expect(findJoinLink(['electron', '.', '--flag'])).toBeNull()
    expect(findJoinLink([`${P}://join/${CODE}?evil=1`])).toBeNull()
  })

  it('takes a pasted link or a bare code in the Join box', () => {
    expect(codeFromPaste(`  ${CODE}
`)).toBe(CODE)
    expect(codeFromPaste(`${P}://join/${CODE}`)).toBe(CODE)
    expect(codeFromPaste(`${P}://join/broken`)).toBe(`${P}://join/broken`)
  })

  it('takes the website join link, and only our own page', () => {
    const PAGE = 'https://3hz.dev/kestrels-nest/join/'
    expect(webJoinLink(CODE, PAGE)).toBe(`${PAGE}#${CODE}`)
    expect(webJoinLink(CODE, null)).toBeNull()
    expect(codeFromPaste(` ${PAGE}#${CODE} `, PAGE)).toBe(CODE)
    expect(codeFromPaste(`HTTPS://3HZ.DEV/kestrels-nest/join/#${CODE}`, PAGE)).toBe(CODE)
    // another site, a missing fragment, a broken code, extra text: passed on as typed
    for (const bad of [`https://evil.example/kestrels-nest/join/#${CODE}`, `${PAGE}${CODE}`, `${PAGE}#broken`, `${PAGE}#${CODE}&x=1`, `${PAGE}?x=1#${CODE}`]) {
      expect(codeFromPaste(bad, PAGE)).toBe(bad)
    }
    // no site configured: the web link is just text
    expect(codeFromPaste(`${PAGE}#${CODE}`, null)).toBe(`${PAGE}#${CODE}`)
  })

  it('the installers register the same scheme the app checks for', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'))
    const schemes = (pkg.build.protocols || []).flatMap((p: { schemes: string[] }) => p.schemes)
    expect(schemes).toEqual([BRAND.protocol])
  })

  it('the Windows uninstaller removes only that scheme\'s key', () => {
    const nsh = readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf-8')
    const keys = [...nsh.matchAll(/^!define GH_PROTOCOL_KEY "([^"]+)"/gm)].map(m => m[1])
    expect(keys).toEqual([['Software', 'Classes', BRAND.protocol].join('\\')])
    // one DeleteRegKey, of that key, and only in the uninstall macro outside updates
    expect([...nsh.matchAll(/DeleteRegKey\s+(\S+)\s+"([^"]+)"/g)].map(m => `${m[1]} ${m[2]}`)).toEqual(['HKCU ${GH_PROTOCOL_KEY}'])
    expect(nsh).toMatch(/!macro customUnInstall\s+\$\{ifNot\} \$\{isUpdated\}/)
  })
})
