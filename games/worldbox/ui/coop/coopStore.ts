// The live world for the co-op screens: the map pictures (as canvases), the latest state and the
// power list, for the host's own view and for a guest's. Kept outside React so map updates
// several times a second don't re-render the page; the map view redraws from here.
// From WorldBox Studio's coopStore.ts.

import type { Catalog } from '../../shared/coop/rules'
import { call, listen } from '../api'

export type CoopWho = 'host' | 'guest'
export interface MapPush { who: CoopWho; layer: number; w: number; h: number; blocks: { x: number; y: number; w: number; h: number; rgba: Uint8Array }[] }

export interface CoopWorld {
  layers: (HTMLCanvasElement | null)[]
  state: Record<string, unknown> | null
  catalog: Catalog | null
  version: number
}

const empty = (version = 0): CoopWorld => ({ layers: [null, null], state: null, catalog: null, version })
const worlds: Record<CoopWho, CoopWorld> = { host: empty(), guest: empty() }
const listeners = new Set<() => void>()
const bump = (who: CoopWho) => { worlds[who].version++; for (const l of listeners) l() }

export const coopWorld = (who: CoopWho) => worlds[who]
export function subscribeCoop(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } }

/** Paint blocks onto the layer's canvas. The game's row 0 is the bottom of the map; a canvas's is the top. */
export function applyMap(m: MapPush) {
  if (m.who !== 'host' && m.who !== 'guest') return
  const W = worlds[m.who]
  let c = W.layers[m.layer]
  if (!c || c.width !== m.w || c.height !== m.h) {
    c = document.createElement('canvas')
    c.width = m.w
    c.height = m.h
    W.layers[m.layer] = c
  }
  const ctx = c.getContext('2d')
  if (!ctx) return
  for (const b of m.blocks) {
    if (b.w < 1 || b.h < 1 || b.rgba.length < b.w * b.h * 4) continue
    const img = ctx.createImageData(b.w, b.h)
    const row = b.w * 4
    for (let y = 0; y < b.h; y++) img.data.set(b.rgba.subarray(y * row, (y + 1) * row), (b.h - 1 - y) * row)
    ctx.putImageData(img, b.x, m.h - b.y - b.h)
  }
  bump(m.who)
}

export function setState(who: CoopWho, state: Record<string, unknown> | null) { worlds[who].state = state; bump(who) }
export function setCatalog(who: CoopWho, catalog: Catalog | null) { worlds[who].catalog = catalog; bump(who) }

export function resetWorld(who: CoopWho) {
  worlds[who] = empty(worlds[who].version + 1)
  for (const l of listeners) l()
}

/** Load what the main side already has (the screen opened after the world arrived). */
export async function loadWorld(who: CoopWho) {
  const w = await call<{ maps: MapPush[]; state: Record<string, unknown> | null; catalog: Catalog | null }>('coop:world', who).catch(() => null)
  if (!w?.success) return
  for (const m of w.maps) applyMap(m)
  worlds[who].state = w.state
  worlds[who].catalog = w.catalog
  bump(who)
}

let wired = false
/** Listen for world updates once, for the life of the window. */
export function wireCoop() {
  if (wired) return
  wired = true
  listen('coop:map', applyMap)
  listen('coop:state', (m: { who: CoopWho; state: Record<string, unknown> }) => setState(m.who, m.state))
  listen('coop:hello', (m: { who: CoopWho; catalog: Catalog | null }) => {
    // a new world: its picture arrives next
    worlds[m.who].layers = [null, null]
    setCatalog(m.who, m.catalog)
  })
}
