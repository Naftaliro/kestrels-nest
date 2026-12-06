// Controller buttons drawn simply (no maker's artwork): round face buttons with their letter,
// rounded shoulder and trigger keys, a plus for the d-pad, and the two small middle buttons
// (Start ☰ and View ⧉). Face buttons carry the colours most pads print them in, from the
// Mocha palette.

import type { Glyph as GlyphId } from './hints'

const FACE: Record<'A' | 'B' | 'X' | 'Y', string> = {
  A: 'bg-mocha-green text-hub-crust',
  B: 'bg-mocha-red text-hub-crust',
  X: 'bg-mocha-blue text-hub-crust',
  Y: 'bg-mocha-yellow text-hub-crust',
}

const NAMES: Record<GlyphId, string> = {
  dpad: 'D-pad', dpadX: 'D-pad left or right', A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT',
  menu: 'Start', view: 'View', steam: 'Steam',
}

export function glyphName(g: GlyphId): string { return NAMES[g] }

export function Glyph({ g }: { g: GlyphId }) {
  if (g === 'A' || g === 'B' || g === 'X' || g === 'Y') {
    return <span aria-hidden className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-[12px] font-bold leading-none ${FACE[g]}`}>{g}</span>
  }
  if (g === 'LB' || g === 'RB' || g === 'LT' || g === 'RT') {
    // shoulders are flat keys, triggers taller and rounder at the top
    const shape = g[1] === 'B' ? 'rounded-md h-5' : 'rounded-t-xl rounded-b-md h-6'
    return <span aria-hidden className={`inline-flex items-center justify-center min-w-[30px] px-1.5 ${shape} bg-hub-border text-hub-text text-[11px] font-bold leading-none`}>{g}</span>
  }
  if (g === 'steam') {
    return <span aria-hidden className="inline-flex items-center justify-center h-5 px-1.5 rounded-md bg-hub-border text-hub-text text-[10px] font-bold tracking-wide leading-none">STEAM</span>
  }
  return (
    <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" className="text-hub-text flex-shrink-0">
      {g === 'dpad' && (
        <path fill="currentColor" d="M9 2.5h6a1 1 0 0 1 1 1V8h4.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H16v4.5a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V16H3.5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1H8V3.5a1 1 0 0 1 1-1z" opacity="0.9" />
      )}
      {g === 'dpadX' && (<>
        <path fill="currentColor" opacity="0.35" d="M9 2.5h6a1 1 0 0 1 1 1V8H8V3.5a1 1 0 0 1 1-1zM8 16h8v4.5a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z" />
        <path fill="currentColor" d="M3.5 8h17a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      </>)}
      {g === 'menu' && (<>
        <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.25" />
        <path d="M7.5 8.5h9M7.5 12h9M7.5 15.5h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </>)}
      {g === 'view' && (<>
        <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.25" />
        <path d="M10 13H7.5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1H13a1 1 0 0 1 1 1v3" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <rect x="10" y="11" width="7.5" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </>)}
    </svg>
  )
}
