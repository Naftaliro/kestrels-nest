// WorldBox's Mods tab: the mod profile in use, who keeps the suite up to date, NeoModLoader,
// the WorldBox Suite (install, update, remove) and every mod NeoModLoader would load, each
// with its on/off switch. On/off is NeoModLoader's own switch (its compile records), the same
// one the game's Mod Manager uses; folders are never moved.

import { useEffect, useMemo, useState } from 'react'
import { Boxes, Download, RefreshCw, Package, Puzzle, Trash2, FolderOpen, AlertTriangle, DownloadCloud, Undo2 } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Dialog, EmptyState, Switch, toast } from '../../../core/ui/ds'
import ProfileSwitcher from '../../../core/ui/mods/ProfileSwitcher'
import { WORLDBOX_APP_ID } from '../shared/constants'
import { call, hub, HELP } from './api'
import { useWb, resultToast } from './store'
import ManagerCard from './ManagerCard'
import LegacyCard from './LegacyCard'
import type { ModRow, ModsView } from './types'

function when(ms?: number) {
  if (!ms) return 'never'
  return new Date(ms).toLocaleString()
}

export default function ModsTab({ nav }: GameTabProps) {
  const view = useWb(s => s.mods)
  const [busy, setBusy] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ModRow | null>(null)
  useEffect(() => { void useWb.getState().refreshMods(true) }, [])

  const run = async (key: string, fn: () => Promise<{ success: boolean; message?: string }>, ok: string, fail?: string) => {
    setBusy(key)
    const r = await fn().catch((e: unknown) => ({ success: false, message: String(e) }))
    setBusy(null)
    toast(resultToast(r, ok, fail))
    await useWb.getState().refreshMods()
    void useWb.getState().refreshOverview()
    return r
  }

  if (!view) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!view.found) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<Boxes size={28} />} title="WorldBox wasn't found" body="Install it from Steam, start it once, then come back here."
          action={{ label: 'Get it on Steam', onClick: () => hub().steam.open('install', WORLDBOX_APP_ID), icon: <Download size={16} /> }} />
      </div>
    )
  }
  const running = view.running
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl space-y-4">
        {running && (
          <Card tone="warn">
            <CardHeader icon={<AlertTriangle size={18} />} title="WorldBox is running" subtitle="Mods can't be switched, installed or updated while it runs: NeoModLoader reads them when the game starts. Close WorldBox first." />
          </Card>
        )}
        <ProfileSwitcher gameId="worldbox" gameName="WorldBox" onChange={() => void useWb.getState().refreshMods()}
          subtitle="Which mods are on. Switching turns exactly the profile's mods on and every other mod off (NeoModLoader stays). Vanilla turns them all off." />
        <ManagerCard view={view.manager} />
        <LegacyCard where="mods" />
        <NmlCard view={view} busy={busy} running={running} run={run} />
        <SuiteCard view={view} busy={busy} running={running} run={run} />
        <ModList rows={view.rows} running={running} busy={busy} run={run} onRemove={setRemoving} openConfigs={() => nav.openTab('configs')} />
      </div>
      <Dialog open={!!removing} onClose={() => !busy && setRemoving(null)} size="sm" icon={<Trash2 size={20} />}
        title={`Remove ${removing?.name}?`}
        description="Its files go out of the game. Your settings and its saved data are copied to Kestrel's Nest's archive first, and stay in the game's data folder, so putting it back picks them up again."
        footer={<>
          <Button variant="ghost" onClick={() => setRemoving(null)} disabled={!!busy}>Keep it</Button>
          <Button variant="danger" loading={busy === 'remove'} onClick={async () => {
            const m = removing!
            await run('remove', () => call('mods:uninstall', m.uid), `${m.name} removed`)
            setRemoving(null)
          }}>Remove</Button>
        </>}>
        <p className="text-sm text-hub-subtext">Automatic updates won't put it back. Install it again from the suite card whenever you like.</p>
      </Dialog>
    </div>
  )
}

type Run = (key: string, fn: () => Promise<{ success: boolean; message?: string }>, ok: string, fail?: string) => Promise<unknown>

function NmlCard({ view, busy, running, run }: { view: ModsView; busy: string | null; running: boolean; run: Run }) {
  const nml = view.status?.nml
  if (!nml) return null
  const state = nml.updateState
  return (
    <Card tone={nml.installed ? 'neutral' : 'warn'} data-testid="wb-nml">
      <CardHeader icon={<Puzzle size={18} />} title="NeoModLoader"
        subtitle={nml.installed ? `Version ${nml.version || 'unknown'}. It loads every mod below when WorldBox starts.` : "Not installed. WorldBox doesn't load mods without it."}
        actions={nml.installed ? <Badge tone={state === 'update-available' ? 'warn' : 'success'}>{state === 'update-available' ? `Update: ${nml.latestVersion}` : state === 'up-to-date' ? 'Up to date' : 'Installed'}</Badge> : undefined} />
      <div className="flex gap-2 flex-wrap">
        {(!nml.installed || state === 'update-available') && (
          <Button variant="primary" icon={<Download size={16} />} loading={busy === 'nml'} disabled={running || !!busy}
            onClick={() => run('nml', () => call('mods:nmlInstall'), nml.installed ? 'NeoModLoader updated' : 'NeoModLoader installed')}>
            {nml.installed ? 'Update NeoModLoader' : 'Install NeoModLoader'}
          </Button>
        )}
        {nml.installed && nml.hasBackup && <Button variant="ghost" icon={<Undo2 size={16} />} disabled={running || !!busy} onClick={() => run('nml-undo', () => call('mods:nmlUndo'), 'The earlier NeoModLoader is back')}>Go back to the earlier version</Button>}
      </div>
      {nml.checkError && <p className={HELP}>Couldn't check for a newer version: {nml.checkError}</p>}
      {nml.ncmsPresent && <p className={HELP}>The old NCMS loader is also in the game. NeoModLoader's own instructions say to remove it.</p>}
      <p className={HELP} title="From NeoModLoader's GitHub releases (WorldBoxOpenMods/ModLoader), checked against the size and checksum the release lists.">Downloaded from NeoModLoader's official releases and checked before it goes in. The copy it replaces is kept, so you can go back once.</p>
    </Card>
  )
}

function SuiteCard({ view, busy, running, run }: { view: ModsView; busy: string | null; running: boolean; run: Run }) {
  const st = view.status
  const missing = useMemo(() => (st?.suite || []).filter(r => !r.installed), [st])
  const pack = view.pack
  const m = view.manager
  return (
    <Card data-testid="wb-suite">
      <CardHeader icon={<Package size={18} />} title="WorldBox Suite"
        subtitle={st && st.coreTotal ? `${st.coreInstalled} of ${st.coreTotal} core mods installed${st.outdated ? `, ${st.outdated} with an update` : ''}.` : pack ? 'Installed suite mods show below.' : 'The suite mods come from WorldBox Studio when it is installed, or from the suite\'s releases on GitHub.'}
        actions={pack ? <Badge tone="neutral" title={pack.from === 'studio' ? "WorldBox Studio's copy (read only)" : pack.checked === 'signed' ? 'Downloaded from the suite\'s GitHub release, signed by its publisher and checked against its sha256' : pack.checked === 'sha256' ? 'Downloaded from the suite\'s GitHub release and checked against its sha256' : 'Downloaded from the suite\'s GitHub release (an older one without a checksum, so it was checked by what is in it)'}>Suite {pack.version}{pack.from === 'studio' ? ' (from WorldBox Studio)' : ''}</Badge> : undefined} />
      {!pack && (
        <div className="flex gap-2 flex-wrap">
          <Button variant="primary" icon={<DownloadCloud size={16} />} loading={busy === 'get'} disabled={!!busy} onClick={() => run('get', () => call('mods:getSuite'), 'Got the suite mods')}>Get the suite mods</Button>
        </div>
      )}
      {pack && (
        <div className="flex gap-2 flex-wrap">
          {missing.length > 0 && (
            <Button variant="primary" icon={<Download size={16} />} loading={busy === 'install'} disabled={running || !!busy}
              onClick={() => run('install', () => call('mods:install', missing.filter(r => r.tier === 'core').map(r => r.folder)), 'Suite mods installed')}>
              Install {missing.filter(r => r.tier === 'core').length} missing core mod{missing.filter(r => r.tier === 'core').length === 1 ? '' : 's'}
            </Button>
          )}
          {missing.filter(r => r.tier === 'expansion').map(r => (
            <Button key={r.folder} icon={<Download size={16} />} loading={busy === `x-${r.folder}`} disabled={running || !!busy} onClick={() => run(`x-${r.folder}`, () => call('mods:install', [r.folder]), `${r.name} installed`)}>Add {r.name}</Button>
          ))}
          {(st?.outdated ?? 0) > 0 && (
            <Button icon={<RefreshCw size={16} />} loading={busy === 'update'} disabled={running || !!busy || !m.weMayUpdate}
              title={m.weMayUpdate ? undefined : m.headline}
              onClick={() => run('update', () => call('mods:update'), 'Suite mods updated')}>Update {st!.outdated}</Button>
          )}
          {m.weAutoUpdate && <Button variant="ghost" icon={<RefreshCw size={16} />} loading={busy === 'auto'} disabled={running || !!busy} onClick={() => run('auto', () => call('mods:autoUpdate'), 'Checked for suite updates')}>Check for updates now</Button>}
        </div>
      )}
      {pack && !m.weMayUpdate && (st?.outdated ?? 0) > 0 && <p className={HELP}>{m.headline}, so Kestrel's Nest leaves updates to it.</p>}
      {m.weAutoUpdate && <p className={HELP}>Last checked: {when(view.lastAutoUpdate)}.</p>}
      {(st?.legacyDisabled.length ?? 0) > 0 && <p className={HELP}>{st!.legacyDisabled.length} mod{st!.legacyDisabled.length === 1 ? ' is' : 's are'} in the old Mods_Disabled folder (from the old Python Studio). WorldBox Studio's setup moves them back; NeoModLoader never looks there.</p>}
    </Card>
  )
}

function ModList({ rows, running, busy, run, onRemove, openConfigs }: { rows: ModRow[]; running: boolean; busy: string | null; run: Run; onRemove: (m: ModRow) => void; openConfigs: () => void }) {
  const toggle = (m: ModRow, on: boolean) => run(`t-${m.uid}`, () => call('mods:setEnabled', [{ uid: m.uid, enabled: on }]), `${m.name} ${on ? 'on' : 'off'}. It takes effect the next time WorldBox starts.`)
  if (!rows.length) {
    return <EmptyState compact icon={<Boxes size={22} />} title="No mods yet" body="Install the WorldBox Suite above, subscribe to mods on the Steam Workshop, or put NeoModLoader mods in the game's Mods folder."
      secondary={{ label: 'Open the Mods folder', onClick: () => void call('mods:openFolder', 'mods'), icon: <FolderOpen size={16} /> }} />
  }
  return (
    <Card padding="sm" data-testid="wb-modlist">
      <div className="px-2 pt-2"><CardHeader icon={<Boxes size={18} />} title="Mods" subtitle="Every mod NeoModLoader would load. Switching one changes the profile that's on." /></div>
      <ul className="divide-y divide-hub-border">
        {rows.map(m => (
          <li key={`${m.uid}-${m.source}-${m.folder}`} className="px-2 py-3 flex items-start gap-3">
            {m.icon ? <img src={m.icon} alt="" className="w-10 h-10 rounded-md flex-shrink-0" /> : <div className="w-10 h-10 rounded-md bg-hub-base flex items-center justify-center flex-shrink-0 text-hub-muted"><Puzzle size={18} /></div>}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-medium text-hub-text">{m.name}</span>
                {m.version && <span className="text-xs text-hub-muted">{m.version}</span>}
                {m.isSuite && <Badge tone="accent">{m.tier === 'expansion' ? 'Suite expansion' : 'Suite'}</Badge>}
                {m.source === 'workshop' && <Badge tone="info">Workshop</Badge>}
                {m.outdated && <Badge tone="warn">Update</Badge>}
                {m.error && <Badge tone="danger">Broken</Badge>}
              </div>
              {m.description && <p className="text-xs text-hub-subtext mt-0.5 line-clamp-2">{m.description}</p>}
              <p className="text-xs text-hub-muted mt-0.5">{m.sourceLabel}{m.author ? ` · by ${m.author}` : ''}</p>
              {m.problems.map((p, i) => <p key={i} className="text-xs text-hub-warn mt-0.5">{p}</p>)}
              {m.notes.map((p, i) => <p key={`n${i}`} className="text-xs text-hub-subtext mt-0.5">{p}</p>)}
              {m.error && <p className="text-xs text-hub-danger mt-0.5">{m.error}</p>}
              {m.neededBy.length > 0 && <p className="text-xs text-hub-subtext mt-0.5">Needed by {m.neededBy.join(', ')}.</p>}
              <div className="flex gap-2 mt-1">
                {m.hasSettings && <Button size="sm" variant="link" onClick={openConfigs}>Settings</Button>}
                {m.isSuite && m.source === 'mods' && <Button size="sm" variant="link" disabled={running || !!busy} onClick={() => onRemove(m)}>Remove</Button>}
              </div>
            </div>
            {!m.shadowedBy && !m.error && m.source !== 'legacy-disabled' && (
              <div className="w-16 flex-shrink-0">
                <Switch checked={m.enabled} disabled={running || !!busy} onChange={on => void toggle(m, on)} label={<span className="sr-only">{m.name} on or off</span>} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}
