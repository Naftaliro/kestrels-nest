import { describe, it, expect } from 'vitest'
import { spawn, execFileSync } from 'child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { patchStartBat, launcherScript, serverWindowCommand } from './winPzScripts'

const STOCK_BAT = [
  '@setlocal enableextensions',
  '@cd /d "%~dp0"',
  'SET PZ_CLASSPATH=java/;java/projectzomboid.jar',
  '".\\jre64\\bin\\java.exe" -Djava.awt.headless=true -Xms16g -Xmx16g -cp %PZ_CLASSPATH% zombie.network.GameServer -statistic 0 %1 %2',
  'PAUSE',
].join('\r\n')

describe('patchStartBat', () => {
  it('forwards every argument plus the admin password variable and drops PAUSE', () => {
    const out = patchStartBat(STOCK_BAT)
    expect(out).toContain('-statistic 0 %* -adminpassword "%PZM_ADMINPW%"')
    expect(out).not.toMatch(/PAUSE/i)
    expect(out).toContain('-Xmx16g')
  })

  it('swaps in the memory setting, but not anything under 1 GB', () => {
    expect(patchStartBat(STOCK_BAT, 6144)).toContain('-Xms6144m -Xmx6144m')
    expect(patchStartBat(STOCK_BAT, 512)).toContain('-Xms16g -Xmx16g')
  })
})

describe('launcherScript', () => {
  const lines = launcherScript({
    serverName: 'Main', serverDir: 'C:\\Users\\José\\100% PZ', startBat: '_pzm_StartServer64_Main.bat',
    adminPassword: '50%off\\', cacheDir: 'D:\\Zomboid',
  }).split('\r\n')

  it('switches to UTF-8 before the first path', () => {
    expect(lines.indexOf('chcp 65001 > nul')).toBeLessThan(lines.findIndex(l => l.startsWith('cd /d')))
    expect(lines).toContain('cd /d "C:\\Users\\José\\100%% PZ"')
  })

  it('keeps the password and data folder out of the call line', () => {
    expect(lines).toContain('set "PZM_ADMINPW=50%%off\\\\"')
    expect(lines).toContain('set "PZM_CACHEDIR=D:\\Zomboid"')
    expect(lines).toContain('call ".\\_pzm_StartServer64_Main.bat" -servername "Main" -cachedir="%%PZM_CACHEDIR%%"')
    expect(lines.join('\n')).not.toMatch(/delayedexpansion/i)
  })

  it('leaves -cachedir off for the default data folder', () => {
    const out = launcherScript({ serverName: 'Main', serverDir: 'C:\\PZServer', startBat: 's.bat', adminPassword: 'pw' })
    expect(out).not.toContain('cachedir')
    expect(out).toContain('call ".\\s.bat" -servername "Main"\r\n')
  })
})

describe('server window command', () => {
  it('only reaches paths through variables', () => {
    const server = serverWindowCommand('PZ Server - Main', 'C:\\a (x86) & b', 'C:\\a (x86) & b\\_pzm_launch_Main.bat')
    expect(server.args).toBe('/d /c start "PZ Server - Main" /min /D "%PZM_DIR%" cmd.exe /d /k call "%PZM_LAUNCHER%"')
    expect(server.env).toEqual({ PZM_DIR: 'C:\\a (x86) & b', PZM_LAUNCHER: 'C:\\a (x86) & b\\_pzm_launch_Main.bat' })
  })
})

// The rest runs the real scripts the same way the app does, so only on Windows
// (the build runs these on windows-latest). Folder names with everything that broke
// the old ones: an accented name, ! and % that cmd treats specially, and ( ) & that
// make cmd drop the quotes around a path.
const TRICKY = 'Jos\u00e9 \u0141ukasz! 50% (x86) & co'

function waitFor(check: () => boolean, ms = 45000): Promise<boolean> {
  return new Promise((resolve) => {
    const end = Date.now() + ms
    const tick = () => {
      if (check()) return resolve(true)
      if (Date.now() > end) return resolve(false)
      setTimeout(tick, 250)
    }
    tick()
  })
}

// The stand-in app is cmd.exe under another name, so tasklist would also count a copy left
// running by an earlier run that failed. Only a copy started from this test's own folder counts,
// and cleanup stops only those, after the updater script has finished (it deletes itself), so a
// late relaunch can't outlive the test and fool the next run
function runningFrom(dir: string, exe: string): boolean {
  return execFileSync('tasklist', ['/FI', `IMAGENAME eq ${exe}`, '/NH']).toString().includes(exe) && existsSync(join(dir, exe))
}

async function stopCopiesUnder(dir: string, scriptPath: string): Promise<void> {
  await waitFor(() => !existsSync(scriptPath), 20000)
  const literal = dir.replace(/'/g, "''") + '\\'
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${literal}', [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`])
  } catch { /* already gone */ }
}

// GitHub's build machines already run consoles in UTF-8, which hides the old bug. A typical
// PC starts them in an older code page, so force 437 (US) on the window titles we use
function legacyConsole(title: string): () => void {
  execFileSync('reg', ['add', `HKCU\\Console\\${title}`, '/v', 'CodePage', '/t', 'REG_DWORD', '/d', '437', '/f'])
  return () => { try { execFileSync('reg', ['delete', `HKCU\\Console\\${title}`, '/f']) } catch { /* already gone */ } }
}

describe.runIf(process.platform === 'win32')('on Windows', () => {
  it('starts the server with the password, data folder and memory intact', async () => {
    const base = join(mkdtempSync(join(tmpdir(), 'pzm-')), TRICKY)
    const serverDir = join(base, 'server')
    const cacheDir = join(base, 'Zomboid ^data')
    mkdirSync(serverDir, { recursive: true })
    mkdirSync(cacheDir, { recursive: true })
    // stands in for java: writes down exactly what it was started with
    writeFileSync(join(serverDir, 'record.js'),
      "require('fs').writeFileSync(require('path').join(__dirname, 'argv.json'), JSON.stringify(process.argv.slice(2)))")
    writeFileSync(join(serverDir, 'StartServer64.bat'),
      STOCK_BAT.replace('".\\jre64\\bin\\java.exe"', `"${process.execPath}" record.js`))

    const password = 'p@ss 50%off ^c! &|<>\u0141\u00f3d\u017a\\'
    writeFileSync(join(serverDir, '_pzm_StartServer64_pzmtest.bat'),
      patchStartBat(readFileSync(join(serverDir, 'StartServer64.bat'), 'utf-8'), 2048))
    const launcherPath = join(serverDir, '_pzm_launch_pzmtest.bat')
    writeFileSync(launcherPath, launcherScript({
      serverName: 'pzmtest', serverDir, startBat: '_pzm_StartServer64_pzmtest.bat', adminPassword: password, cacheDir,
    }))

    const restore = legacyConsole('PZ Server - pzmtest')
    try {
      const cmd = serverWindowCommand('PZ Server - pzmtest', serverDir, launcherPath)
      spawn('cmd.exe', [cmd.args], {
        cwd: serverDir, env: { ...process.env, ...cmd.env }, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
      }).unref()

      const argvPath = join(serverDir, 'argv.json')
      expect(await waitFor(() => existsSync(argvPath))).toBe(true)
      const argv: string[] = JSON.parse(readFileSync(argvPath, 'utf-8'))
      expect(argv).toContain('-Xms2048m')
      expect(argv.slice(argv.indexOf('-servername'))).toEqual([
        '-servername', 'pzmtest', `-cachedir=${cacheDir}`, '-adminpassword', password,
      ])
    } finally {
      restore()
    }
  }, 60000)

})
