import { describe, it, expect } from 'vitest'
import { launchSpec } from '../client'
import type { ClientInstall } from '../../shared/platform'

const win: ClientInstall = { steamRoot: { path: 'C:\\Program Files (x86)\\Steam', flavor: 'windows' }, library: 'C:\\Steam', gameDir: 'C:\\Steam\\steamapps\\common\\Valheim', exe: 'x', runtime: 'windows', fullyInstalled: true }

describe('starting Valheim', () => {
  it('through Steam with the profile, vanilla with the loader switched off, joining a server', () => {
    const modded = launchSpec(win, 'C:\\GH\\profiles\\p-1', { address: '203.0.113.5', port: 2456, password: 'pw-12345' })
    expect(modded.exe).toBe('C:\\Program Files (x86)\\Steam\\steam.exe')
    expect(modded.args).toEqual(['-applaunch', '892970', '--doorstop-enabled', 'true', '--doorstop-target-assembly', 'C:\\GH\\profiles\\p-1\\BepInEx\\core\\BepInEx.Preloader.dll', '+connect', '203.0.113.5:2456', '+password', 'pw-12345'])
    expect(modded.launchOptionsRequired).toBeUndefined()
    expect(launchSpec(win, null).args).toEqual(['-applaunch', '892970', '--doorstop-enabled', 'false'])
  })

  it('Linux: the launch option to paste into Steam (native and Proton), Flatpak Steam', () => {
    const native: ClientInstall = { ...win, steamRoot: { path: '/home/me/.local/share/Steam', flavor: 'native' }, gameDir: '/g', runtime: 'linux-native' }
    expect(launchSpec(native, '/home/me/p').launchOptionsRequired).toBe('./start_game_bepinex.sh %command%')
    const proton: ClientInstall = { ...native, runtime: 'proton' }
    expect(launchSpec(proton, '/home/me/p').launchOptionsRequired).toBe('WINEDLLOVERRIDES="winhttp=n,b" %command%')
    expect(launchSpec(proton, '/home/me/p').args).toContain('Z:\\home\\me\\p\\BepInEx\\core\\BepInEx.Preloader.dll')
    const flat: ClientInstall = { ...native, steamRoot: { path: '/home/me/.var/app/com.valvesoftware.Steam/.local/share/Steam', flavor: 'flatpak' } }
    expect(launchSpec(flat, null)).toMatchObject({ exe: 'flatpak', args: ['run', 'com.valvesoftware.Steam', '-applaunch', '892970', '--doorstop-enabled', 'false'] })
  })
})
