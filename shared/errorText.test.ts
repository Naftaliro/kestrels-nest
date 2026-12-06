import { describe, it, expect } from 'vitest'
import { errorText } from './errorText'

const sysErr = (code: string, message: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), { code, ...extra })

describe('errorText', () => {
  it('leaves the app\'s own messages as they are', () => {
    expect(errorText(new Error('Stop the server first.'))).toBe('Stop the server first.')
    expect(errorText('Already running')).toBe('Already running')
    expect(errorText(new Error('PZ: something'))).toBe('PZ: something')
    expect(errorText(sysErr('ERR_SOMETHING', 'odd'))).toBe('odd')
  })

  it('a locked file names the file and says what to do', () => {
    const t = errorText(sysErr('EBUSY', "EBUSY: resource busy or locked, rename 'C:/Servers/Cozy/db/Cozy.db' -> 'C:/x'", { path: 'C:/Servers/Cozy/db/Cozy.db' }))
    expect(t).toBe('Cozy.db is in use. Close the game and anything else using that folder, then try again. (EBUSY)')
  })

  it('a rename names where the file was going, not the temporary copy', () => {
    const msg = "EPERM: operation not permitted, rename 'C:/m/Calamity.json.4242.tmp' -> 'C:/m/Calamity.json'"
    expect(errorText(sysErr('EPERM', msg, { path: 'C:/m/Calamity.json.4242.tmp', dest: 'C:/m/Calamity.json' }))).toMatch(/^Couldn't change Calamity\.json:/)
    expect(errorText(new Error(msg))).toMatch(/^Couldn't change Calamity\.json:/)
  })

  it('works from the message alone when the code is not on the error', () => {
    expect(errorText(new Error("EPERM: operation not permitted, unlink 'D:/Games/mods/a.dll'"))).toMatch(/^Couldn't change a\.dll: .* \(EPERM\)$/)
    expect(errorText(new Error('ENOSPC: no space left on device, write'))).toBe('The drive is full. Make some room on it, then try again. (ENOSPC)')
  })

  it('Windows paths with backslashes give the file name', () => {
    expect(errorText(sysErr('ENOENT', 'x', { path: 'C:\\Users\\me\\Zomboid\\Server\\a.ini' }))).toMatch(/^a\.ini isn't there/)
  })

  it('a program that is not there', () => {
    expect(errorText(sysErr('ENOENT', 'spawn C:/tools/steamcmd.exe ENOENT', { syscall: 'spawn C:/tools/steamcmd.exe', path: 'C:/tools/steamcmd.exe' })))
      .toBe("Couldn't start steamcmd.exe: it isn't there. Install it again, or check the folder in the app's settings. (ENOENT)")
  })

  it('the network and ports', () => {
    expect(errorText(sysErr('ENOTFOUND', 'getaddrinfo ENOTFOUND thunderstore.io', { hostname: 'thunderstore.io' })))
      .toBe("Couldn't find thunderstore.io on the internet. Check the connection, then try again. (ENOTFOUND)")
    expect(errorText(sysErr('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:8212'))).toBe("Nothing answered. If it's a game server, is it running? (ECONNREFUSED)")
    expect(errorText(sysErr('EADDRINUSE', 'listen EADDRINUSE: address already in use :::8766', { port: 8766 })))
      .toBe('Port 8766 is already used by another program. Stop that program, or pick another port. (EADDRINUSE)')
    expect(errorText(sysErr('ECONNRESET', 'read ECONNRESET'))).toMatch(/connection was cut/)
  })

  it('drops what Electron puts in front of a failed call from the window', () => {
    expect(errorText(new Error("Error invoking remote method 'servers:start': Error: Stop the server first."))).toBe('Stop the server first.')
    expect(errorText(new Error("Error invoking remote method 'x': Error: EBUSY: resource busy or locked, open 'C:/a/world.wld'"))).toMatch(/^world\.wld is in use/)
  })

  it('anything thrown, not only errors', () => {
    expect(errorText(undefined)).toBe('Something went wrong (no details).')
    expect(errorText({})).toBe('Something went wrong (no details).')
    expect(errorText(new Error(''))).toBe('Something went wrong (no details).')
    expect(errorText({ code: 'EBUSY' })).toMatch(/^A file is in use/)
  })
})
