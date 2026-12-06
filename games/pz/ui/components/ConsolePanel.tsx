import { useState, useEffect, useRef } from 'react'
import { Send, Trash2, ChevronDown, Terminal, Copy, CheckCircle } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import type { ServerProfile } from '../store/useAppStore'
import { pzApi } from '../api'
import { buttonClass } from '../../../../core/ui/ds'

const QUICK_COMMANDS = [
  { label: 'Players', cmd: 'players' },
  { label: 'Save world', cmd: 'save' },
  { label: 'Help', cmd: 'help' },
  { label: 'Helicopter', cmd: 'chopper' },
  { label: 'Thunder', cmd: 'thunder' },
]

function lineColor(line: string): string {
  if (line.startsWith('> ')) return 'text-hub-info'
  if (line.startsWith('[App]')) return 'text-hub-accent'
  if (/\bERROR\b|Exception|\[ERR\]/.test(line)) return 'text-hub-danger'
  if (/\bWARN/.test(line)) return 'text-hub-warn'
  if (/SERVER STARTED/i.test(line)) return 'text-hub-teal'
  return 'text-hub-subtext'
}

export default function ConsolePanel({ profile }: { profile: ServerProfile }) {
  const { serverStatuses, consoleLogs, clearConsoleLogs } = useAppStore()
  const [command, setCommand] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const [copied, setCopied] = useState(false)
  const [history, setHistory] = useState<string[]>([])
  const [historyIdx, setHistoryIdx] = useState(-1)
  const consoleRef = useRef<HTMLDivElement>(null)

  const status = serverStatuses[profile.id] || 'stopped'
  const logs = consoleLogs[profile.id] || []
  const canSend = status === 'running'
  // drawing all 3000 lines at once froze the window for a moment, so only the newest
  // 500 are drawn unless asked
  const [showAll, setShowAll] = useState(false)
  const hidden = showAll ? 0 : Math.max(0, logs.length - 500)

  useEffect(() => {
    if (autoScroll && consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight
  }, [logs, autoScroll])

  const send = async (cmd: string) => {
    if (!cmd.trim()) return
    // the backend echoes the command and its output into the console
    await pzApi.server.sendCommand(profile.id, cmd)
    setHistory(prev => [cmd, ...prev.filter(c => c !== cmd).slice(0, 49)])
    setHistoryIdx(-1)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      const i = Math.min(historyIdx + 1, history.length - 1)
      setHistoryIdx(i)
      setCommand(history[i] || '')
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      const i = Math.max(historyIdx - 1, -1)
      setHistoryIdx(i)
      setCommand(i === -1 ? '' : history[i])
    }
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-2 border-b border-hub-border bg-hub-mantle flex-shrink-0 overflow-x-auto">
        <span className="text-xs text-hub-muted flex-shrink-0">Quick:</span>
        {QUICK_COMMANDS.map(qc => (
          <button key={qc.cmd} onClick={() => send(qc.cmd)} disabled={!canSend} className={`${buttonClass('ghost', 'sm')} flex-shrink-0`}>
            {qc.label}
          </button>
        ))}
        <div className="flex-1" />
        <button
          onClick={() => setAutoScroll(!autoScroll)}
          className={`${buttonClass('ghost', 'sm')} flex-shrink-0 ${autoScroll ? 'text-hub-accent' : 'text-hub-muted'}`}
          title="Toggle auto-scroll"
        >
          <ChevronDown size={12} /> Auto-scroll
        </button>
        <button
          onClick={() => { navigator.clipboard.writeText(logs.join('\n')); setCopied(true); setTimeout(() => setCopied(false), 2000) }}
          className={`${buttonClass('ghost', 'sm')} flex-shrink-0`} title="Copy everything (handy for asking for help)"
        >
          {copied ? <CheckCircle size={12} className="text-hub-accent" /> : <Copy size={12} />}
        </button>
        <button onClick={() => clearConsoleLogs(profile.id)} className={`${buttonClass('ghost', 'sm')} flex-shrink-0`} title="Clear">
          <Trash2 size={12} />
        </button>
      </div>

      <div
        ref={consoleRef}
        tabIndex={0}
        role="region"
        aria-label="Server console"
        className="flex-1 overflow-y-auto p-4 bg-hub-mantle console-output select-text"
        onScroll={(e) => {
          const el = e.currentTarget
          setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < 50)
        }}
      >
        {logs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-32 gap-2">
            <Terminal size={28} className="text-hub-muted" />
            <p className="text-hub-muted text-sm">
              {status === 'stopped' ? 'Start the server to see what it is doing here.' : 'Waiting for server output...'}
            </p>
          </div>
        ) : (
          <>
            {hidden > 0 && (
              <button onClick={() => setShowAll(true)} className="text-xs text-hub-muted hover:text-hub-text underline mb-2">
                Show {hidden} earlier lines
              </button>
            )}
            {logs.slice(hidden).map((line, i) => (
              <div key={hidden + i} className={`leading-relaxed whitespace-pre-wrap break-all ${lineColor(line)}`}>{line || ' '}</div>
            ))}
          </>
        )}
      </div>

      <div className="flex-shrink-0 border-t border-hub-border bg-hub-mantle p-3">
        <form onSubmit={e => { e.preventDefault(); send(command.trim()); setCommand('') }} className="flex gap-2">
          <span className="flex items-center text-hub-accent font-mono text-sm mr-1">{'>'}</span>
          <input
            type="text"
            aria-label="Server command"
            value={command}
            onChange={e => setCommand(e.target.value)}
            onKeyDown={onKeyDown}
            className="input flex-1 font-mono text-sm"
            placeholder={canSend ? 'Type a server command... (↑↓ for history)' : status === 'starting' ? 'Wait for the server to finish starting...' : 'Server is not running'}
            disabled={!canSend}
          />
          <button type="submit" disabled={!canSend || !command.trim()} className={buttonClass('primary', 'md')} aria-label="Send"><Send size={14} /></button>
        </form>
        <p className="text-xs text-hub-muted mt-1 ml-5">
          Handy: <code>setaccesslevel &lt;name&gt; admin</code> · <code>kickuser &lt;name&gt;</code> · <code>banuser &lt;name&gt;</code> · <code>servermsg "hi"</code>
        </p>
      </div>
    </div>
  )
}
