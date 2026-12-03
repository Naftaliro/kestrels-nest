// The program a running PID belongs to, so a server left running from before is only picked
// up again when its PID still is that server (PIDs get reused). Linux reads /proc, Windows
// asks PowerShell (about half a second, only done when the app starts).

import { execFile } from 'child_process'
import { readlinkSync } from 'fs'

export function processPath(pid: number, os: NodeJS.Platform = process.platform): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 0) return Promise.resolve(null)
  if (os !== 'win32') {
    try { return Promise.resolve(readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '')) } catch { return Promise.resolve(null) }
  }
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).Path`],
      { windowsHide: true, timeout: 15_000 }, (err, stdout) => resolve(err ? null : String(stdout).trim() || null))
  })
}
