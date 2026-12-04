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
    // PowerShell 5.1 writes redirected output in the OEM code page: a path with letters outside
    // it (C:\Users\José\..., Cyrillic, CJK) would come back garbled and never match. UTF-8 out
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; (Get-Process -Id ${pid} -ErrorAction SilentlyContinue).Path`],
      { windowsHide: true, timeout: 15_000, encoding: 'utf8' }, (err, stdout) => resolve(err ? null : String(stdout).replace(/^\uFEFF/, '').trim() || null))
  })
}
