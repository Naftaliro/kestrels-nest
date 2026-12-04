// Every IPC channel the app registers has a remote rule (allowed, denied or guarded) and a
// row in docs/HEADLESS.md. A new channel without one fails here: decide whether a browser on
// a headless host may use it, in core/main/remote/channels.ts, and add the docs row
// (KN_WRITE_CHANNEL_TABLE=1 npx vitest run core/main/remote/channels.test.ts rewrites the table).

import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { scanChannels } from './channelScan'
import { allRules, remoteDecision, ruleFor, VIEW_ONLY_WHY, type ChannelRule, type GuardContext } from './channels'

const ROOT = resolve(__dirname, '..', '..', '..')
const DOC = join(ROOT, 'docs', 'HEADLESS.md')
const BEGIN = '<!-- channel-table:begin -->'
const END = '<!-- channel-table:end -->'

function table(): string {
  const rows = allRules().sort((a, b) => a.channel.localeCompare(b.channel))
  const esc = (s: string) => s.replace(/\|/g, '\\|')
  // View-only: may a view-only device call it (only rules that look, never a denied one)
  const viewer = (r: ChannelRule) => (r.verdict !== 'deny' && r.access === 'read' ? 'yes' : 'no')
  return ['| Channel | Remote | View-only | Why |', '|---|---|---|---|', ...rows.map(r => `| \`${r.channel}\` | ${r.rule.verdict} | ${viewer(r.rule)} | ${esc(r.rule.why)} |`)].join('\n')
}

const g: GuardContext = {
  knownFolders: id => (id === 'pz' ? ['/srv/pz', '/home/u/Zomboid-a', '/home/u/steamcmd'] : []),
  samePath: (a, b) => a.replace(/\/+$/, '') === b.replace(/\/+$/, ''),
  inside: (p, root) => p === root || p.startsWith(`${root.replace(/\/+$/, '')}/`),
}

describe('remote channel rules', () => {
  const { found, problems } = scanChannels(ROOT)

  it('finds the channels', () => {
    expect(problems).toEqual([])
    expect(found.length).toBeGreaterThan(250)
    // a few known ones from each scope
    const names = found.map(f => f.channel)
    for (const c of ['dialog:openFolder', 'hub:servers:start', 'game:valheim:servers:start', 'game:pz:server:start', 'game:lethalcompany:mods:install', 'game:repo:play:launch', 'window:close']) expect(names).toContain(c)
  })

  it('classifies every registered channel', () => {
    const missing = found.filter(f => !ruleFor(f.channel)).map(f => `${f.channel} (${f.file})`)
    expect(missing, `classify these in core/main/remote/channels.ts:\n${missing.join('\n')}`).toEqual([])
  })

  it('has no rule for a channel that no longer exists', () => {
    const names = new Set(found.map(f => f.channel))
    const stale = allRules().map(r => r.channel).filter(c => !names.has(c))
    expect(stale).toEqual([])
  })

  it('denies the desktop-only and dangerous ones', () => {
    for (const c of ['dialog:openFolder', 'dialog:openFile', 'dialog:saveFile', 'shell:openPath', 'shell:openExternal', 'shell:openAppData',
      'window:close', 'updater:install', 'playit:install', 'hub:secrets:copy', 'hub:firewall:allow', 'app:startWithWindows', 'hub:steam:open',
      'game:valheim:play:launch', 'game:valheim:servers:openFolder', 'game:pz:steamcmd:download', 'game:pz:fs:findServerBat',
      'game:pz:network:addFirewallRule', 'game:palworld:coop:import', 'game:lethalcompany:mods:openFolder', 'hub:diagnose:launch']) {
      expect(ruleFor(c)?.verdict, c).toBe('deny')
      expect(remoteDecision(c, [], g).ok, c).toBe(false)
    }
    // every open-folder, launch and dialog channel, wherever it is
    for (const { channel, rule } of allRules()) {
      if (/openFolder|openPath|openExternal|dialog:|:launch$|openPack|openBackups|openDashboard|openReleasePage/.test(channel)) expect(rule.verdict, channel).toBe('deny')
    }
  })

  it('refuses unknown channels and odd names', () => {
    expect(remoteDecision('nope:never', [], g).ok).toBe(false)
    expect(remoteDecision('game:valheim:nope', [], g).ok).toBe(false)
    expect(remoteDecision('game:valheim:__proto__', [], g).ok).toBe(false)
    expect(remoteDecision('__proto__', [], g).ok).toBe(false)
    expect(remoteDecision('constructor', [], g).ok).toBe(false)
    expect(remoteDecision('toString', [], g).ok).toBe(false)
  })

  it('checks the guarded ones', () => {
    // SteamCMD folder can't be moved from a browser, other settings can
    expect(remoteDecision('hub:settings:set', [{ steamcmdDir: '/tmp/x' }], g).ok).toBe(false)
    expect(remoteDecision('hub:settings:set', [{ controllerSupport: true }], g).ok).toBe(true)
    // play anyway yes, launch no
    expect(remoteDecision('hub:updates:ack', ['valheim', 'k', { launch: true }], g).ok).toBe(false)
    expect(remoteDecision('hub:updates:ack', ['valheim', 'k', { launch: false }], g).ok).toBe(true)
    // PZ: folders must be known ones
    expect(remoteDecision('game:pz:settings:set', [{ serverInstallPath: '/tmp/evil' }], g).ok).toBe(false)
    expect(remoteDecision('game:pz:settings:set', [{ hidePublicIp: true }], g).ok).toBe(true)
    expect(remoteDecision('game:pz:profiles:save', [{ name: 'a', serverInstallPath: '/srv/pz' }], g).ok).toBe(true)
    expect(remoteDecision('game:pz:profiles:save', [{ name: 'a', serverInstallPath: '' }], g).ok).toBe(true)
    expect(remoteDecision('game:pz:profiles:save', [{ name: 'a', serverInstallPath: '/srv/other' }], g).ok).toBe(false)
    expect(remoteDecision('game:pz:profiles:save', [{ name: 'a', worldSavePath: '/srv/pz/..' }], g).ok).toBe(false)
    expect(remoteDecision('game:pz:world:wipe', ['srv', '/home/u/Zomboid-a'], g).ok).toBe(true)
    expect(remoteDecision('game:pz:world:wipe', ['srv', '/home/u'], g).ok).toBe(false)
    expect(remoteDecision('game:pz:world:wipe', ['srv', 42], g).ok).toBe(false)
    expect(remoteDecision('game:pz:steamcmd:installServer', [{ steamcmdPath: '/home/u/steamcmd/steamcmd.sh', installDir: '/srv/pz' }], g).ok).toBe(true)
    expect(remoteDecision('game:pz:steamcmd:installServer', [{ steamcmdPath: '/tmp/steamcmd.sh', installDir: '/srv/pz' }], g).ok).toBe(false)
    expect(remoteDecision('game:pz:steamcmd:installServer', [{ steamcmdPath: '/home/u/steamcmd/steamcmd.sh', installDir: '/tmp' }], g).ok).toBe(false)
    expect(remoteDecision('game:pz:steamcmd:installServer', [{ steamcmdPath: '/home/u/steamcmd/steamcmd.sh' }], g).ok).toBe(false)
    expect(remoteDecision('game:pz:modBackups:configure', [{ dir: '/tmp' }], g).ok).toBe(false)
    expect(remoteDecision('game:pz:modBackups:configure', [{ enabled: true }], g).ok).toBe(true)
    expect(remoteDecision('game:pz:modBackups:backupNow', [[{ workshopId: '1', installDir: '/tmp' }]], g).ok).toBe(false)
    expect(remoteDecision('game:pz:modBackups:backupNow', [[{ workshopId: '1', installDir: '/srv/pz' }]], g).ok).toBe(true)
  })

  it('says for every channel whether it only looks or acts', () => {
    // a rule made without saying (a plain object, a new helper) fails here
    const unstated = allRules().filter(({ rule }) => rule.access !== 'read' && rule.access !== 'act').map(r => r.channel)
    expect(unstated, `say 'read' or 'act' for these in core/main/remote/channels.ts:\n${unstated.join('\n')}`).toEqual([])
    // every registered channel, not only the ones with rules
    const undecided = found.map(f => f.channel).filter(c => { const a = ruleFor(c)?.access; return a !== 'read' && a !== 'act' })
    expect(undecided).toEqual([])
    // denied channels are never "read": nobody may call them, whatever the role
    for (const { channel, rule } of allRules()) if (rule.verdict === 'deny') expect(rule.access, channel).toBe('act')
  })

  it('never lets a channel that changes something count as a read', () => {
    // names that always change something (mods:set and mods:sets are the noun "mod set": reads)
    const changes = /:(start|stop|restart|startWithout|create|update|delete|remove|install|uninstall|import|restore|restoreAutosave|rollback|undoRollback|undo|undoFix|fix|snapshot|snapshotSettings|backupNow|toggle|add|all|setActive|setEnabled|setEac|setGame|setJoinPassword|setAdminPassword|write\w*|wipe|kick|ban|unban|announce|say|save|saveNow|sendCommand|command|console|playerAction|clear|example|switch|turnOn|turnOff|rename|duplicate|dismiss|answer|back|apply|repair|deleteSnapshot|download|downloadMods|upload|r2Export|r2Import|matchClient|clientRestore|chooseBranch|configure|use|useWorkshopCopy|useOwnDataFolder|prepare|trustCertificate|retrySignIn|fixAdminPassword|new|options|loader|serverModded|createProfile|deleteProfile|renameProfile|test|ack|copy|reportError)$/
    const reads = allRules().filter(({ channel, rule }) => rule.access === 'read' && changes.test(channel)).map(r => r.channel)
    expect(reads, 'these change something: make them act').toEqual([])
    // and some that only look stay usable for view-only devices
    for (const c of ['hub:servers:list', 'hub:games:detect', 'hub:configs:read', 'game:valheim:servers:state', 'game:valheim:servers:log', 'game:valheim:mods:set',
      'game:valheim:mods:sets', 'game:pz:server:getAllStatuses', 'game:dst:servers:live', 'hub:notify:history', 'hub:settings:get', 'game:valheim:servers:commandLine']) {
      expect(ruleFor(c)?.access, c).toBe('read')
    }
  })

  it('lets a view-only device look but not act', () => {
    for (const c of ['hub:servers:start', 'hub:servers:stop', 'game:valheim:servers:start', 'game:valheim:mods:install', 'hub:configs:writeValues', 'fs:readFile', 'fs:writeFile',
      'hub:notify:webhook:add', 'hub:share:export', 'game:pz:server:sendCommand', 'hub:settings:set', 'game:pz:world:wipe', 'diagnostics:copy']) {
      const d = remoteDecision(c, [], g, 'view')
      expect(d.ok, c).toBe(false)
      if (!d.ok) { expect(d.why).toBe(VIEW_ONLY_WHY); expect(d.viewOnly).toBe(true) }
    }
    for (const c of ['hub:servers:list', 'game:valheim:servers:log', 'hub:configs:read', 'updater:getVersion']) expect(remoteDecision(c, ['valheim'], g, 'view').ok, c).toBe(true)
    // guards that only look still check their arguments
    expect(remoteDecision('game:pz:world:getSize', ['srv', '/home/u/Zomboid-a'], g, 'view').ok).toBe(true)
    expect(remoteDecision('game:pz:world:getSize', ['srv', '/etc'], g, 'view').ok).toBe(false)
    // denied stays denied (with the host-only reason), unknown stays unknown
    const denied = remoteDecision('dialog:openFolder', [], g, 'view')
    expect(denied.ok).toBe(false)
    if (!denied.ok) expect(denied.viewOnly).toBeUndefined()
    expect(remoteDecision('nope:never', [], g, 'view').ok).toBe(false)
    // full devices: as before
    expect(remoteDecision('hub:servers:start', ['valheim', 'a'], g, 'full').ok).toBe(true)
    expect(remoteDecision('hub:servers:start', ['valheim', 'a'], g).ok).toBe(true)
  })

  it('lists every channel in docs/HEADLESS.md', () => {
    // a Windows checkout may have CRLF line endings (git autocrlf): compare the text, not the endings
    const doc = readFileSync(DOC, 'utf-8').replace(/\r\n/g, '\n')
    const a = doc.indexOf(BEGIN)
    const b = doc.indexOf(END)
    expect(a, 'docs/HEADLESS.md needs the channel-table markers').toBeGreaterThan(-1)
    const want = `${BEGIN}\n${table()}\n${END}`
    const have = doc.slice(a, b + END.length)
    if (process.env.KN_WRITE_CHANNEL_TABLE === '1' && have !== want) writeFileSync(DOC, doc.slice(0, a) + want + doc.slice(b + END.length))
    else expect(have, 'run with KN_WRITE_CHANNEL_TABLE=1 to rewrite the table').toBe(want)
  })
})
