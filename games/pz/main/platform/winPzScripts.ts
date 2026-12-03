// Project Zomboid's .bat files and cmd command lines for starting a server on Windows. No
// Electron in here, so the tests can build them exactly like the app does and run the real thing.

import { UTF8, batText, quotedValue, type CmdLaunch } from '../../../../core/main/platform/winScripts'

// Our copy of StartServer64.bat, made fresh every start so Steam updates to the real one still apply:
//  - the stock bat only forwards %1 %2, so everything after -servername got dropped
//  - the admin password comes from a variable the launcher sets, read here in a single pass.
//    As an argument it went through `call`, which reads % a second time (50%off became 50off)
//  - the profile's memory replaces -Xms / -Xmx (stock B42 hardcodes 16g, which fails on smaller PCs)
//  - no PAUSE at the end, it left a "press any key" window behind after every stop
export function patchStartBat(original: string, memoryMb?: number): string {
  let patched = original
    .replace(/%1 %2(?: %3)?(?: %4)?(?: %5)?(?: %6)?/g, '%* -adminpassword "%PZM_ADMINPW%"')
    .replace(/^\s*PAUSE\s*$/gim, '')
  if (memoryMb && memoryMb >= 1024) {
    patched = patched
      .replace(/-Xms\d+[mMgG]?/g, `-Xms${memoryMb}m`)
      .replace(/-Xmx\d+[mMgG]?/g, `-Xmx${memoryMb}m`)
  }
  return patched
}

export interface LauncherOptions {
  // letters, digits, _ and - only (getServerName)
  serverName: string
  serverDir: string
  // file name of the start bat inside serverDir
  startBat: string
  // can't contain " (checked before starting)
  adminPassword: string
  // -cachedir: the server's data folder (the app always passes it)
  cacheDir?: string
}

// What the server window runs
export function launcherScript(o: LauncherOptions): string {
  return [
    '@echo off',
    UTF8,
    `title PZ Server - ${o.serverName}`,
    `cd /d "${batText(o.serverDir)}"`,
    'echo ================================================',
    `echo  Project Zomboid Server: ${o.serverName}`,
    'echo  Managed by Knox Launcher - use the app to stop it',
    'echo ================================================',
    `set "PZM_ADMINPW=${batText(quotedValue(o.adminPassword))}"`,
    ...(o.cacheDir ? [`set "PZM_CACHEDIR=${batText(quotedValue(o.cacheDir))}"`] : []),
    // .\ on purpose: with NoDefaultCurrentDirectoryInExePath set (some dev tools set it)
    // cmd won't look in the current folder and says the bat "is not recognized".
    // %%PZM_CACHEDIR%% is still a variable after the first read, so `call` swaps in the
    // folder on its second one and nothing in the folder name gets read twice
    `call ".\\${o.startBat}" -servername "${o.serverName}"${o.cacheDir ? ' -cachedir="%%PZM_CACHEDIR%%"' : ''}`,
    // close the window after a clean quit (in-game /quit, typed in the window),
    // but leave it open after a crash so the error can still be read
    'if not errorlevel 1 exit',
  ].join('\r\n')
}

// The server's own console window, minimized. `start` names the window, which is what
// the QuickEdit setting is keyed on, and /k keeps it open if the server crashes.
export function serverWindowCommand(title: string, serverDir: string, launcherPath: string): CmdLaunch {
  return {
    args: `/d /c start "${title}" /min /D "%PZM_DIR%" cmd.exe /d /k call "%PZM_LAUNCHER%"`,
    env: { PZM_DIR: serverDir, PZM_LAUNCHER: launcherPath },
  }
}

