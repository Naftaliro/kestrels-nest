// A controller works the whole app (Steam Deck in Game Mode, a pad on a TV PC):
//   d-pad / left stick  move to the nearest control that way (pad/spatial.ts), inside the
//                       dialog on top when one is open; held, it repeats (pad/repeat.ts)
//   A                   press it (a drop-down list opens a list made for the pad; a text field
//                       asks Steam for its on-screen keyboard)
//   B                   close the dialog or menu, else go back a level (a server page to its
//                       list, a game or Settings to the library)
//   X / Y               the screen's main / second button (Play, Share, a dialog's OK...)
//   LB / RB             previous / next tab
//   LT / RT, right stick  scroll
//   Start (☰)           Settings, and back again
//   View (⧉)            the library (or, while a message with a button shows, that button)
// The hints along the bottom say which of these do something on the screen in front of you
// (pad/PadHints.tsx). Reading the pad is pure and tested (pad/input.ts, pad/repeat.ts); the
// hook polls the Gamepad API only while a controller is connected.

import { useEffect } from 'react'
import { useShell, type ShellView } from './store'
import { usePad, hintsOn, type GameModeInfo } from './pad/padStore'
import { pressedOf, isController, scrollDelta, type PadAction, type StickMemory } from './pad/input'
import { freshPad, padActions } from './pad/repeat'
import * as dom from './pad/dom'
import type { Dir } from './pad/spatial'

// kept here for older imports and tests
export { stickDirection, pressedOf, isController, type PadAction } from './pad/input'
export { padActions, freshPad, REPEAT_FIRST_MS, REPEAT_MS } from './pad/repeat'

// Settings > Controller: on unless turned off (a missing setting means on)
export function controllerOn(settings: { controllerSupport?: boolean } | null | undefined): boolean {
  return settings?.controllerSupport !== false
}

// the switch, read by the running hook (set from the saved setting at start and by Settings)
let enabled = true
const listeners = new Set<() => void>()
export function setControllerSupport(on: boolean) {
  enabled = on
  if (!on) usePad.getState().feed({ kind: 'mousedown' })
  listeners.forEach(fn => fn())
}
export const controllerSupport = () => enabled

// Steam's keyboard, asked for when A is pressed on a text field. Off Steam it does nothing
// (the main process decides, core/main/platform/gameMode.ts); STEAM + X is always there too
export function askForKeyboard() {
  void Promise.resolve(window.hub?.deck?.keyboard?.()).catch(() => undefined)
}

// the page before Start opened Settings, so Start again goes back there
let beforeSettings: { view: ShellView; gameId: string } | null = null

// after a page change: focus its first control once it's drawn (lazy screens take a moment).
// Only when focus was lost with the old page, unless `always` (Start, View and B take you to
// a page: focus goes onto it even from the sidebar)
let pageChangeByPad = false
function focusSoon(always = false) {
  dom.resetMoves()
  setTimeout(() => {
    const a = document.activeElement
    if (always || !a || a === document.body) dom.focusInitial()
  }, 300)
}
function goTo(change: () => void) {
  pageChangeByPad = true
  change()
  pageChangeByPad = false
  focusSoon(true)
}

function run(action: PadAction) {
  const shell = useShell.getState()
  switch (action) {
    case 'up': case 'down': case 'left': case 'right':
      dom.move(action as Dir)
      return
    case 'activate':
      dom.activate({
        choose: s => usePad.setState({ choosing: s }),
        type: el => { el.focus(); askForKeyboard() },
      })
      return
    case 'back':
      if (dom.back()) return
      if (shell.view !== 'library') goTo(shell.openLibrary)
      return
    case 'primary': case 'secondary': {
      const t = dom.actionTarget(action === 'primary' ? 'x' : 'y')
      if (t) { dom.focusEl(t); t.click() }
      return
    }
    case 'prevTab': case 'nextTab':
      dom.switchTab(action === 'nextTab' ? 1 : -1)
      return
    case 'menu':
      if (dom.topModal()) return
      if (shell.view === 'settings') {
        const was = beforeSettings
        beforeSettings = null
        goTo(() => (was?.view === 'game' ? shell.openGame(was.gameId) : shell.openLibrary()))
      } else {
        beforeSettings = { view: shell.view, gameId: shell.gameId }
        goTo(shell.openSettings)
      }
      return
    case 'home':
      // a message with a button showing: View goes to it first
      if (dom.goToMessage()) return
      if (dom.topModal() || shell.view === 'library') return
      goTo(shell.openLibrary)
      return
  }
}

const inTextField = () => dom.isTextField(document.activeElement)

// keeps <html data-input="pad|pointer|keys"> and data-pad-hints in step with the store, for
// the focus ring and the room the hints bar takes (core/ui/index.css)
function syncRoot() {
  const { input, hintsOn: on } = usePad.getState()
  const root = document.documentElement
  root.dataset.input = input.mode
  if (enabled && on && input.mode === 'pad') root.dataset.padHints = '1'
  else delete root.dataset.padHints
}

export function useGamepad() {
  useEffect(() => {
    let frame = 0
    let lastT = 0
    const state = freshPad()
    const armed = new Map<string, StickMemory>()
    const feed = usePad.getState().feed

    const poll = (t: number) => {
      if (!enabled) { frame = 0; return }
      const dt = lastT ? t - lastT : 16
      lastT = t
      const pads = navigator.getGamepads?.() || []
      const pressed = new Set<PadAction>()
      let dy = 0
      let any = false
      for (const p of pads) {
        if (!p?.connected || !isController(p)) continue
        const key = `${p.index}:${p.id}`
        if (!armed.has(key)) armed.set(key, { stick: false })
        for (const a of pressedOf(p, armed.get(key))) pressed.add(a)
        dy += scrollDelta(p, dt)
        if (p.buttons.some(b => b?.pressed)) any = true
      }
      const actions = padActions(state, pressed, performance.now())
      if (actions.length || dy || any) feed({ kind: 'pad' })
      for (const a of actions) run(a)
      if (dy) dom.scrollBy(dy)
      frame = requestAnimationFrame(poll)
    }
    const anyController = () => [...(navigator.getGamepads?.() || [])].some(p => p?.connected && isController(p))
    const start = () => { if (enabled && !frame && anyController()) { lastT = 0; frame = requestAnimationFrame(poll) } }
    const stop = () => {
      if (enabled && anyController()) return
      cancelAnimationFrame(frame); frame = 0
      state.held.clear()
    }
    // Listening costs CPU even with no controller: from the first gamepadconnected listener or
    // getGamepads() call, Chromium polls every pad (1-6% of a core, more with a pad plugged in) for as
    // long as the page is visible. So only listen while it can matter: controller support on,
    // and the window focused (pad input is for the window you're in) or Steam's Game Mode /
    // a Deck, where the app is the screen. Removing the last listener stops the polling.
    let listening = false
    const alwaysOn = () => { const g = usePad.getState().gameMode; return !!(g?.gameMode || g?.deck) }
    const listen = (on: boolean) => {
      if (on === listening) return
      listening = on
      if (on) {
        window.addEventListener('gamepadconnected', start)
        window.addEventListener('gamepaddisconnected', stop)
        start()
      } else {
        window.removeEventListener('gamepadconnected', start)
        window.removeEventListener('gamepaddisconnected', stop)
        cancelAnimationFrame(frame); frame = 0
        state.held.clear()
      }
    }
    const sync = () => listen(enabled && (document.hasFocus() || alwaysOn()))
    // focus moving into a webview blurs the window for a moment: look once it has settled
    const onBlur = () => setTimeout(sync, 0)
    window.addEventListener('focus', sync)
    window.addEventListener('blur', onBlur)
    const onSwitch = () => { syncRoot(); sync() }
    listeners.add(onSwitch)

    // mouse, touch and keyboard take over from the controller (the hints and big ring go)
    const onMove = (e: MouseEvent) => feed({ kind: 'mousemove', x: e.screenX, y: e.screenY })
    const onDown = () => feed({ kind: 'mousedown' })
    const onWheel = () => feed({ kind: 'wheel' })
    const onTouch = () => feed({ kind: 'touch' })
    const onKey = (e: KeyboardEvent) => feed({ kind: 'key', key: e.key, trusted: e.isTrusted, inTextField: inTextField() })
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('touchstart', onTouch, { passive: true })
    window.addEventListener('keydown', onKey, true)
    // data-pad-focus on whatever has focus, for the ring (index.css: :focus alone goes away
    // while the window isn't the active one)
    let marked: Element | null = null
    const mark = () => {
      const a = document.activeElement
      const next = a && a !== document.body && a !== document.documentElement ? a : null
      if (marked === next) return
      marked?.removeAttribute('data-pad-focus')
      next?.setAttribute('data-pad-focus', '')
      marked = next
    }
    const markSoon = () => setTimeout(mark, 0)
    document.addEventListener('focusin', mark)
    document.addEventListener('focusout', markSoon)
    const unsub = usePad.subscribe(syncRoot)
    syncRoot()
    // another page (a game opened, the library, Settings): with the controller in hand, focus
    // its first control, so A works straight away and the ring shows where you are
    const unsubShell = useShell.subscribe((s, was) => {
      if (s.view === was.view && s.gameId === was.gameId) return
      if (pageChangeByPad) return
      if (usePad.getState().input.mode === 'pad') focusSoon()
      else dom.resetMoves()
    })

    // the saved switches (off = the pad is left alone, for people who use it for something else)
    void Promise.resolve(window.hub?.appSettings.get()).then((s: { controllerSupport?: boolean; controllerHints?: boolean } | null) => {
      usePad.setState({ hintsOn: hintsOn(s) })
      setControllerSupport(controllerOn(s))
    }).catch(() => undefined)
    // Steam's Game Mode (or a Steam Deck): the controller is how the app is used, so its hints
    // and focus ring show from the start, on the first control
    void Promise.resolve(window.hub?.deck?.info?.()).then((info: GameModeInfo | undefined) => {
      if (!info) return
      usePad.setState({ gameMode: info })
      sync()
      if (info.gameMode || info.deck) {
        feed({ kind: 'pad' })
        setTimeout(() => { if (usePad.getState().input.mode === 'pad' && (!document.activeElement || document.activeElement === document.body)) dom.focusInitial() }, 800)
      }
    }).catch(() => undefined)

    sync()
    return () => {
      listeners.delete(onSwitch)
      listen(false)
      window.removeEventListener('focus', sync)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('focusin', mark)
      document.removeEventListener('focusout', markSoon)
      unsub()
      unsubShell()
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('touchstart', onTouch)
      window.removeEventListener('keydown', onKey, true)
      cancelAnimationFrame(frame)
      frame = 0
    }
  }, [])
}
