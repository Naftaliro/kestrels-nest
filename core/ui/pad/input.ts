// What a controller is pressing, read from the Gamepad API's "standard" layout
// (https://w3c.github.io/gamepad/#remapping): Xbox pads, PlayStation pads and the Steam Deck
// (through Steam Input, which shows it to programs as an Xbox pad) all come out the same.
// Pure: a pad's buttons and axes in, actions out.

export type PadAction =
  | 'up' | 'down' | 'left' | 'right'
  // A, B, X, Y
  | 'activate' | 'back' | 'primary' | 'secondary'
  // LB, RB
  | 'prevTab' | 'nextTab'
  // Start (the ☰ button), View / Select (the ⧉ button)
  | 'menu' | 'home'

export const DIRECTIONS: PadAction[] = ['up', 'down', 'left', 'right']

// standard layout index -> action. 6/7 (LT/RT) are analog and scroll (scrollSpeed); 10/11 (stick
// clicks) and 16 (the Xbox / Steam button, which Steam keeps for itself) do nothing here
export const BUTTONS: Record<number, PadAction> = {
  0: 'activate', 1: 'back', 2: 'primary', 3: 'secondary',
  4: 'prevTab', 5: 'nextTab',
  8: 'home', 9: 'menu',
  12: 'up', 13: 'down', 14: 'left', 15: 'right',
}

export const LT = 6
export const RT = 7

// Left stick: it counts as pushed past STICK_PRESS of the way out (measured round, not per
// axis, so a diagonal push isn't easier), and stays pushed until it comes back under
// STICK_RELEASE. The gap stops a stick resting near the line from flickering on and off
export const STICK_PRESS = 0.5
export const STICK_RELEASE = 0.35
// triggers and the right stick: below this nothing scrolls (triggers rest at 0, worn sticks drift)
export const TRIGGER_DEAD = 0.12
export const RIGHT_STICK_DEAD = 0.25
// px per second at full press
export const SCROLL_MAX = 2200

// the left stick as a direction. `wasPushed`: whether it counted as pushed on the last read
// (for the release threshold)
export function stickDirection(x: number, y: number, wasPushed = false): PadAction | null {
  const mag = Math.hypot(x || 0, y || 0)
  if (mag < (wasPushed ? STICK_RELEASE : STICK_PRESS)) return null
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left'
  return y > 0 ? 'down' : 'up'
}

type PadLike = { mapping?: string; buttons: ReadonlyArray<{ pressed: boolean; value?: number }>; axes: ReadonlyArray<number> }

// Only real controllers. Racing wheels, pedals and flight sticks show up as gamepads too, with
// no standard mapping and axes that rest far from the middle (a wheel's pedal axis sits at -1):
// read as a stick held up, they'd move the focus by themselves
export function isController(pad: PadLike): boolean {
  return pad.mapping === 'standard'
}

// per pad: `stick` turns the stick on only after it has been seen at rest once, so a stick that
// drifts or is held at start doesn't run off; `pushed` is the stick's last state (hysteresis)
export interface StickMemory { stick: boolean; pushed?: boolean }

// The buttons and stick held on a controller
export function pressedOf(pad: PadLike, armed?: StickMemory): Set<PadAction> {
  const s = new Set<PadAction>()
  if (!isController(pad)) return s
  pad.buttons.forEach((b, i) => { if (b?.pressed && BUTTONS[i]) s.add(BUTTONS[i]) })
  const stick = stickDirection(pad.axes[0] ?? 0, pad.axes[1] ?? 0, armed?.pushed)
  if (armed) {
    if (!stick) armed.stick = true
    armed.pushed = !!stick && armed.stick
  }
  if (stick && (!armed || armed.stick)) s.add(stick)
  return s
}

// how far one analog input (0..1) scrolls in `ms` milliseconds: nothing in the dead zone, then
// a curve, so a light press reads slowly and a full press moves fast
export function scrollSpeed(value: number, dead = TRIGGER_DEAD): number {
  const v = Math.min(1, Math.abs(value || 0))
  if (v <= dead) return 0
  const t = (v - dead) / (1 - dead)
  return SCROLL_MAX * Math.pow(t, 1.6)
}

// pixels to scroll this frame (down is positive): RT down, LT up, the right stick either way
export function scrollDelta(pad: PadLike, ms: number): number {
  if (!isController(pad)) return 0
  const lt = pad.buttons[LT]?.value ?? (pad.buttons[LT]?.pressed ? 1 : 0)
  const rt = pad.buttons[RT]?.value ?? (pad.buttons[RT]?.pressed ? 1 : 0)
  const ry = pad.axes[3] ?? 0
  const perSecond = scrollSpeed(rt) - scrollSpeed(lt) + Math.sign(ry) * scrollSpeed(ry, RIGHT_STICK_DEAD)
  return perSecond * Math.min(ms, 100) / 1000
}
