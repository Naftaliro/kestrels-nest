// Every IPC channel the app registers has a remote rule (allowed, denied or guarded) and a
// row in docs/HEADLESS.md. A new channel without one fails here: decide whether a browser on
// a headless host may use it, in core/main/remote/channels.ts, and add the docs row
// (KN_WRITE_CHANNEL_TABLE=1 npx vitest run core/main/remote/channels.test.ts rewrites the table).

import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { scanChannels } from './channelScan'
import { allRules, remoteDecision, ruleFor, type GuardContext } from './channels'

const ROOT = resolve(__dirname, '..', '..', '..')
const DOC = join(ROOT, 'docs', 'HEADLESS.md')
const BEGIN = '<!-- channel-table:begin -->'
const END = '<!-- channel-table:end -->'

function table(): string {
  const rows = allRules().sort((a, b) => a.channel.localeCompare(b.channel))
  const esc = (s: string) => s.replace(/\|/g, '\\|')
  return ['| Channel | Remote | Why |', '|---|---|---|', ...rows.map(r => `| \`${r.channel}\` | ${r.rule.verdict} | ${esc(r.rule.why)} |`)].join('\n')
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
