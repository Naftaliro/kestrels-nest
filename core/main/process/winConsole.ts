// Windows: servers that save on Ctrl+C (Valheim and most Unity servers) and nothing else.
// Node can't send a Ctrl+C to another process, and a Ctrl+C only reaches the processes that
// share one console, so this does it the way Windows wants, with a tiny PowerShell helper
// (no native module, nothing to install):
//
//   start   the helper clears the "ignore Ctrl+C" flag it inherited from the app (a process
//           started from a background job or a launcher with CREATE_NEW_PROCESS_GROUP has
//           it set, and the server would inherit it and never see the Ctrl+C), then starts
//           the server with CreateProcess + CREATE_NO_WINDOW: a console of its own that has
//           no window, no handles inherited from the app. It prints the server's PID and
//           exits. The server isn't the app's child after that, so it is not in the job
//           object Node puts children in (which kills them when the app exits): the user can
//           choose to keep it running when the app closes.
//   stop    the helper leaves its own console, attaches to the server's, sets "ignore
//           Ctrl+C" for itself, and sends CTRL_C_EVENT to everything on that console (only
//           the server). Before that it checks the PID still belongs to the program the app
//           started, so a reused PID never gets a Ctrl+C.
//
// Verified with the real Valheim dedicated server (docs/VALHEIM.md section 2.4): the save
// runs and the process exits about 3 s after the Ctrl+C. No Electron in here.

import { execFile } from 'child_process'
import { win32 } from 'path'

// ── Command lines ─────────────────────────────────────────────────────────────

// One argument the way the Microsoft C runtime (and every Unity, .NET and C++ program)
// reads it back: quotes around anything with a space, tab or quote; backslashes doubled only
// where they come right before a quote
export function windowsArg(arg: string): string {
  if (arg !== '' && !/[\s"]/.test(arg)) return arg
  let out = '"'
  let slashes = 0
  for (const ch of arg) {
    if (ch === '\\') { slashes++; continue }
    if (ch === '"') { out += '\\'.repeat(slashes * 2 + 1) + '"'; slashes = 0; continue }
    out += '\\'.repeat(slashes) + ch
    slashes = 0
  }
  return out + '\\'.repeat(slashes * 2) + '"'
}

export function windowsCommandLine(exe: string, args: string[]): string {
  // the program itself is always quoted (spaces in "Valheim dedicated server")
  return [`"${exe}"`, ...args.map(windowsArg)].join(' ')
}

// ── The PowerShell helper ─────────────────────────────────────────────────────

// The Win32 calls, compiled by PowerShell's Add-Type (about a second, once per helper run)
const NATIVE = `
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class GhConsole {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX; public int dwY; public int dwXSize; public int dwYSize; public int dwXCountChars;
    public int dwYCountChars; public int dwFillAttribute; public int dwFlags; public short wShowWindow;
    public short cbReserved2; public IntPtr lpReserved2; public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId; }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetConsoleCtrlHandler(IntPtr h, bool add);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GenerateConsoleCtrlEvent(uint ev, uint group);
  public static int Start(string exe, string cmd, string cwd) {
    SetConsoleCtrlHandler(IntPtr.Zero, false);
    STARTUPINFO si = new STARTUPINFO();
    si.cb = Marshal.SizeOf(si);
    si.dwFlags = 1; si.wShowWindow = 0;
    PROCESS_INFORMATION pi;
    // CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT, no inherited handles
    if (!CreateProcessW(exe, new StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, false, 0x08000000 | 0x00000400, IntPtr.Zero, cwd, ref si, out pi)) return -Marshal.GetLastWin32Error();
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
    return pi.dwProcessId;
  }
  public static string CtrlC(uint pid) {
    FreeConsole();
    if (!AttachConsole(pid)) return "ATTACH " + Marshal.GetLastWin32Error();
    SetConsoleCtrlHandler(IntPtr.Zero, true);
    bool sent = GenerateConsoleCtrlEvent(0, 0);
    int err = Marshal.GetLastWin32Error();
    FreeConsole();
    return sent ? "SENT" : "GENERATE " + err;
  }
}
`

const psString = (s: string) => `'${s.replace(/'/g, "''")}'`
// strings reach the script as base64 so no character in a path or argument can break out
const b64 = (s: string) => Buffer.from(s, 'utf-8').toString('base64')
const decoded = (s: string) => `([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(s)}')))`

const HEADER = `$ErrorActionPreference = 'Stop'; try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }; Add-Type -TypeDefinition ${psString(NATIVE)} -Language CSharp;`

export function ownConsoleStartScript(exe: string, args: string[], cwd: string): string {
  return `${HEADER} $r = [GhConsole]::Start(${decoded(exe)}, ${decoded(windowsCommandLine(exe, args))}, ${decoded(cwd)}); if ($r -le 0) { Write-Output ('FAILED ' + (-$r)); exit 3 }; Write-Output ('PID ' + $r)`
}

// expectedExe: the program the app started at that PID; anything else there gets nothing
export function ctrlCScript(pid: number, expectedExe?: string): string {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('bad pid')
  const check = expectedExe
    ? `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if (-not $p) { Write-Output 'GONE'; exit 4 }; if ($p.Path -and ($p.Path.ToLowerInvariant() -ne ${decoded(win32.resolve(expectedExe))}.ToLowerInvariant())) { Write-Output 'NOT OURS'; exit 5 };`
    : ''
  return `${HEADER} ${check} $r = [GhConsole]::CtrlC(${pid}); Write-Output $r; if ($r -ne 'SENT') { exit 6 }`
}

// powershell -EncodedCommand takes UTF-16LE base64 (no execution policy applies to it)
export function encodedCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

export function psArgs(script: string): string[] {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand(script)]
}

// What the helper printed: the PID it started, or why it couldn't
export function parseStartOutput(stdout: string): { pid: number } | { error: string } {
  const m = stdout.match(/^PID (\d+)\s*$/m)
  if (m) return { pid: Number(m[1]) }
  const f = stdout.match(/^FAILED (\d+)/m)
  if (f) return { error: f[1] === '2' ? "The server's program isn't there." : f[1] === '5' ? 'Windows refused to start it (access denied).' : `Windows couldn't start it (error ${f[1]}).` }
  return { error: 'The start helper gave no answer.' }
}

export type CtrlCResult = 'sent' | 'gone' | 'not-ours' | 'failed'

export function parseCtrlCOutput(stdout: string): CtrlCResult {
  if (/^SENT\s*$/m.test(stdout)) return 'sent'
  if (/^GONE\s*$/m.test(stdout)) return 'gone'
  if (/^NOT OURS\s*$/m.test(stdout)) return 'not-ours'
  return 'failed'
}

// ── Running it ────────────────────────────────────────────────────────────────

export type PsRunner = (args: string[], env: NodeJS.ProcessEnv) => Promise<{ code: number | null; stdout: string }>

export const runPowerShell: PsRunner = (args, env) => new Promise((resolve) => {
  execFile('powershell.exe', args, { windowsHide: true, timeout: 60_000, env, maxBuffer: 1024 * 1024 }, (err, stdout) => {
    const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0
    resolve({ code, stdout: String(stdout || '') })
  })
})

// Starts exe in a console of its own with this environment. Returns the server's PID
export async function startWithOwnConsole(
  spec: { exe: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }, run: PsRunner = runPowerShell,
): Promise<number> {
  const r = await run(psArgs(ownConsoleStartScript(spec.exe, spec.args, spec.cwd)), spec.env)
  const out = parseStartOutput(r.stdout)
  if ('error' in out) throw new Error(out.error)
  return out.pid
}

export async function sendCtrlC(pid: number, expectedExe?: string, run: PsRunner = runPowerShell): Promise<CtrlCResult> {
  const r = await run(psArgs(ctrlCScript(pid, expectedExe)), process.env)
  return parseCtrlCOutput(r.stdout)
}
