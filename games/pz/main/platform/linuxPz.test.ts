import { describe, it, expect } from 'vitest'
import { serverNameOf, pickServerPids, patchVmMemory, gameDataFolderFor, outputFileName } from './linuxPz'

describe('the PZ server process', () => {
  it('finds the server name on the game server, not on the shell that started it', () => {
    expect(serverNameOf(['./ProjectZomboid64', '-servername', 'Friday', '-adminpassword', 'x'])).toBe('Friday')
    expect(serverNameOf(['/srv/pz/jre64/bin/java', '-Xmx4g', 'zombie.network.GameServer', '-servername=Friday'])).toBe('Friday')
    expect(serverNameOf(['bash', '/srv/pz/start-server.sh', '-servername', 'Friday'])).toBeNull()
    expect(serverNameOf(['/usr/bin/grep', '-servername', 'Friday'])).toBeNull()
    expect(serverNameOf(['./ProjectZomboid64'])).toBeNull()
    expect(serverNameOf([])).toBeNull()
  })

  it('takes the copy that started first when there are two', () => {
    const pids = pickServerPids([
      { pid: 300, name: 'A', startTime: 50 },
      { pid: 200, name: 'A', startTime: 10 },
      { pid: 400, name: 'B', startTime: 99 },
    ])
    expect(pids.get('A')).toBe(200)
    expect(pids.get('B')).toBe(400)
  })

})

describe('memory in ProjectZomboid64.json', () => {
  const steam = `{
\t"mainClass": "zombie/network/GameServer",
\t"classpath": ["java/.", "java/projectzomboid.jar"],
\t"vmArgs": [
\t\t"-Djava.awt.headless=true",
\t\t"-Xmx8g",
\t\t"-Dzomboid.steam=1",
\t\t"-XX:+UseZGC"
\t]
}
`
  it('changes only the numbers, the rest of the file stays as it is', () => {
    const out = patchVmMemory(steam, 6144)!
    expect(out).toBe(steam.replace('"-Xmx8g"', '"-Xmx6144m"'))
  })

  it('sets both when the file has -Xms too', () => {
    const out = patchVmMemory(steam.replace('"-Xmx8g"', '"-Xms2g",\n\t\t"-Xmx8g"'), 4096)!
    expect(JSON.parse(out).vmArgs).toEqual(expect.arrayContaining(['-Xms4096m', '-Xmx4096m', '-XX:+UseZGC']))
  })

  it('adds them when the file has none', () => {
    const out = patchVmMemory('{"mainClass":"x","vmArgs":["-Dzomboid.steam=1"]}', 4096)!
    expect(JSON.parse(out)).toEqual({ mainClass: 'x', vmArgs: ['-Dzomboid.steam=1', '-Xms4096m', '-Xmx4096m'] })
  })

  it("leaves a file it doesn't understand alone", () => {
    expect(patchVmMemory('not json', 4096)).toBeNull()
    expect(patchVmMemory('{"vmArgs":"-Xmx2g"}', 4096)).toBeNull()
    expect(patchVmMemory(steam, 512)).toBeNull()
    expect(patchVmMemory(steam, 4096.5)).toBeNull()
  })
})

describe("the player's Zomboid folder", () => {
  const home = '/home/me'
  it('is the usual one for the native game in native Steam', () => {
    expect(gameDataFolderFor({ gameDir: '/home/me/.local/share/Steam/steamapps/common/ProjectZomboid', library: '/home/me/.local/share/Steam', home, nativeGame: true })).toBeNull()
  })
  it('is inside Flatpak or Snap Steam when the game came from there', () => {
    const flat = '/home/me/.var/app/com.valvesoftware.Steam'
    expect(gameDataFolderFor({ gameDir: `${flat}/.local/share/Steam/steamapps/common/ProjectZomboid`, library: `${flat}/.local/share/Steam`, home, nativeGame: true })).toBe(`${flat}/Zomboid`)
    expect(gameDataFolderFor({ gameDir: '/mnt/games/SteamLibrary/steamapps/common/ProjectZomboid', library: `${flat}/.local/share/Steam`, home, nativeGame: true })).toBe(`${flat}/Zomboid`)
    expect(gameDataFolderFor({ gameDir: '/home/me/snap/steam/common/.local/share/Steam/steamapps/common/ProjectZomboid', library: '/home/me/snap/steam/common/.local/share/Steam', home, nativeGame: true })).toBe('/home/me/snap/steam/common/Zomboid')
  })
  it('is in the Proton prefix for the Windows game', () => {
    expect(gameDataFolderFor({ gameDir: '/mnt/ssd/SteamLibrary/steamapps/common/ProjectZomboid', library: '/mnt/ssd/SteamLibrary', home, nativeGame: false }))
      .toBe('/mnt/ssd/SteamLibrary/steamapps/compatdata/108600/pfx/drive_c/users/steamuser/Zomboid')
  })
})

describe("the server's output", () => {
  it('goes in a file named after the server, and the last lines are the ones shown', () => {
    expect(outputFileName('Friday')).toBe('_pzm_output_Friday.txt')
  })
})
