import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { fakeFs } from './fakeFs'
import { PALWORLD_SERVER_TEMPLATE as T, checkInstall, installOutcome } from './serverTemplate'

// the appmanifest SteamCMD wrote for the real install (build 25247047)
const ACF = readFileSync(join(__dirname, 'fixtures', 'appmanifest_2394010.acf'), 'utf8')

describe('Palworld server template', () => {
  it('describes app, ports and stop', () => {
    expect(T).toMatchObject({ appId: 2394010, anonymous: true, platforms: ['win32', 'linux'], stop: { method: 'admin-api' } })
    expect(T.ports.map(p => `${p.port}/${p.protocol}${p.public ? ' public' : ''}${p.localOnly ? ' local-only' : ''}`)).toEqual(['8211/udp public', '27015/udp public', '8212/tcp local-only'])
    expect(T.readyPattern.test('[2026.12.03-12.05.40:123][  0]LogTemp: Running Palworld dedicated server on :8211')).toBe(true)
  })

  it('checks a complete Windows install and reads its build', () => {
    const fs = fakeFs({
      'C:/s/PalServer.exe': '', 'C:/s/Pal/Binaries/Win64/PalServer-Win64-Shipping-Cmd.exe': '', 'C:/s/DefaultPalWorldSettings.ini': '',
      'C:/s/steamapps/appmanifest_2394010.acf': ACF,
    })
    expect(checkInstall(T, 'win32', 'C:\\s', fs)).toEqual({ ok: true, missing: [], buildId: '25247047' })
  })

  it('tells an empty folder from a half download', () => {
    expect(checkInstall(T, 'linux', '/srv/pal', fakeFs({})).message).toMatch(/isn't installed/)
    const half = checkInstall(T, 'linux', '/srv/pal', fakeFs({ '/srv/pal/PalServer.sh': '' }))
    expect(half.missing).toEqual(['DefaultPalWorldSettings.ini', 'Pal/Binaries/Linux/PalServer-Linux-Shipping', 'linux64/steamclient.so'])
    expect(half.message).toMatch(/incomplete/)
  })

  it('reads SteamCMD\'s outcome (real lines)', () => {
    expect(installOutcome(0, ["Success! App '2394010' fully installed."], 2394010).ok).toBe(true)
    expect(installOutcome(8, ["ERROR! Failed to install app '2394010' (Missing configuration)"], 2394010).message).toMatch(/second go/)
    expect(installOutcome(7, ['Steam Console Client (c) Valve Corporation'], 2394010).message).toMatch(/second go/)
    expect(installOutcome(8, ["Error! App '2394010' state is 0x202 after update job."], 2394010).message).toMatch(/free space/)
    expect(installOutcome(1, ['something else'], 2394010).message).toBe('The download tool stopped without finishing (code 1).')
  })
})
