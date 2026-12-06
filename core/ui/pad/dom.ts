// The controller's side of the page: what it can move to, where focus goes, what A, B, X, Y,
// LB/RB and the triggers do to the control or page in front of them. The choices themselves
// (which neighbour, which hints) are the pure modules next to this; this file only reads the
// page and acts on it.
//
// Page conventions the controller uses (all optional, plain data attributes):
//   data-pad="x" / data-pad="y"  the button X or Y presses on this screen (X falls back to the
//                                focused card's, dialog's or page's primary button)
//   data-pad-back                the "Back" button B presses (a server page's back arrow)
//   data-pad-tabs                the tab bar LB/RB switch (else the first one on the page)
//   data-pad-initial             where focus starts when nothing has it
//   data-pad-group               a box whose primary button X presses when focus is inside it
//   data-pad-skip                never moved to with the controller

import { FOCUSABLE } from '../ds/logic'
import { pickNeighbour, edgeOrigin, intersects, isAhead, gapAcross, REVERSE, type Box, type Dir } from './spatial'
import type { FocusKind, HintContext } from './hints'

const ROLES = '[role=tab],[role=radio],[role=option],[role=menuitem],[role=menuitemradio],[role=switch],[role=checkbox]'
export const PAD_FOCUSABLE = `${FOCUSABLE},summary,${ROLES}`
const NATIVE = /^(BUTTON|INPUT|SELECT|TEXTAREA|A|SUMMARY)$/

const TEXT_TYPES = new Set(['', 'text', 'search', 'password', 'email', 'url', 'number', 'tel', 'time', 'date', 'datetime-local', 'month', 'week'])

export function isTextField(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled
  return el instanceof HTMLInputElement && TEXT_TYPES.has(el.type) && !el.readOnly && !el.disabled
}

export function focusKind(el: Element | null): FocusKind {
  if (!el || el === document.body) return 'none'
  if (el instanceof HTMLSelectElement) return 'select'
  if (el instanceof HTMLInputElement && el.type === 'range') return 'range'
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return 'toggle'
  if (el.getAttribute('role') === 'switch' || el.getAttribute('role') === 'checkbox') return 'toggle'
  if (isTextField(el)) return 'text'
  return 'button'
}

// ── what the controller can reach ───────────────────────────────────────────

// the dialog (or menu, or setup guide) on top, which keeps the controller inside it. The one
// holding focus wins; else the last one in the page (opened last)
export function topModal(): HTMLElement | null {
  const modals = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter(m => m.getClientRects().length > 0)
  if (!modals.length) return null
  const active = document.activeElement
  return modals.filter(m => m.contains(active)).pop() || modals[modals.length - 1]
}

const scopeRoot = (): ParentNode => topModal() || document

function shown(el: Element): boolean {
  if (el.closest('[inert],[aria-hidden="true"],[data-pad-skip]')) return false
  if (el.getClientRects().length === 0) return false
  return getComputedStyle(el).visibility !== 'hidden'
}

function enabled(el: Element): boolean {
  if ((el as HTMLButtonElement).disabled) return false
  return !el.closest('fieldset:disabled')
}

// in reach of the d-pad: visible, enabled, and either in the Tab order or a control that's
// left out of it only because its group is one Tab stop (game tabs, the sidebar's games,
// choices in a radio group)
// A web page shown inside the app (PZ's Steam Workshop browser) is left out: inside it the
// controller can't move, and it could keep focus where the app no longer hears the pad. Its
// mouse (the Deck's right trackpad) works it; the app's own search and buttons around it are in
export function reachable(el: HTMLElement): boolean {
  if (el.tagName === 'WEBVIEW') return false
  if (!enabled(el) || !shown(el)) return false
  if (el.tabIndex < 0 && !NATIVE.test(el.tagName) && !el.matches(ROLES)) return false
  return true
}

export function candidates(scope: ParentNode = scopeRoot()): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>(PAD_FOCUSABLE)].filter(reachable)
}

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })

// where a control is on screen. A visually hidden input (a radio drawn as a card) is where its
// label is
export function rectOf(el: Element): Box {
  const r = el.getBoundingClientRect()
  if (r.width < 4 && r.height < 4) {
    const label = el.closest('label')
    if (label) return toBox(label.getBoundingClientRect())
  }
  return toBox(r)
}

const windowBox = (): Box => ({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight })

function scrollsY(e: Element): boolean {
  const cs = getComputedStyle(e)
  return /(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1
}

// the part of the window an element can be seen in: the window, cut down by every box around it
// that scrolls or clips
export function visibleArea(el: Element): Box {
  const out = windowBox()
  for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
    const cs = getComputedStyle(e)
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
    const r = e.getBoundingClientRect()
    out.left = Math.max(out.left, r.left); out.top = Math.max(out.top, r.top)
    out.right = Math.min(out.right, r.right); out.bottom = Math.min(out.bottom, r.bottom)
  }
  return out
}

// ── focus ────────────────────────────────────────────────────────────────────

// the last move, so the opposite move goes straight back (right into the page then left lands
// on the same game in the sidebar, not the one nearest by distance)
let lastMove: { to: HTMLElement; from: HTMLElement; dir: Dir } | null = null
// where the controller's focus last was, for when that control goes away (a toast that timed
// out, a list that changed): the next move starts from there. Not when it's still there and
// focus just left it (a click elsewhere): then it's a fresh start
let lastBox: Box | null = null
let lastEl: HTMLElement | null = null

export function focusEl(el: HTMLElement) {
  el.focus({ preventScroll: true })
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  lastBox = rectOf(el)
  lastEl = el
}

function focused(): HTMLElement | null {
  const a = document.activeElement as HTMLElement | null
  return a && a !== document.body && a !== document.documentElement && document.contains(a) ? a : null
}

// Nothing has focus (or a whole page or heading does): where the controller starts. In a
// dialog, its primary button or first control; on a page, the marked start, else the first
// primary button in sight, else the first control in sight
export function focusInitial(): HTMLElement | null {
  const modal = topModal()
  const items = candidates(modal || document)
  if (!items.length) return null
  const view = windowBox()
  const inSight = items.filter(el => intersects(rectOf(el), view))
  const marked = inSight.find(el => el.hasAttribute('data-pad-initial'))
  let pick: HTMLElement | undefined
  if (modal) {
    pick = marked || items.find(el => el.dataset.variant === 'primary') || items.find(el => el.getAttribute('aria-label') !== 'Close') || items[0]
  } else {
    const main = document.querySelector('main')
    const inMain = inSight.filter(el => main?.contains(el))
    pick = marked || inMain.find(el => el.dataset.variant === 'primary') || inMain[0] || inSight[0] || items[0]
  }
  focusEl(pick)
  return pick
}

// a big box that holds focus only so the keyboard starts there (the page, a heading): moving
// from it is moving from "nowhere"
function isPlaceholder(el: HTMLElement): boolean {
  if (el.matches(PAD_FOCUSABLE)) return false
  const r = el.getBoundingClientRect()
  return r.width * r.height > window.innerWidth * window.innerHeight * 0.4
}

export function move(dir: Dir) {
  const active = focused()
  // a slider: left and right move its value, up and down leave it
  if (active instanceof HTMLInputElement && active.type === 'range' && (dir === 'left' || dir === 'right')) { nudge(active, dir === 'right' ? 1 : -1); return }

  const modal = topModal()
  const items = candidates(modal || document)
  if (!items.length) return
  let origin: Box | null = null
  if (active && (!modal || modal.contains(active)) && !isPlaceholder(active)) {
    // the opposite of the last move goes back where it came from
    if (lastMove && lastMove.to === active && lastMove.dir === REVERSE[dir] && items.includes(lastMove.from)) {
      const back = lastMove.from
      lastMove = { to: back, from: active, dir }
      focusEl(back)
      return
    }
    origin = rectOf(active)
    const area = visibleArea(active)
    if (!intersects(origin, area)) origin = edgeOrigin(area, origin, dir)
  } else if (!active && lastBox && !modal && lastEl && !lastEl.isConnected) {
    origin = lastBox
  }
  if (!origin) { focusInitial(); return }
  // The part of the window we're in first (the page, the sidebar, the title bar; a pop-up over
  // the page, like a toast, counts as part of the page). Another part only when it lies that
  // way (the sidebar is left of the page, the title bar above it) and the move there is
  // straight while staying would mean going off at an angle: down at the bottom of the page
  // doesn't drop into the sidebar, and left from the middle of the page goes into the sidebar
  // rather than up to a tab
  const region = active ? regionOf(active) : null
  const from = region ? toBox(region.getBoundingClientRect()) : null
  const inside = (a: Box, b: Box) => a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1
  const relations = new Map<Element, 'same' | 'that-way' | 'no'>()
  const relation = (el: HTMLElement) => {
    const r = regionOf(el)
    if (!from || !r || r === region) return 'same'
    if (!relations.has(r)) {
      const to = toBox(r.getBoundingClientRect())
      relations.set(r, inside(to, from) ? 'same' : inside(from, to) || isAhead(from, to, dir) ? 'that-way' : 'no')
    }
    return relations.get(r)!
  }
  const self = (list: HTMLElement[]) => (active ? list.indexOf(active) : -1)
  const inLine = (el: HTMLElement) => gapAcross(origin!, rectOf(el), dir) === 0
  const local = items.filter(el => el === active || relation(el) === 'same')
  const li = pickNeighbour(origin, local.map(rectOf), dir, self(local))
  let target: HTMLElement | null = li >= 0 ? local[li] : null
  if (!target || !inLine(target)) {
    const near = items.filter(el => el === active || relation(el) !== 'no')
    const gi = pickNeighbour(origin, near.map(rectOf), dir, self(near))
    const other = gi >= 0 ? near[gi] : null
    if (other && (!target || inLine(other))) target = other
  }
  if (!target) return
  if (active) lastMove = { to: target, from: active, dir }
  focusEl(target)
}

// the window's parts, for move(): marked ones, the sidebar (nav), the page (main), a dialog
const REGION = '[data-pad-region],nav,main,[role=dialog],[aria-modal="true"]'
function regionOf(el: Element): Element | null {
  return el.closest(REGION)
}

// a slider's value one step up or down, told to the page as if dragged
function nudge(el: HTMLInputElement, step: 1 | -1) {
  if (step > 0) el.stepUp(); else el.stepDown()
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

// ── the buttons ──────────────────────────────────────────────────────────────

export function sendKey(target: EventTarget, key: string): boolean {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  target.dispatchEvent(e)
  return e.defaultPrevented
}

// A: press what has focus. A drop-down list opens the controller's list (onChoose); a field you
// type in asks for Steam's keyboard (onType)
export function activate(on: { choose: (s: HTMLSelectElement) => void; type: (el: HTMLElement) => void }) {
  const el = focused()
  if (!el || isPlaceholder(el) || (topModal() && !topModal()!.contains(el))) { focusInitial(); return }
  if (el instanceof HTMLSelectElement) { on.choose(el); return }
  if (isTextField(el)) { on.type(el); return }
  if (el instanceof HTMLInputElement && el.type === 'range') return
  el.click()
}

// a message (toast) with a button: the newest one's first button; else a message that stays
// until it's closed (a problem): its close button. View goes there, B comes back
let beforeMessage: HTMLElement | null = null
export function messageButton(): HTMLElement | null {
  if (topModal()) return null
  const toasts = [...document.querySelectorAll<HTMLElement>('[data-toast]')].reverse()
  for (const t of toasts) {
    const action = [...t.querySelectorAll<HTMLElement>('[data-toast-action]')].find(reachable)
    if (action) return action
  }
  for (const t of toasts) {
    if (!t.hasAttribute('data-toast-stays')) continue
    const close = [...t.querySelectorAll<HTMLElement>('button')].find(reachable)
    if (close) return close
  }
  return null
}
export function goToMessage(): boolean {
  const b = messageButton()
  if (!b) return false
  const a = focused()
  if (!a?.closest('[data-toast]')) beforeMessage = a
  focusEl(b)
  return true
}

// B: close the dialog or menu on top (its own Back button first: the setup guide goes back a
// step), else the page's back button. Returns false when there was nothing to go back from
// here (the caller then goes to the library)
export function back(): boolean {
  const modal = topModal()
  if (modal) {
    const own = [...modal.querySelectorAll<HTMLElement>('[data-pad-back]')].find(reachable)
    if (own) { own.click(); return true }
    const a = focused()
    sendKey(a && modal.contains(a) ? a : document, 'Escape')
    return true
  }
  // in a message: back to where you were
  if (focused()?.closest('[data-toast]')) {
    const was = beforeMessage
    beforeMessage = null
    if (was?.isConnected && reachable(was)) focusEl(was); else focusInitial()
    return true
  }
  const pageBack = pageBackButton()
  if (pageBack) { pageBack.click(); return true }
  return false
}

function pageBackButton(): HTMLElement | null {
  const main = document.querySelector('main')
  return main ? [...main.querySelectorAll<HTMLElement>('[data-pad-back]')].find(reachable) || null : null
}

// the tab bar LB/RB switch: the one focus is in, else the marked one, else the first in the
// dialog or page
export function tabBar(): HTMLElement | null {
  const modal = topModal()
  const own = focused()?.closest<HTMLElement>('[role=tablist]')
  if (own && (!modal || modal.contains(own)) && shown(own)) return own
  const root: ParentNode = modal || document.querySelector('main') || document
  const lists = [...root.querySelectorAll<HTMLElement>('[role=tablist]')].filter(l => shown(l) && l.querySelector('[role=tab]'))
  return lists.find(l => l.hasAttribute('data-pad-tabs')) || lists[0] || null
}

export function switchTab(step: 1 | -1) {
  const list = tabBar()
  if (!list) return
  const tabs = [...list.querySelectorAll<HTMLElement>('[role=tab]')].filter(t => enabled(t) && shown(t))
  if (!tabs.length) return
  const i = tabs.findIndex(t => t.getAttribute('aria-selected') === 'true')
  const n = tabs.length
  const next = i < 0 ? (step > 0 ? 0 : n - 1) : (i + step + n) % n
  const target = tabs[next]
  target.click()
  // the bar may draw itself again: focus the new tab once it has
  requestAnimationFrame(() => {
    const again = (target.id && document.getElementById(target.id)) || (document.contains(target) ? target : null)
    if (again) focusEl(again)
  })
}

// what LT/RT and the right stick scroll: the box around what has focus, else the dialog's, else
// the page's biggest scrolling box
export function scrollTarget(): HTMLElement | null {
  const modal = topModal()
  const a = focused()
  for (let e: HTMLElement | null = a && (!modal || modal.contains(a)) ? a : null; e && e !== document.body; e = e.parentElement) {
    if (scrollsY(e)) return e
  }
  const root = modal || document.querySelector('main')
  if (!root) return null
  let best: HTMLElement | null = scrollsY(root) ? root : null
  for (const e of root.querySelectorAll<HTMLElement>('*')) {
    if (!scrollsY(e) || !shown(e)) continue
    if (!best || e.clientHeight * e.clientWidth > best.clientHeight * best.clientWidth) best = e
  }
  return best
}

let carry = 0
export function scrollBy(dy: number) {
  const t = scrollTarget()
  if (!t) return
  carry += dy
  const whole = Math.trunc(carry)
  if (!whole) return
  carry -= whole
  t.scrollTop += whole
}

// what X (main) or Y (second) presses here
export function actionTarget(which: 'x' | 'y'): HTMLElement | null {
  const modal = topModal()
  const root: ParentNode = modal || document.querySelector('main') || document
  const usable = (el: HTMLElement) => reachable(el) && el.getAttribute('aria-disabled') !== 'true'
  const explicit = [...root.querySelectorAll<HTMLElement>(`[data-pad="${which}"]`)].filter(usable)
  const a = focused()
  // the one closest around the focus, else the first
  const near = explicit.find(el => a && el.closest('[data-pad-group],article,section') === a.closest('[data-pad-group],article,section'))
  if (explicit.length) return near || explicit[0]
  if (which === 'y') return null
  const primaries = (r: ParentNode) => [...r.querySelectorAll<HTMLElement>('[data-variant="primary"]')].filter(usable)
  const group = a?.closest<HTMLElement>('[data-pad-group],article,[role=dialog]')
  if (group && root.contains(group)) {
    const own = primaries(group)[0]
    if (own) return own
  }
  if (modal) return primaries(modal)[0] || null
  // on the sidebar or title bar, X has nothing of the page's to press
  if (a && !(root as Element).contains?.(a)) return null
  const view = windowBox()
  return primaries(root).find(el => intersects(rectOf(el), view)) || null
}

export function nameOf(el: HTMLElement | null): string | null {
  if (!el) return null
  const by = el.getAttribute('aria-labelledby')?.split(' ').map(id => document.getElementById(id)?.innerText?.trim()).filter(Boolean).join(' ')
  return el.getAttribute('aria-label') || by || el.innerText || el.getAttribute('title') || null
}

// what the hints along the bottom should say about the screen right now
export function hintContext(view: HintContext['view'], steamKeyboard: boolean): HintContext {
  const modal = !!topModal()
  const a = focused()
  return {
    focus: a && !isPlaceholder(a) ? focusKind(a) : 'none',
    modal,
    back: modal ? null : pageBackButton() ? 'back' : view !== 'library' ? 'library' : null,
    x: nameOf(actionTarget('x')),
    y: nameOf(actionTarget('y')),
    tabs: !!tabBar(),
    scroll: !!scrollTarget(),
    view,
    steamKeyboard,
    message: !modal && !!messageButton(),
  }
}

// a <select>'s value set as if picked by hand (React hears the change)
export function chooseOption(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
  if (setter) setter.call(select, value); else select.value = value
  select.dispatchEvent(new Event('input', { bubbles: true }))
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

// forget the remembered moves (the page changed under them)
export function resetMoves() { lastMove = null; lastBox = null; lastEl = null }
