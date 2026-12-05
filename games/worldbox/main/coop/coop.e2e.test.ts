// Co-op end to end, ported from WorldBox Studio's coop.e2e.test.ts: a host and guests made from
// the app's own co-op code, on loopback, with the invite going through a real Kestrel's Nest
// share code. The guest joins, gets the game's powers and picture, spawns creatures and paints
// mountains, sees the picture change, is refused a bomb, chats, and is removed.
//
// By default the game is the stand-in (fakeGame.ts, the CoopHost mod's protocol). With the real
// game running with CoopHost (a test world loaded):
//   COOP_E2E=<the game's mods_config folder> npx vitest run games/worldbox/main/coop/coop.e2e.test.ts
// it talks to WorldBox instead (only on this PC: reach "only this PC", port 27791).

import { describe, it, expect, afterEach } from 'vitest'
import { CoopHost } from './host'
import { CoopGuest } from './guest'
import { bridgeFile, readBridgeInfo, type BridgeInfo } from './bridge'
import { fakeGame } from './fakeGame'
import { inviteCode, inviteFromCode } from '../../shared/coop/invite'
import { joinLink } from '../../../../shared/links'

const REAL = process.env.COOP_E2E
const until = async (what: string, fn: () => boolean, ms = 8000) => {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await new Promise(r => setTimeout(r, 25))
  }
}
const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c() })

async function theGame(): Promise<{ info: BridgeInfo; got: () => Record<string, unknown>[] }> {
  if (!REAL) {
    const g = await fakeGame({ world: { name: 'Testland', w: 96, h: 64 } })
    cleanups.push(() => g.close())
    return { info: { port: g.port, token: g.token }, got: () => g.got }
  }
  let info: BridgeInfo | null = null
  await until('a running game\'s coop_bridge.json', () => {
    void readBridgeInfo(bridgeFile(REAL)).then(i => { if (i?.pid) { try { process.kill(i.pid, 0); info = i } catch { info = null } } })
    return !!info
  }, 240_000)
  return { info: info!, got: () => [] }
}

describe(REAL ? 'co-op with the real game' : 'co-op, host and guest on loopback', () => {
  it('a guest joins with a share code, sees the world and changes it', { timeout: REAL ? 300_000 : 30_000 }, async () => {
    const { info, got } = await theGame()
    const host = new CoopHost({ port: 0, hostName: () => 'LabHost', makeCode: inviteCode, interfaces: () => ({}) })
    cleanups.push(() => host.bridge.close(), () => host.stop())
    await until('the link to the game', () => { void host.bridge.connect(info); return host.bridge.connected }, 30_000)
    await until('the power list', () => host.getCatalog() !== null, REAL ? 60_000 : 8000)
    const st = await host.start({ port: REAL ? 27791 : 0, reach: 'pc', defaultLevel: 'build' })
    expect(st.hosting).toBe(true)
    expect(host.boundAddresses()).toEqual(['127.0.0.1'])

    // the friend gets a join link; the app turns it back into the invite
    const pasted = await inviteFromCode(joinLink(st.code!))
    if (!pasted.ok) throw new Error(pasted.error)
    expect(pasted.invite.host).toBe('LabHost')

    const guest = new CoopGuest()
    cleanups.push(() => guest.leave())
    const joined = await guest.join(pasted.invite, 'LabGuest')
    expect(joined.state).toBe('joined')
    expect(joined.you?.level).toBe('build')
    await until('the guest getting the loaded world', () => !!guest.catalog && !!guest.layers[0] && ((guest.state as { kingdoms?: unknown[] } | null)?.kingdoms?.length ?? 0) > 0, REAL ? 180_000 : 8000)
    expect(host.getStatus().guests.map(g => g.name)).toEqual(['LabGuest'])

    const all = guest.catalog!.tabs.flatMap(t => t.powers)
    expect(all.length).toBeGreaterThan(REAL ? 30 : 3)
    const L = guest.layers[0]!
    const s = guest.state as { units: number[]; cities: [string, number, number, number, number][] }
    const [, cx, cy] = s.cities[0]
    const acks: Record<string, unknown>[] = []
    guest.on('ack', a => acks.push(a))

    // creatures
    const sheep = all.find(p => p.id === 'sheep') ?? all.find(p => p.kind === 'PowerSpawnActor' && !p.harm)!
    const seq1 = guest.act(sheep.id, cx, cy, 1, true)
    await until('the spawn being carried out', () => acks.some(a => a.seq === seq1))
    expect(acks.find(a => a.seq === seq1)?.ok).toBe(true)
    if (!REAL) expect(got().find(m => m.t === 'act')).toMatchObject({ power: 'sheep', x: cx, y: cy, guest: 'LabGuest' })

    // terrain: paint mountains a little away from the city, and see the picture change
    const mountains = all.find(p => p.id === 'tile_mountains') ?? all.find(p => p.id.startsWith('tile_') && !p.harm)!
    const tx = Math.min(L.w - 6, cx + 4), ty = Math.min(L.h - 6, cy + 4)
    const px = () => Buffer.from(guest.layers[0]!.rgba.subarray((ty * L.w + tx) * 4, (ty * L.w + tx) * 4 + 4))
    const before = px()
    const seq2 = guest.act(mountains.id, tx, ty, 3, true)
    await until('the terrain being painted', () => acks.some(a => a.seq === seq2))
    expect(acks.find(a => a.seq === seq2)?.ok).toBe(true)
    await until('the picture showing it', () => !px().equals(before), 15_000)

    // a bomb is refused at "build", and nothing reaches the game
    const bomb = all.find(p => p.harm)!
    const acts = got().filter(m => m.t === 'act').length
    const seq3 = guest.act(bomb.id, cx, cy, 1, true)
    await until('the bomb being refused', () => acks.some(a => a.seq === seq3))
    expect(acks.find(a => a.seq === seq3)?.ok).toBe(false)
    if (!REAL) expect(got().filter(m => m.t === 'act')).toHaveLength(acts)

    // chat reaches the host and the game's activity feed
    const heard: string[] = []
    host.on('chat', l => heard.push(l.text))
    guest.chat('hello from the lab')
    await until('the chat line', () => heard.includes('hello from the lab'))
    if (!REAL) await until('the game\'s log line', () => got().some(m => m.t === 'log' && String(m.text).includes('hello from the lab')))

    // a new code shuts out the old one; the guest already in stays
    await host.newCode()
    const late = new CoopGuest()
    cleanups.push(() => late.leave())
    expect((await late.join(pasted.invite, 'Late')).state).not.toBe('joined')
    expect(host.getStatus().guests.map(g => g.name)).toEqual(['LabGuest'])

    // removing the guest closes their connection and tells them why
    host.kick(host.getStatus().guests[0].id)
    await until('the guest being removed', () => guest.status.state === 'left')
    expect(guest.status.message).toMatch(/removed/)
    expect(host.getStatus().guests).toHaveLength(0)
    // the host's chat says why they went (it said "left" before the game check found it)
    await until('the removal line', () => heard.includes('LabGuest was removed by the host.'))
    expect(heard).not.toContain('LabGuest left.')

    // stopping: the game is told, and the code stops working
    await host.stop()
    if (!REAL) await until('the game hearing hosting stopped', () => got().some(m => m.t === 'hosting' && m.on === false))
    const after = new CoopGuest()
    cleanups.push(() => after.leave())
    expect((await after.join(pasted.invite, 'After', 1500)).state).not.toBe('joined')
  })

  it.skipIf(!!REAL)('two guests see each other and a guest joining later gets the whole picture', async () => {
    const { info } = await theGame()
    const host = new CoopHost({ port: 0, makeCode: inviteCode, interfaces: () => ({}) })
    cleanups.push(() => host.bridge.close(), () => host.stop())
    await host.bridge.connect(info)
    await until('the power list', () => host.getCatalog() !== null)
    const st = await host.start({ port: 0, reach: 'pc' })
    const inv = await inviteFromCode(st.code!)
    if (!inv.ok) throw new Error(inv.error)
    const a = new CoopGuest(), b = new CoopGuest()
    cleanups.push(() => a.leave(), () => b.leave())
    await a.join(inv.invite, 'A')
    await until('A\'s picture', () => a.layers[0] !== null)
    a.act('tile_mountains', 10, 10, 1, true)
    await until('the picture changing', () => a.layers[0]!.rgba[(10 * 96 + 10) * 4] === 120)
    await b.join(inv.invite, 'B')
    await until('B\'s picture', () => b.layers[0] !== null && b.layers[0].rgba[(10 * 96 + 10) * 4] === 120)
    const seen: { name: string }[][] = []
    b.on('cursors', m => seen.push(m.list))
    a.cursor(20.5, 30.5)
    await until('B seeing A\'s cursor', () => seen.some(l => l.some(c => c.name === 'A')))
  })
})
