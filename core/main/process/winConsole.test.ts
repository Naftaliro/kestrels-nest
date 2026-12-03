import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  windowsArg, windowsCommandLine, ownConsoleStartScript, ctrlCScript, parseStartOutput, parseCtrlCOutput,
  startWithOwnConsole, sendCtrlC, encodedCommand,
} from './winConsole'

describe('Windows command lines', () => {
  it('quotes like the C runtime reads them back', () => {
    expect(windowsArg('plain')).toBe('plain')
    expect(windowsArg('')).toBe('""')
    expect(windowsArg('two words')).toBe('"two words"')
    expect(windowsArg('say "hi"')).toBe('"say \\"hi\\""')
    // backslashes are only doubled before a quote (and before the closing quote)
    expect(windowsArg('C:\\Some Folder\\')).toBe('"C:\\Some Folder\\\\"')
    expect(windowsArg('a\\\\b c')).toBe('"a\\\\b c"')
    expect(windowsArg('x\\"y')).toBe('"x\\\\\\"y"')
    expect(windowsArg('C:\\no\\spaces')).toBe('C:\\no\\spaces')
  })

  it('quotes the program and keeps every argument whole', () => {
    expect(windowsCommandLine('C:\\Valheim dedicated server\\valheim_server.exe', ['-name', 'My server', '-public', '0']))
      .toBe('"C:\\Valheim dedicated server\\valheim_server.exe" -name "My server" -public 0')
  })
})

describe('the PowerShell helper scripts', () => {
  it('carries paths and arguments as base64, never inside the script text', () => {
    const s = ownConsoleStartScript("C:\\it's\\server.exe", ['-password', "a'b\"c$(calc)"], 'C:\\it\'s')
    expect(s).not.toContain('calc')
    expect(s).not.toContain("it's\\server")
    expect(s).toContain('[GhConsole]::Start(')
    expect(s).toContain('CreateProcessW')
  })

  it('checks the PID is still the program the app started before a Ctrl+C', () => {
    expect(ctrlCScript(1234, 'C:\\srv\\valheim_server.exe')).toContain('Get-Process -Id 1234')
    expect(ctrlCScript(1234)).not.toContain('Get-Process')
    expect(() => ctrlCScript(0)).toThrow()
    expect(() => ctrlCScript(1.5)).toThrow()
  })

  it('reads what the helper printed', () => {
    expect(parseStartOutput('PID 4242\r\n')).toEqual({ pid: 4242 })
    expect(parseStartOutput('FAILED 2\r\n')).toEqual({ error: "The server's program isn't there." })
    expect('error' in parseStartOutput('')).toBe(true)
    expect(parseCtrlCOutput('SENT\r\n')).toBe('sent')
    expect(parseCtrlCOutput('GONE')).toBe('gone')
    expect(parseCtrlCOutput('NOT OURS')).toBe('not-ours')
    expect(parseCtrlCOutput('ATTACH 6')).toBe('failed')
  })

  it('encodes for -EncodedCommand as UTF-16LE base64', () => {
    expect(Buffer.from(encodedCommand('Write-Output ä'), 'base64').toString('utf16le')).toBe('Write-Output ä')
  })
})

// The real thing: node stands in for a server that saves on Ctrl+C
describe.skipIf(process.platform !== 'win32')('Ctrl+C to a server in its own console (Windows)', () => {
  it('starts it in its own hidden console and it gets the Ctrl+C', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-ctrlc-'))
    const out = join(dir, 'state.txt')
    const script = join(dir, 'server.js')
    writeFileSync(script, `
      const fs = require('fs')
      fs.writeFileSync(${JSON.stringify(out)}, 'started ' + (process.env.GH_TEST_VALUE || ''))
      process.on('SIGINT', () => { fs.writeFileSync(${JSON.stringify(out)}, 'saved on ctrl-c'); process.exit(0) })
      setInterval(() => {}, 1000)
    `)
    const pid = await startWithOwnConsole({ exe: process.execPath, args: [script], cwd: dir, env: { ...process.env, GH_TEST_VALUE: 'env ok' } })
    try {
      const until = async (check: () => boolean, ms: number) => {
        const end = Date.now() + ms
        while (!check() && Date.now() < end) await new Promise(r => setTimeout(r, 100))
      }
      await until(() => existsSync(out), 10_000)
      expect(readFileSync(out, 'utf-8')).toBe('started env ok')
      // a PID that isn't the program it should be gets nothing
      expect(await sendCtrlC(pid, 'C:\\Windows\\notepad.exe')).toBe('not-ours')
      expect(await sendCtrlC(pid, process.execPath)).toBe('sent')
      await until(() => readFileSync(out, 'utf-8') === 'saved on ctrl-c', 10_000)
      expect(readFileSync(out, 'utf-8')).toBe('saved on ctrl-c')
      await until(() => { try { process.kill(pid, 0); return false } catch { return true } }, 10_000)
      expect(() => process.kill(pid, 0)).toThrow()
    } finally {
      try { process.kill(pid) } catch { /* already gone */ }
    }
  }, 60_000)
})
