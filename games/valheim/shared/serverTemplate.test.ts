import { describe, expect, it } from 'vitest'
import { checkServerInstall as templateCheck } from '../../../shared/steam/serverTemplate'
import { VALHEIM_SERVER_TEMPLATE } from './serverTemplate'
import { checkServerInstall } from './platform'
import { valheimGame } from '../module'

describe("Valheim's server template", () => {
  it('says the same as the Valheim checks and descriptor', () => {
    expect(VALHEIM_SERVER_TEMPLATE.appId).toBe(valheimGame.serverSteamAppId)
    expect(VALHEIM_SERVER_TEMPLATE.ports).toEqual(valheimGame.server!.defaultPorts)
    const base = 'D:\\vh\\'
    const have = new Set(['valheim_server.exe', 'UnityPlayer.dll', 'steamclient64.dll', 'valheim_server_Data'])
    const probe = { exists: (p: string) => p.startsWith(base) && have.has(p.slice(base.length)), readText: () => undefined }
    expect(templateCheck(VALHEIM_SERVER_TEMPLATE, 'win32', 'D:\\vh', probe).ok).toBe(true)
    expect(checkServerInstall('win32', rel => have.has(rel)).ok).toBe(true)
    have.delete('UnityPlayer.dll')
    expect(templateCheck(VALHEIM_SERVER_TEMPLATE, 'win32', 'D:\\vh', probe)).toMatchObject({ ok: false, missing: ['UnityPlayer.dll'] })
  })
})
