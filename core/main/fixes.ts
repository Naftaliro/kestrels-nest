// Which of our compatibility fixes (CompatFix) are on, per game: <game data>/fixes.json. A fix
// is only ever turned on or off because the user clicked it; the game's main side does the
// work (GameMain.compatFixes) and the core keeps the list.

import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CompatFix, GameDescriptor, GameMain, CoreContext } from '../../shared/games/types'

function file(ctx: CoreContext): string {
  return join(ctx.dataDir, 'fixes.json')
}

export function fixesOn(ctx: CoreContext): string[] {
  try {
    const j = existsSync(file(ctx)) ? JSON.parse(readFileSync(file(ctx), 'utf-8')) : {}
    return Array.isArray(j.on) ? j.on.filter((x: unknown) => typeof x === 'string') : []
  } catch { return [] }
}

function store(ctx: CoreContext, on: string[]) {
  writeFileSync(file(ctx), JSON.stringify({ on: [...new Set(on)] }, null, 2), 'utf-8')
}

export async function setFix(game: GameDescriptor, main: GameMain | undefined, fixId: unknown, on: unknown, ctx: CoreContext): Promise<{ success: boolean; message?: string; on: string[] }> {
  const fix: CompatFix | undefined = game.compatFixes?.find(f => f.id === fixId)
  const now = fixesOn(ctx)
  if (!fix) return { success: false, message: "That fix isn't there.", on: now }
  if (typeof on !== 'boolean') return { success: false, message: 'Say on or off.', on: now }
  if (on === now.includes(fix.id)) return { success: true, on: now }
  if (!main?.compatFixes) return { success: false, message: "This fix isn't ready yet. It's listed so you know it's coming.", on: now }
  const r = on ? await main.compatFixes.apply(fix.id, ctx) : await main.compatFixes.undo(fix.id, ctx)
  if (!r.success) return { ...r, on: now }
  const next = on ? [...now, fix.id] : now.filter(id => id !== fix.id)
  store(ctx, next)
  return { success: true, ...(r.message ? { message: r.message } : {}), on: next }
}
