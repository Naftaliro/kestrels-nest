// The server's command line, the way the game's own start scripts build it, but with the
// program started directly so the app has the server's own PID:
//   Windows startdedicated.bat: start 7DaysToDieServer -logfile <file> -quit -batchmode -nographics -configfile=serverconfig.xml -dedicated
//   Linux startserver.sh:       ./7DaysToDieServer.x86_64 -logfile <file> -quit -batchmode -nographics -dedicated -configfile=serverconfig.xml
// -configfile points at the server's own copy (absolute path) in its data folder, and the log
// goes to a file the app follows. Pure.

import type { LaunchSpec } from '../../../shared/games/types'
import { joinUnder } from '../../../shared/steam/serverTemplate'
import { SERVER_BINARY, SEVENDAYS_CLIENT_APP_ID, type ServerPlatform } from './constants'

export interface LaunchInput {
  platform: ServerPlatform
  installDir: string
  configFile: string
  logFile: string
}

export function serverArgs(i: Pick<LaunchInput, 'configFile' | 'logFile'>): string[] {
  return ['-logfile', i.logFile, '-quit', '-batchmode', '-nographics', `-configfile=${i.configFile}`, '-dedicated']
}

export function buildLaunch(i: LaunchInput): LaunchSpec {
  const exe = joinUnder(i.platform, i.installDir, SERVER_BINARY[i.platform])
  return {
    exe,
    args: serverArgs(i),
    cwd: i.installDir,
    env: {
      // what startdedicated.bat sets first: the server registers with Steam as the game (251570)
      SteamAppId: String(SEVENDAYS_CLIENT_APP_ID),
      SteamGameId: String(SEVENDAYS_CLIENT_APP_ID),
      // startserver.sh runs it with the install folder on the library path (its steamclient.so and Unity libraries)
      ...(i.platform === 'linux' ? { LD_LIBRARY_PATH: i.installDir } : {}),
    },
  }
}
