import { describe, it, expect } from 'vitest'
import { checkServerInstall, downloadGbFor, installOutcome, spaceProblem, joinUnder, type SteamServerTemplate } from './serverTemplate'

const T: SteamServerTemplate = {
  appId: 123, anonymous: true, label: 'the Test server', platforms: ['win32', 'linux'],
  requiredFiles: { win32: ['Srv.exe', 'bin/x.dll'], linux: ['srv.sh'] }, downloadGb: { win32: 2, linux: 1 },
  ports: [], stop: { method: 'admin-api', stopTimeoutMs: 1000 }, readyPattern: /ready/,
}
const probe = (files: Record<string, string>) => ({ exists: (p: string) => p in files, readText: (p: string) => files[p] })

describe('SteamCMD server templates', () => {
  it('joins paths per OS', () => {
    expect(joinUnder('win32', 'C:\\s\\', 'bin/x.dll')).toBe('C:\\s\\bin\\x.dll')
    expect(joinUnder('linux', '/srv', 'a/b')).toBe('/srv/a/b')
  })
  it('checks files and reads the build id', () => {
    const acf = '"AppState"\n{\n"appid" "123"\n"buildid" "999"\n}\n'
    expect(checkServerInstall(T, 'win32', 'C:\\s', probe({ 'C:\\s\\Srv.exe': '', 'C:\\s\\bin\\x.dll': '', 'C:\\s\\steamapps\\appmanifest_123.acf': acf }))).toEqual({ ok: true, missing: [], buildId: '999' })
    expect(checkServerInstall(T, 'linux', '/s', probe({})).message).toMatch(/isn't installed in this folder/)
    expect(checkServerInstall(T, 'win32', 'C:\\s', probe({ 'C:\\s\\Srv.exe': '' })).message).toMatch(/incomplete/)
    expect(checkServerInstall({ ...T, platforms: ['win32'] }, 'linux', '/s', probe({})).message).toMatch(/doesn't run on this system/)
  })
  it('reads the outcome and the free space', () => {
    expect(installOutcome(T, 0, ["Success! App '123' already up to date."]).ok).toBe(true)
    expect(installOutcome(T, 8, ["Error! App '123' state is 0x202 after update job."]).message).toMatch(/free space/)
    expect(spaceProblem(T, 'win32', 1024 ** 3, false)).toMatch(/needs about 2 GB, and that drive has 1.0 GB free/)
    expect(spaceProblem(T, 'win32', 1024 ** 3, true)).toBeNull()
    expect(spaceProblem(T, 'win32', null, false)).toBeNull()
    expect(spaceProblem(T, 'win32', 3 * 1024 ** 3, false)).toBeNull()
    // the size is per OS
    expect(spaceProblem(T, 'linux', 1024 ** 3, false)).toBeNull()
    expect(spaceProblem(T, 'linux', 0.5 * 1024 ** 3, false)).toMatch(/needs about 1 GB/)
    expect(downloadGbFor(T, 'windows')).toBe(2)
    expect(downloadGbFor(T, 'linux')).toBe(1)
  })
})
