// The address friends join each server at, when it isn't the plain public IP: a tunnel's
// (playit.gg and others: "name.at.ply.gg:41234"), a domain, or a fixed address. Typed once in
// the Share dialog, it's there the next time, for every game. Kept in <userData>/join-addresses.json,
// keyed "gameId/serverId". The dialog also suggests the router's address when the app opened
// the server's ports there (net/routerPorts.ts), unless the public IP is hidden on screen.
import { ipcMain } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync } from 'fs'
import { userDataDir } from '../paths'
import { writeJsonAtomic } from '../fsAtomic'
import { splitHostPort } from '../../../shared/share/address'
import { gameById } from '../../../games/index'
import { loadCoreSettings } from '../settings'
import { routerPorts } from './routerPortsMain'
import { errorText } from '../../../shared/errorText'

const file = () => join(userDataDir(), 'join-addresses.json')
const KEY = /^[a-z0-9-]{1,32}\/[A-Za-z0-9_.-]{1,64}$/

function load(): Record<string, string> {
  try {
    if (!existsSync(file())) return {}
    const raw = JSON.parse(readFileSync(file(), 'utf-8'))
    if (!raw || typeof raw !== 'object') return {}
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => KEY.test(k) && typeof v === 'string' && splitHostPort(v))) as Record<string, string>
  } catch { return {} }
}

function keyOf(gameId: unknown, serverId: unknown): string {
  const key = `${String(gameId)}/${String(serverId)}`
  if (typeof gameId !== 'string' || !gameById(gameId) || typeof serverId !== 'string' || !KEY.test(key)) throw new Error("That server isn't set up here.")
  return key
}

export function savedJoinAddress(gameId: string, serverId: string): string | undefined {
  return load()[`${gameId}/${serverId}`]
}

/** Saves (or with '' forgets) a server's join address. Throws when it isn't an address. */
export function saveJoinAddress(gameId: unknown, serverId: unknown, address: unknown): string {
  const key = keyOf(gameId, serverId)
  const text = typeof address === 'string' ? address.trim().slice(0, 270) : ''
  const all = load()
  if (!text) delete all[key]
  else {
    if (!splitHostPort(text)) throw new Error("That doesn't look like an address. It's a name or numbers, with a :port at the end when the tunnel gave one.")
    all[key] = text
  }
  writeJsonAtomic(file(), all)
  return text
}

export function setupJoinAddressHandlers() {
  ipcMain.handle('hub:joinAddress:get', async (_e, gameId: unknown, serverId: unknown) => {
    try {
      const key = keyOf(gameId, serverId)
      const saved = load()[key]
      const r = routerPorts.state(gameId as string)
      const suggested = !saved && r.state === 'open' && r.externalIp && !loadCoreSettings().hidePublicIp ? r.externalIp : undefined
      return { success: true, ...(saved ? { saved } : {}), ...(suggested ? { suggested } : {}) }
    } catch (e) { return { success: false, message: errorText(e) } }
  })
  ipcMain.handle('hub:joinAddress:set', async (_e, gameId: unknown, serverId: unknown, address: unknown) => {
    try { return { success: true, address: saveJoinAddress(gameId, serverId, address) } } catch (e) { return { success: false, message: errorText(e) } }
  })
}
