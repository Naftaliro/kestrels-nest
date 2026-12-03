// The undo points of pre-start fixes ("Use my settings" set a file aside), per server, kept in
// <game data>/prestart/<profile>.json so "Undo" still works after the app restarts. The game
// does the undoing; this only remembers what to undo. No Electron in here.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'
import type { PreStartUndo } from '../../../shared/games/types'

const SAFE = /^[A-Za-z0-9_-]{1,64}$/
const KEEP = 20

function fileOf(dir: string, profileId: string): string {
  if (!SAFE.test(profileId)) throw new Error('Pick a server first.')
  return join(dir, `${profileId}.json`)
}

export function listUndos(dir: string, profileId: string): PreStartUndo[] {
  const f = fileOf(dir, profileId)
  if (!existsSync(f)) return []
  try {
    const raw = JSON.parse(readFileSync(f, 'utf-8'))
    return Array.isArray(raw) ? raw.filter(u => u && typeof u.id === 'string' && typeof u.problemId === 'string' && typeof u.label === 'string') : []
  } catch { return [] }
}

function writeUndos(dir: string, profileId: string, list: PreStartUndo[]) {
  mkdirSync(dir, { recursive: true })
  const f = fileOf(dir, profileId)
  writeFileSync(`${f}.tmp`, JSON.stringify(list, null, 2), 'utf-8')
  renameSync(`${f}.tmp`, f)
}

export function addUndo(dir: string, profileId: string, u: Omit<PreStartUndo, 'id' | 'at'>, now = new Date()): PreStartUndo {
  const entry: PreStartUndo = { ...u, id: `u-${randomBytes(4).toString('hex')}`, at: now.toISOString() }
  writeUndos(dir, profileId, [entry, ...listUndos(dir, profileId)].slice(0, KEEP))
  return entry
}

export function takeUndo(dir: string, profileId: string, undoId: string): PreStartUndo | null {
  return listUndos(dir, profileId).find(u => u.id === undoId) || null
}

export function dropUndo(dir: string, profileId: string, undoId: string) {
  writeUndos(dir, profileId, listUndos(dir, profileId).filter(u => u.id !== undoId))
}
