import { useEffect, useState } from 'react'
import {
  Gamepad2, FolderOpen, Search, CheckCircle, AlertTriangle, Loader, Play as PlayIcon, Download, Trash2,
  FileUp, Wrench, Info, ChevronDown, ChevronRight, Copy, RefreshCw, User,
} from 'lucide-react'
import { accountProblem, suggestPassword } from '../../shared/serverPack'
import { osPath } from '../lib/platform'
import { playerVersionCheck, type ClientGame } from '../../shared/gameVersion'
import { pzApi } from '../api'
import { Button, Card, EmptyState, Details, IconButton, buttonClass } from '../../../../core/ui/ds'

// Play mode: join a friend's server with the same mods. The host sends a server pack
// (made in their Mods tab), this page compares it with this PC, installs the host's
// fix mods and starts the game.
export default function Play({ onPasteCode }: { onPasteCode?: () => void } = {}) {
  const [servers, setServers] = useState<PlayServer[]>([])
  const [gameDir, setGameDir] = useState<string | undefined>()
  const [game, setGame] = useState<ClientGame | null>(null)
  const [loading, setLoading] = useState(true)
  const [searching, setSearching] = useState(false)
  const [found, setFound] = useState<string[] | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const refresh = async () => {
    const r = await pzApi.client.listServers()
    if (r.success) { setServers(r.servers || []); setGameDir(r.gameDir); setGame(r.game || null) }
    else setMsg({ tone: 'error', text: r.message || "Couldn't read your servers." })
    setLoading(false)
  }
  useEffect(() => { void refresh() }, [])

  const useDir = async (dir: string) => {
    const r = await pzApi.client.useGameDir(dir)
    if (r.success) { setFound(null); setMsg(null); await refresh() }
    else setMsg({ tone: 'error', text: r.message || "That folder didn't work." })
  }

  const pickFolder = async () => {
    const dir = await pzApi.dialog.openFolder()
    if (dir) await useDir(dir)
  }

  const findIt = async () => {
    setSearching(true)
    const r = await pzApi.client.searchDrives()
    setSearching(false)
    const hits = r.found || []
    if (hits.length === 1) await useDir(hits[0])
    else setFound(hits)
  }

  const openPack = async () => {
    setMsg(null)
    const r = await pzApi.client.openPack()
    if (!r.success) setMsg({ tone: 'error', text: r.message || "Couldn't open that pack." })
    else if (!r.cancelled) { setMsg({ tone: 'ok', text: 'Server added.' }); await refresh() }
  }

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-end gap-3 flex-wrap">
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-semibold text-hub-text">Play</h1>
            <p className="text-sm text-hub-subtext mt-1">Join a friend's server with exactly the mods and fixes they use.</p>
          </div>
          {servers.length > 0 && onPasteCode && <Button variant="primary" data-spotlight="join-code" onClick={onPasteCode}>Paste a code</Button>}
          {servers.length > 0 && <Button icon={<FileUp size={16} />} onClick={openPack}>Open a server pack</Button>}
        </div>

        {/* friends' servers first: it's what this page is for */}
        {msg && <p className={`text-sm ${msg.tone === 'ok' ? 'text-hub-success' : 'text-hub-danger'}`} role="status">{msg.text}</p>}
        {!loading && servers.length === 0 && (
          <div className="bg-hub-card border border-hub-border rounded-xl">
            <EmptyState compact icon={<Gamepad2 size={24} />} title="No friends' servers yet"
              body={<>Ask whoever hosts for their code (they make it with Share on this game's page) and paste it here. Got a server pack file from them instead? Open that.</>}
              action={onPasteCode ? { label: 'Paste a code', onClick: onPasteCode, spotlight: 'join-code' } : undefined}
              secondary={{ label: 'Open a server pack', icon: <FileUp size={16} />, onClick: openPack }} />
          </div>
        )}
        {servers.map(s => <ServerCard key={s.id} server={s} gameFound={!!gameDir} game={game} onChange={refresh} />)}

        {/* the game itself */}
        <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-hub-text">Your game</h3>
          {loading ? (
            <p className="text-sm text-hub-muted flex items-center gap-2"><Loader size={14} className="animate-spin" /> Looking for Project Zomboid...</p>
          ) : gameDir ? (
            <>
              <p className="text-sm text-hub-success flex items-center gap-2"><CheckCircle size={16} aria-hidden /> Found Project Zomboid on this computer.</p>
              {game && (
                <p className="text-xs text-hub-subtext">
                  Game version: {game.branch === 'public' ? 'the normal one, not a beta' : <>the "{game.branch}" beta</>}
                  {game.pendingBranch && <span className="text-hub-warn"> (Steam is switching it to {game.pendingBranch === 'public' ? 'the normal one' : `"${game.pendingBranch}"`}, let it finish downloading)</span>}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-hub-warn flex items-center gap-2"><AlertTriangle size={14} /> Couldn't find Project Zomboid through Steam.</p>
          )}
          {/* found: the folder and "wrong one?" go behind a disclosure; not found: the buttons are the point */}
          {(() => {
            const buttons = (
              <div className="flex gap-2 flex-wrap">
                <Button size="sm" variant={gameDir ? 'secondary' : 'primary'} loading={searching} icon={<Search size={14} />} onClick={findIt}>Find it on my drives</Button>
                <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={pickFolder}>Pick the folder myself</Button>
              </div>
            )
            const note = <p className="text-xs text-hub-muted mt-2">"Find it" only looks in the usual Steam folders on each drive, nothing else on your PC.</p>
            return gameDir && !loading
              ? <Details label="Wrong folder?"><p className="font-mono select-text break-all mb-2">{gameDir}</p>{buttons}{note}</Details>
              : <>{buttons}{note}</>
          })()}
          {found && (
            found.length === 0 ? (
              <p className="text-xs text-hub-muted">Not in the usual Steam folders on any drive. Use "Pick the folder myself" and choose the ProjectZomboid folder.</p>
            ) : (
              <div className="space-y-1">
                <p className="text-xs text-hub-subtext">Found more than one, which one do you play?</p>
                {found.map(d => (
                  <button key={d} onClick={() => useDir(d)} className="block w-full text-left text-xs text-hub-text hover:text-hub-accent truncate">{d}</button>
                ))}
              </div>
            )
          )}
        </div>

        <p className="text-xs text-hub-muted flex items-start gap-1.5">
          <Info size={14} className="flex-shrink-0" aria-hidden />
          Only use codes and server packs from people you trust: a pack's fix mods run in your game like any other mod.
        </p>
      </div>
    </div>
  )
}

function ServerCard({ server, gameFound, game, onChange }: { server: PlayServer; gameFound: boolean; game: ClientGame | null; onChange: () => void }) {
  const { pack, check } = server
  // same Steam branch as the host? Only Steam can switch it, the card says how
  const version = playerVersionCheck(pack.server.game, gameFound ? game : null)
  const hostVersion = pack.server.game?.version || (pack.server.game?.branch && pack.server.game.branch !== 'public' ? pack.server.game.branch : '')
  const [stepsCopied, setStepsCopied] = useState(false)
  const [busy, setBusy] = useState<'' | 'install' | 'launch'>('')
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const needFixes = check.localMods.filter(m => m.status !== 'ok')
  const address = pack.server.address ? `${pack.server.address}:${pack.server.port}` : ''
  const account = server.account
  const [editing, setEditing] = useState(!account)
  const [username, setUsername] = useState(account?.username || '')
  const [password, setPassword] = useState(account?.password || suggestPassword())
  const [showLogin, setShowLogin] = useState(false)

  const saveAccount = async () => {
    const problem = accountProblem({ username, password })
    if (problem) { setNote({ tone: 'error', text: problem }); return }
    const r = await pzApi.client.setAccount(server.id, { username, password })
    if (!r.success) { setNote({ tone: 'error', text: r.message || "Couldn't save that." }); return }
    setNote(null)
    setEditing(false)
    onChange()
  }

  const install = async () => {
    setBusy('install')
    const r = await pzApi.client.installFixes(server.id)
    setBusy('')
    if (!r.success) { setNote({ tone: 'error', text: r.message || "Couldn't install the fixes." }); return }
    setNote({
      tone: 'ok',
      text: `Installed ${r.installed?.length || 0} fix${r.installed?.length === 1 ? '' : 'es'}.`
        + (r.backedUp?.length ? ` Your old copy was moved to ${osPath('Zomboid', 'pzm-mod-backups')}, just in case.` : ''),
    })
    onChange()
  }

  const launch = async (join: boolean) => {
    setBusy('launch')
    // the game's login box can't be filled in from outside, so the password goes on the
    // clipboard and the card shows exactly what to type
    if (join && account) await navigator.clipboard.writeText(account.password).catch(() => undefined)
    const r = await pzApi.client.launch(server.id, join)
    setBusy('')
    if (!r.success) setNote({ tone: 'error', text: r.message || "Couldn't start the game." })
    else if (join) { setNote(null); setShowLogin(true) }
    else setNote({ tone: 'ok', text: 'Starting the game...' })
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-hub-text">{pack.server.name}</div>
          <div className="text-xs text-hub-muted flex items-center gap-2 mt-0.5 flex-wrap">
            {address ? (
              <button
                onClick={async () => { await navigator.clipboard.writeText(address); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
                className="flex items-center gap-1 hover:text-hub-text" title="Copy address"
              >
                {address} <Copy size={12} aria-hidden /> {copied && <span className="text-hub-success">copied</span>}
              </button>
            ) : <span>No address in the pack, ask the host for it</span>}
            <span>· {hostVersion ? `game ${hostVersion}` : pack.server.build.toUpperCase()}{pack.server.game?.branch && pack.server.game.branch !== 'public' ? ` (${pack.server.game.branch} branch)` : ''}</span>
            <span>· {pack.workshopItems.length} Workshop mods, {pack.localMods.length} fix{pack.localMods.length === 1 ? '' : 'es'}</span>
            {pack.server.password && <span>· password saved</span>}
          </div>
        </div>
        <IconButton size="sm" label="Remove from my list" icon={<Trash2 size={16} />} className="text-hub-danger hover:text-hub-danger"
          onClick={async () => { await pzApi.client.removeServer(server.id); onChange() }} />
      </div>

      {version.kind === 'switch' && (
        <div className="text-sm bg-hub-warn/10 border border-hub-warn/30 rounded-md px-3 py-2 space-y-1.5">
          <p className="text-hub-text flex items-start gap-2">
            <AlertTriangle size={14} className="text-hub-warn flex-shrink-0 mt-0.5" />
            <span>
              This server runs {version.branch === 'public' ? 'the normal version of the game' : hostVersion && hostVersion !== version.branch ? <>game {hostVersion} (the "{version.branch}" version)</> : <>game {version.branch}</>},
              and your game is on {game?.branch === 'public' ? 'the normal version' : `"${game?.branch}"`}. You can't join until they match.
            </span>
          </p>
          <div className="flex items-start gap-2 bg-hub-mantle border border-hub-border rounded-md px-3 py-1.5">
            <span className="text-xs text-hub-text flex-1 select-text">{version.steps} Steam then downloads it.</span>
            <button
              onClick={async () => { await navigator.clipboard.writeText(version.steps); setStepsCopied(true); setTimeout(() => setStepsCopied(false), 1500) }}
              className="text-hub-muted hover:text-hub-text flex-shrink-0" title="Copy"
            >
              {stepsCopied ? <CheckCircle size={12} className="text-hub-success" /> : <Copy size={12} />}
            </button>
          </div>
        </div>
      )}
      {version.kind === 'downloading' && (
        <p className="text-xs text-hub-warn flex items-center gap-1.5"><Download size={12} /> Steam is getting the "{version.branch}" version this server runs. Let it finish downloading, then you can join.</p>
      )}

      {needFixes.length > 0 ? (
        <div className="flex items-center gap-3 text-sm bg-hub-warn/10 border border-hub-warn/30 rounded-md px-3 py-2">
          <Wrench size={14} className="text-hub-warn flex-shrink-0" />
          <span className="flex-1 text-hub-text">
            {needFixes.length === 1 ? 'One fix from the host needs' : `${needFixes.length} fixes from the host need`} installing
            {needFixes.some(m => m.status === 'different') ? ' (you have an older or different copy)' : ''}.
          </span>
          <button onClick={install} disabled={!!busy} className={buttonClass('primary', 'sm')}>
            {busy === 'install' ? <Loader size={12} className="animate-spin" /> : <Download size={12} />} Install
          </button>
        </div>
      ) : (
        <p className="text-sm text-hub-success flex items-center gap-1.5"><CheckCircle size={16} aria-hidden /> Your mods match this server.</p>
      )}

      {check.toDownload.length > 0 && (
        <p className="text-xs text-hub-muted">
          {check.toDownload.length} Workshop mod{check.toDownload.length === 1 ? '' : 's'} get downloaded the first time you join: the game lists them and its <b>Install</b> button subscribes your Steam account to them. That can take a few minutes.
        </p>
      )}

      {/* your account on this server */}
      {editing ? (
        <div className="bg-hub-mantle border border-hub-border rounded-md p-3 space-y-2">
          <div className="text-sm text-hub-text font-medium">Your account on this server</div>
          <p className="text-xs text-hub-subtext">
            Pick a name for yourself. You don't need to sign up anywhere: the first time you join, typing a new name
            and password into the game's login box creates your account on the server.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-sm font-medium text-hub-subtext mb-1.5">Username</label>
              <input value={username} onChange={e => setUsername(e.target.value)} className="input text-sm" placeholder="What others see" autoFocus={!account} />
            </div>
            <div>
              <label className="block text-sm font-medium text-hub-subtext mb-1.5">Password</label>
              <div className="flex gap-1">
                <input value={password} onChange={e => setPassword(e.target.value)} className="input text-sm font-mono" />
                <button onClick={() => setPassword(suggestPassword())} className={`${buttonClass('ghost', 'sm')} w-8 !px-0`} title="Make a new one"><RefreshCw size={12} /></button>
              </div>
            </div>
          </div>
          <p className="text-xs text-hub-muted">Don't reuse an important password (the game says the same). This app keeps a copy on your PC so you don't have to remember it.</p>
          <div className="flex gap-2">
            <button onClick={saveAccount} className={buttonClass('primary', 'sm')}>Save</button>
            {account && <button onClick={() => setEditing(false)} className={buttonClass('ghost', 'sm')}>Cancel</button>}
          </div>
        </div>
      ) : account && (
        <div className="text-xs text-hub-subtext flex items-center gap-2">
          <User size={12} /> You join as <b className="text-hub-text">{account.username}</b>
          <button onClick={() => setEditing(true)} className="underline text-hub-muted hover:text-hub-text">change</button>
        </div>
      )}

      {showLogin && account && (
        <div className="bg-hub-accent/10 border border-hub-accent/30 rounded-md p-3 space-y-1.5 text-sm">
          <div className="text-hub-text font-medium">The game is starting. If Steam asks how to start it, pick <b>Play</b>. When the game asks you to log in, type:</div>
          <div className="grid grid-cols-[auto_1fr_auto] gap-x-3 gap-y-1 items-center">
            <span className="text-hub-muted text-xs">Account Username</span>
            <b className="text-hub-text font-mono">{account.username}</b>
            <CopyButton text={account.username} />
            <span className="text-hub-muted text-xs">Account Password</span>
            <span className="text-hub-text font-mono">{account.password}</span>
            <CopyButton text={account.password} />
          </div>
          <p className="text-xs text-hub-subtext">
            Your password is already copied, click the password box in the game and press <b>Ctrl+V</b>.
            {pack.server.password ? '"Server Password" is already filled in for you.' : 'Leave "Server Password" empty.'}
            The first time, this creates your account. After that it's how you log back in.
          </p>
        </div>
      )}

      <div className="flex items-center gap-2 flex-wrap">
        <Button variant="primary" spotlight="play" loading={busy === 'launch'} icon={<PlayIcon size={16} />}
          disabled={!!busy || !gameFound || needFixes.length > 0 || !address || !account} onClick={() => launch(true)}>Play on this server</Button>
        <Button variant="ghost" disabled={!!busy || !gameFound} onClick={() => launch(false)}>Just start the game</Button>
        <Button variant="ghost" size="sm" className="ml-auto" aria-expanded={open} icon={open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} onClick={() => setOpen(o => !o)}>Details</Button>
      </div>
      {!gameFound && <p className="text-xs text-hub-warn">Find your game above first.</p>}
      {gameFound && !account && <p className="text-xs text-hub-muted">Pick your username above, then you can play.</p>}
      {note && <p className={`text-sm ${note.tone === 'ok' ? 'text-hub-success' : 'text-hub-danger'}`} role="status">{note.text}</p>}

      {open && (
        <div className="text-xs space-y-2 border-t border-hub-border pt-2">
          {pack.localMods.length > 0 && (
            <div>
              <div className="text-hub-subtext font-semibold mb-1">Fixes from the host</div>
              {check.localMods.map(m => (
                <div key={m.folder} className="flex items-center gap-2">
                  {m.status === 'ok' ? <CheckCircle size={12} className="text-hub-success" /> : <AlertTriangle size={12} className="text-hub-warn" />}
                  <span className="text-hub-text">{m.name}</span>
                  <span className="text-hub-muted">{m.status === 'ok' ? 'installed' : m.status === 'missing' ? 'not installed' : 'different copy'}</span>
                </div>
              ))}
            </div>
          )}
          <div>
            <div className="text-hub-subtext font-semibold mb-1">Workshop mods ({pack.workshopItems.length})</div>
            <div className="max-h-40 overflow-y-auto space-y-0.5">
              {pack.workshopItems.map(w => (
                <div key={w.workshopId} className="flex items-center gap-2">
                  {check.toDownload.some(d => d.workshopId === w.workshopId)
                    ? <Download size={11} className="text-hub-muted" />
                    : <CheckCircle size={12} className="text-hub-success" />}
                  <span className="text-hub-text truncate">{w.name}</span>
                </div>
              ))}
            </div>
          </div>
          <p className="text-hub-muted">Pack from {new Date(pack.createdAt).toLocaleString()}. If the host changes their mods, ask for a new pack and open it again.</p>
        </div>
      )}
    </Card>
  )
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500) }}
      className={buttonClass('ghost', 'sm')}
    >
      <Copy size={11} /> {done ? 'Copied' : 'Copy'}
    </button>
  )
}
