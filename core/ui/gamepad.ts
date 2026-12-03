// A controller works the app like a keyboard (Steam Deck in Game Mode, a pad on a TV PC):
// d-pad or left stick moves (arrow keys inside lists, tab bars and choices, else the next or
// previous control), A clicks, B is Escape (closes a dialog or the setup guide), LB/RB switch
// the game page's tabs. Focus rings show where you are. The mapping is pure and tested; the
// hook polls the Gamepad API only while a pad is connected.

import { useEffect } from 'react'
import { FOCUSABLE } from './ds/logic'

export type PadAction = 'up' | 'down' | 'left' | 'right' | 'activate' | 'back' | 'prevTab' | 'nextTab'

// the "standard" gamepad layout (https://w3c.github.io/gamepad/#remapping)
const BUTTONS: Record<number, PadAction> = {
  0: 'activate', 1: 'back', 4: 'prevTab', 5: 'nextTab', 12: 'up', 13: 'down', 14: 'left', 15: 'right',
}

export const STICK_DEADZONE = 0.6
export const REPEAT_FIRST_MS = 400
export const REPEAT_MS = 120

// the left stick as a d-pad direction, or null inside the dead zone
export function stickDirection(x: number, y: number, dead = STICK_DEADZONE): PadAction | null {
  if (Math.abs(x) < dead && Math.abs(y) < dead) return null
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left'
  return y > 0 ? 'down' : 'up'
}

export interface PadState { held: Set<PadAction>; since: Map<PadAction, number>; last: Map<PadAction, number> }
export const freshPad = (): PadState => ({ held: new Set(), since: new Map(), last: new Map() })

// Which actions fire on this poll: on press, then (for directions) repeating while held, like a
// key held down. Buttons that click or close fire once per press
export function padActions(state: PadState, pressed: Set<PadAction>, now: number): PadAction[] {
  const out: PadAction[] = []
  for (const a of pressed) {
    if (!state.held.has(a)) {
      out.push(a)
      state.since.set(a, now)
      state.last.set(a, now)
    } else if (['up', 'down', 'left', 'right'].includes(a)) {
      const since = state.since.get(a) ?? now
      const last = state.last.get(a) ?? now
      if (now - since >= REPEAT_FIRST_MS && now - last >= REPEAT_MS) { out.push(a); state.last.set(a, now) }
    }
  }
  state.held = new Set(pressed)
  return out
}

type PadLike = { mapping?: string; buttons: ReadonlyArray<{ pressed: boolean }>; axes: ReadonlyArray<number> }

// Only real controllers. Racing wheels, pedals and flight sticks show up as gamepads too, with
// no standard mapping and axes that rest far from the middle (a wheel's pedal axis sits at -1):
// read as a stick held up, they'd move the focus by themselves
export function isController(pad: PadLike): boolean {
  return pad.mapping === 'standard'
}

// The buttons and stick held on a controller. `armed` (per pad) turns the stick on only after
// it has been seen at rest once, so a stick that drifts or is held at start doesn't scroll away
export function pressedOf(pad: PadLike, armed?: { stick: boolean }): Set<PadAction> {
  const s = new Set<PadAction>()
  if (!isController(pad)) return s
  pad.buttons.forEach((b, i) => { if (b?.pressed && BUTTONS[i]) s.add(BUTTONS[i]) })
  const stick = stickDirection(pad.axes[0] ?? 0, pad.axes[1] ?? 0)
  if (armed && !stick) armed.stick = true
  if (stick && (!armed || armed.stick)) s.add(stick)
  return s
}

// Settings > Controller: on unless turned off (a missing setting means on)
export function controllerOn(settings: { controllerSupport?: boolean } | null | undefined): boolean {
  return settings?.controllerSupport !== false
}

// the switch, read by the running hook (set from the saved setting at start and by Settings)
let enabled = true
const listeners = new Set<() => void>()
export function setControllerSupport(on: boolean) {
  enabled = on
  listeners.forEach(fn => fn())
}
export const controllerSupport = () => enabled

const ARROW: Partial<Record<PadAction, string>> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }

function key(target: EventTarget, k: string): boolean {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
  target.dispatchEvent(e)
  return e.defaultPrevented
}

// the next or previous control in reading order, inside the topmost dialog when one is open
function moveFocus(backwards: boolean) {
  const modals = document.querySelectorAll<HTMLElement>('[aria-modal="true"]')
  const scope: ParentNode = modals[modals.length - 1] || document
  const items = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(x => x.offsetParent !== null && x.tabIndex >= 0)
  if (!items.length) return
  const i = items.indexOf(document.activeElement as HTMLElement)
  const next = i < 0 ? (backwards ? items.length - 1 : 0) : (i + (backwards ? -1 : 1) + items.length) % items.length
  items[next].focus()
  items[next].scrollIntoView({ block: 'nearest' })
}

function run(action: PadAction) {
  const active = (document.activeElement as HTMLElement | null) || document.body
  if (ARROW[action]) {
    // lists, tab bars and choice groups handle arrows themselves; elsewhere arrows move focus
    if (active !== document.body && key(active, ARROW[action]!)) return
    moveFocus(action === 'up' || action === 'left')
  } else if (action === 'activate') {
    if (active !== document.body) active.click()
    else moveFocus(false)
  } else if (action === 'back') {
    key(document.activeElement || document, 'Escape')
  } else {
    const tab = document.querySelector<HTMLElement>('[role=tab][aria-selected=true]')
    if (tab) key(tab, action === 'prevTab' ? 'ArrowLeft' : 'ArrowRight')
  }
}

export function useGamepad() {
  useEffect(() => {
    let frame = 0
    const state = freshPad()
    const armed = new Map<string, { stick: boolean }>()
    const poll = () => {
      if (!enabled) { frame = 0; return }
      const pads = navigator.getGamepads?.() || []
      const pressed = new Set<PadAction>()
      for (const p of pads) {
        if (!p?.connected) continue
        const key = `${p.index}:${p.id}`
        if (!armed.has(key)) armed.set(key, { stick: false })
        for (const a of pressedOf(p, armed.get(key))) pressed.add(a)
      }
      for (const a of padActions(state, pressed, performance.now())) run(a)
      frame = requestAnimationFrame(poll)
    }
    const anyController = () => [...(navigator.getGamepads?.() || [])].some(p => p?.connected && isController(p))
    const start = () => { if (enabled && !frame && anyController()) frame = requestAnimationFrame(poll) }
    const stop = () => {
      if (enabled && anyController()) return
      cancelAnimationFrame(frame); frame = 0
      state.held.clear()
    }
    const onSwitch = () => (enabled ? start() : stop())
    listeners.add(onSwitch)
    window.addEventListener('gamepadconnected', start)
    window.addEventListener('gamepaddisconnected', stop)
    // the saved switch (off = the pad is left alone, for people who use it for something else)
    void window.hub?.appSettings.get().then((s: { controllerSupport?: boolean } | null) => setControllerSupport(controllerOn(s))).catch(() => undefined)
    start()
    return () => {
      listeners.delete(onSwitch)
      window.removeEventListener('gamepadconnected', start)
      window.removeEventListener('gamepaddisconnected', stop)
      cancelAnimationFrame(frame)
    }
  }, [])
}
