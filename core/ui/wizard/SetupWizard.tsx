// The first-run setup guide: finds your games, asks one question ("What do you want to do?")
// and lands you on the right game tab with the next step pointed at. Skippable at every step;
// Settings and the library can open it again.

import { Suspense, useEffect, useRef, useState } from 'react'
import { Gamepad2, Server, Link2, ArrowLeft, ArrowRight, Sparkles, Check } from 'lucide-react'
import type { GameDescriptor } from '../../../shared/games/types'
import type { SetupGoal } from '../../../shared/games/ui'
import { GAMES } from '../../../games/index'
import { gameUi } from '../../../games/ui'
import { BRAND } from '../../../shared/brand'
import { useShell } from '../store'
import { hostPlatform } from '../art'
import { cardInfo } from '../library/libraryState'
import { StatusBadges } from '../library/StatusBadges'
import { GameIcon } from '../library/GameArt'
import { openOnSteam } from '../library/LibraryHome'
import { Button, Stepper, ProgressRow } from '../ds'
import { listIndex } from '../ds/logic'
import { useFocusTrap } from '../ds/Dialog'
import { JoinFlow } from '../join/JoinFlow'
import ErrorBoundary from '../components/ErrorBoundary'
import { GOALS, choicesFor, autoPick, stepsFor, guideFor, type WizardStep } from './wizardLogic'

const GOAL_ICONS: Record<SetupGoal, React.ReactNode> = {
  play: <Gamepad2 size={26} />,
  host: <Server size={26} />,
  join: <Link2 size={26} />,
}

// A row of big choices you can move through with the arrow keys (one Tab stop), like radio buttons
function ChoiceGroup<T extends string>({ label, items, value, onPick, render }: {
  label: string
  items: Array<{ id: T; disabled?: boolean }>
  value: T | null
  onPick: (id: T) => void
  render: (id: T, selected: boolean) => React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role=radio]:not([disabled])') || [])]
    const i = listIndex(els.indexOf(document.activeElement as HTMLButtonElement), els.length, e.key, 'both')
    if (i === null) return
    e.preventDefault()
    els[i].focus()
  }
  const firstEnabled = items.find(x => !x.disabled)?.id
  return (
    <div ref={ref} role="radiogroup" aria-label={label} onKeyDown={onKey} className="grid gap-3">
      {items.map(it => {
        const selected = value === it.id
        return (
          <button key={it.id} role="radio" aria-checked={selected} disabled={it.disabled}
            tabIndex={(value ? selected : it.id === firstEnabled) ? 0 : -1}
            onClick={() => onPick(it.id)}
            className={`w-full text-left rounded-xl border-2 p-4 min-h-[72px] flex items-center gap-4 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              selected ? 'border-hub-accent bg-hub-accent/10' : 'border-hub-border bg-hub-card hover:border-hub-surface2'}`}>
            {render(it.id, selected)}
          </button>
        )
      })}
    </div>
  )
}

export default function SetupWizard() {
  const { summaries, servers, detecting, closeWizard, showGuide, openGame } = useShell()
  const os = hostPlatform()
  const [step, setStep] = useState<WizardStep>('welcome')
  const [goal, setGoal] = useState<SetupGoal | null>(null)
  const [gameId, setGameId] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useFocusTrap(root, true)

  const finish = () => {
    void window.hub.appSettings.set({ setupGuideDone: true }).catch(() => undefined)
    closeWizard()
  }
  const land = (game: GameDescriptor, g: SetupGoal) => {
    finish()
    showGuide(game.id, guideFor(g, game, gameUi(game.id)?.onboarding))
  }

  // Escape skips the whole guide (it can be opened again from Settings)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // a dialog on top of the guide (a join link arrived) gets the Escape, not the guide
      if (e.key !== 'Escape' || document.querySelectorAll('[aria-modal="true"]').length > 1) return
      finish()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // a fresh step: focus its heading, so screen readers and the keyboard start at the top
  useEffect(() => { root.current?.querySelector<HTMLElement>('h1')?.focus() }, [step])

  const choices = goal && goal !== 'join' ? choicesFor(goal, GAMES, summaries, os) : []
  const pickGoal = (g: SetupGoal) => {
    setGoal(g)
    if (g === 'join') { setStep('code'); return }
    const only = autoPick(choicesFor(g, GAMES, summaries, os))
    if (only) land(only, g)
    else { setGameId(null); setStep('game') }
  }

  const installedCount = GAMES.filter(g => summaries[g.id]?.installed).length
  const steps = stepsFor(goal)

  return (
    <div ref={root} role="dialog" aria-modal="true" aria-labelledby="wizard-title"
      className="pad-room fixed inset-x-0 bottom-0 top-10 z-40 bg-hub-base overflow-y-auto fade-in">
      <div className="min-h-full flex flex-col items-center justify-center p-8 max-[900px]:p-4">
        <div className="w-full max-w-2xl space-y-6">
          <div className="flex items-center gap-4 flex-wrap">
            <Stepper steps={steps} current={step} onStep={id => setStep(id as WizardStep)} className="flex-1" />
            <Button variant="ghost" size="sm" onClick={finish}>Skip the guide</Button>
          </div>

          {step === 'welcome' && (
            <section className="space-y-5">
              <div className="space-y-2">
                <h1 id="wizard-title" tabIndex={-1} className="text-2xl font-semibold text-hub-text outline-none flex items-center gap-3">
                  <Sparkles size={24} className="text-hub-accent" aria-hidden /> Welcome to {BRAND.shortName}
                </h1>
                <p className="text-base text-hub-subtext">Servers, mods and configs for your games, without editing a single file. First, here's what's on this computer.</p>
              </div>
              {detecting && !installedCount
                ? <ProgressRow title="Looking for your games" state="running" />
                : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {GAMES.map(g => {
                      const info = cardInfo(g, summaries[g.id], os, servers[g.id])
                      return (
                        <li key={g.id} className="flex items-center gap-3 rounded-xl border border-hub-border bg-hub-card p-3">
                          <GameIcon game={g} size={40} installed={info.installed} />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-hub-text truncate">{g.name}</p>
                            <StatusBadges info={info} className="mt-1" />
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              {/* another app's setup to bring over (Knox Launcher for Project Zomboid) */}
              {GAMES.filter(g => g.status === 'ready').map(g => {
                const Offer = gameUi(g.id)?.ImportOffer
                return Offer ? <ErrorBoundary key={g.id}><Suspense fallback={null}><Offer where="guide" /></Suspense></ErrorBoundary> : null
              })}
              <p className="text-sm text-hub-muted">
                {installedCount ? `Found ${installedCount} game${installedCount === 1 ? '' : 's'} through Steam.` : "Didn't find any of these games through Steam. That's fine: you can still look around, or join a friend."}
              </p>
              <div className="flex justify-end">
                <Button variant="primary" size="lg" iconRight={<ArrowRight size={18} />} onClick={() => setStep('goal')}>Next</Button>
              </div>
            </section>
          )}

          {step === 'goal' && (
            <section className="space-y-5">
              <h1 id="wizard-title" tabIndex={-1} className="text-2xl font-semibold text-hub-text outline-none">What do you want to do?</h1>
              <ChoiceGroup label="What do you want to do?" items={GOALS.map(g => ({ id: g.id }))} value={goal} onPick={pickGoal}
                render={(id, selected) => {
                  const g = GOALS.find(x => x.id === id)!
                  return (
                    <>
                      <span className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${selected ? 'bg-hub-accent text-hub-crust' : 'bg-hub-accent/10 text-hub-accent'}`} aria-hidden>{GOAL_ICONS[id]}</span>
                      <span className="min-w-0">
                        <span className="block text-base font-semibold text-hub-text">{g.title}</span>
                        <span className="block text-sm text-hub-subtext">{g.line}</span>
                      </span>
                    </>
                  )
                }} />
              <div className="flex justify-between">
                <Button variant="ghost" data-pad-back icon={<ArrowLeft size={16} />} onClick={() => setStep('welcome')}>Back</Button>
              </div>
            </section>
          )}

          {step === 'game' && goal && goal !== 'join' && (
            <section className="space-y-5">
              <div className="space-y-2">
                <h1 id="wizard-title" tabIndex={-1} className="text-2xl font-semibold text-hub-text outline-none">Which game?</h1>
                <p className="text-base text-hub-subtext">{goal === 'host' ? 'Games you can host a server for.' : 'Games you can play with mods.'}</p>
              </div>
              {choices.length === 0
                ? <p className="text-sm text-hub-subtext">None of the games in the app can do that yet. More are on the way.</p>
                : (
                  <ChoiceGroup label="Which game?" items={choices.map(c => ({ id: c.game.id, disabled: !c.available }))} value={gameId} onPick={setGameId}
                    render={id => {
                      const c = choices.find(x => x.game.id === id)!
                      const info = cardInfo(c.game, summaries[id], os, servers[id])
                      return (
                        <>
                          <GameIcon game={c.game} size={44} installed={c.installed} />
                          <span className="min-w-0 flex-1">
                            <span className="block text-base font-semibold text-hub-text">{c.game.name}</span>
                            <span className="block text-sm text-hub-subtext">{c.reason || (c.serverOnly ? (goal === 'host' ? 'The server is already on this computer' : "Only the server is here: we'll show you where to get the game") : c.installed ? 'Found on this computer' : "Not installed yet: we'll show you where to get it")}</span>
                          </span>
                          {!c.reason && <StatusBadges info={info} className="justify-end" />}
                        </>
                      )
                    }} />
                )}
              <div className="flex justify-between gap-3 flex-wrap">
                <Button variant="ghost" data-pad-back icon={<ArrowLeft size={16} />} onClick={() => setStep('goal')}>Back</Button>
                <div className="flex gap-3">
                  {gameId && !choices.find(c => c.game.id === gameId)?.installed && (
                    <Button onClick={() => { const g = GAMES.find(x => x.id === gameId); if (g) openOnSteam(g) }}>Get it on Steam</Button>
                  )}
                  <Button variant="primary" size="lg" disabled={!gameId} icon={<Check size={18} />}
                    onClick={() => { const g = GAMES.find(x => x.id === gameId); if (g) land(g, goal) }}>
                    Take me there
                  </Button>
                </div>
              </div>
            </section>
          )}

          {step === 'code' && (
            <section className="space-y-5">
              <div className="space-y-2">
                <h1 id="wizard-title" tabIndex={-1} className="text-2xl font-semibold text-hub-text outline-none">Paste your friend's code</h1>
                <p className="text-base text-hub-subtext">They make it with "Share" on their game's page. You'll see what it adds before anything changes.</p>
              </div>
              <JoinFlow onDone={id => { finish(); if (id) openGame(id, 'launch') }} />
              <div className="flex justify-between gap-3 flex-wrap">
                <Button variant="ghost" data-pad-back icon={<ArrowLeft size={16} />} onClick={() => setStep('goal')}>Back</Button>
                <Button variant="ghost" onClick={finish}>I don't have a code yet</Button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
