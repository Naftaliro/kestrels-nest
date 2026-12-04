// How did WorldBox's last session end? Unity writes a "Memory Statistics:" block into Player.log as
// the game shuts down normally. A log that just stops means the game froze and was closed, crashed,
// or was killed. On Windows the event log says which: an "Application Hang" event when Windows
// closed a game that stopped responding, "Application Error" when it crashed.

/** Unity's shutdown block; only a normal exit writes it */
export const CLEAN_EXIT_MARKER = 'Memory Statistics:'

/** The shutdown block is a few hundred lines; look a bit further back than that */
const MARKER_WINDOW = 1500

export function logEndedCleanly(lines: string[]): boolean {
  const from = Math.max(0, lines.length - MARKER_WINDOW)
  for (let i = lines.length - 1; i >= from; i--) if (lines[i].startsWith(CLEAN_EXIT_MARKER)) return true
  return false
}

export type AppEventKind = 'hang' | 'crash'
export interface AppEvent { kind: AppEventKind; time: number }

/**
 * Windows PowerShell script listing worldbox.exe hang/crash events from the last `hours` hours as
 * JSON [{t: unix ms, k: 'hang' | 'crash'}]. Matches the program name in the event's first
 * property, which is the same in every Windows language (the message text isn't). Constant text
 * apart from a whole number, so nothing from outside can end up in it.
 */
export function appEventsScript(hours: number): string {
  const h = Math.max(1, Math.min(24 * 14, Math.floor(Number.isFinite(hours) ? hours : 48)))
  return [
    "$ErrorActionPreference = 'Stop';",
    'try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { };',
    `$since = (Get-Date).AddHours(-${h});`,
    '$out = @();',
    "try { $ev = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = @('Application Hang', 'Application Error'); StartTime = $since } -ErrorAction Stop } catch { $ev = @() };",
    'foreach ($e in $ev) {',
    "  $app = ''; try { $app = [string]$e.Properties[0].Value } catch { };",
    "  if ($app -ieq 'worldbox.exe') {",
    "    $k = if ($e.ProviderName -eq 'Application Hang') { 'hang' } else { 'crash' };",
    '    $out += [pscustomobject]@{ t = [int64](($e.TimeCreated.ToUniversalTime() - [datetime]\'1970-01-01\').TotalMilliseconds); k = $k }',
    '  }',
    '};',
    'ConvertTo-Json -InputObject @($out) -Compress',
  ].join(' ')
}

/** The script's output, checked. Anything malformed is dropped. */
export function parseAppEvents(json: unknown): AppEvent[] {
  const list = Array.isArray(json) ? json : json && typeof json === 'object' ? [json] : []
  const out: AppEvent[] = []
  for (const x of list) {
    const r = (x ?? {}) as Record<string, unknown>
    if ((r.k === 'hang' || r.k === 'crash') && typeof r.t === 'number' && Number.isFinite(r.t) && r.t > 0) out.push({ kind: r.k, time: r.t })
  }
  return out.sort((a, b) => a.time - b.time)
}

export interface SessionEnd {
  /** froze: Windows closed it for not responding; crashed: it crashed; closed: it stopped without a normal exit and Windows didn't say why */
  kind: 'froze' | 'crashed' | 'closed'
  /** When it happened (the Windows event), or the log's last write when Windows didn't say */
  at: number
  /** The log's last write: roughly when the game stopped doing anything */
  logEndedAt?: number
}

/**
 * The last session's ending, if it wasn't a normal exit. Null while the game runs (the session isn't
 * over), when the log is too short to tell, or when it shut down normally.
 */
export function lastSessionEnd(o: { endedCleanly: boolean; totalLines: number; logModifiedAt?: number; gameRunning: boolean; events: AppEvent[] }): SessionEnd | null {
  if (o.gameRunning || o.totalLines < 20 || o.endedCleanly) return null
  const ended = o.logModifiedAt
  // Windows records a hang when the frozen game is finally closed, which can be hours after the
  // log's last line; anything from just before the last line on belongs to this session
  const ev = ended === undefined ? o.events[o.events.length - 1] : o.events.find(e => e.time >= ended - 2 * 60_000 && e.time <= ended + 24 * 3_600_000)
  if (ev) return { kind: ev.kind === 'hang' ? 'froze' : 'crashed', at: ev.time, ...(ended !== undefined ? { logEndedAt: ended } : {}) }
  if (ended === undefined) return null
  return { kind: 'closed', at: ended, logEndedAt: ended }
}

/** "WorldBox stopped responding at 7:10 AM and was closed." */
export function describeSessionEnd(s: SessionEnd, fmt: (ms: number) => string): string {
  const quietFor = s.logEndedAt !== undefined && s.at - s.logEndedAt > 10 * 60_000
  switch (s.kind) {
    case 'froze': return `WorldBox stopped responding and was closed at ${fmt(s.at)}.${quietFor ? ` Its log stopped at ${fmt(s.logEndedAt!)}, so it was probably frozen from then on.` : ''}`
    case 'crashed': return `WorldBox crashed at ${fmt(s.at)}.`
    case 'closed': return `WorldBox's last session ended at ${fmt(s.at)} without closing normally (it crashed, froze and was ended, or the PC shut down).`
  }
}
