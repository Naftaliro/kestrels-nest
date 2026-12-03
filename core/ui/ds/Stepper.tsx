// Steps of a short flow (setup guide, create a server): numbered circles, a tick once done.
// `onStep` lets people go back to a finished step; steps ahead can't be jumped to.

import { Check } from 'lucide-react'
import { stepStates } from './logic'

export interface StepperProps {
  steps: Array<{ id: string; label: string }>
  current: string
  onStep?: (id: string) => void
  className?: string
}

export function Stepper({ steps, current, onStep, className = '' }: StepperProps) {
  const states = stepStates(steps.map(s => s.id), current)
  return (
    <ol className={`flex items-center gap-2 ${className}`} aria-label="Steps">
      {steps.map((s, i) => {
        const st = states[i]
        const circle = st === 'done' ? 'bg-hub-accent text-hub-crust border-hub-accent'
          : st === 'current' ? 'border-hub-accent text-hub-accent' : 'border-hub-border text-hub-muted'
        const body = (
          <>
            <span className={`w-7 h-7 rounded-full border-2 flex items-center justify-center text-xs font-semibold flex-shrink-0 ${circle}`}>
              {st === 'done' ? <Check size={14} aria-hidden /> : i + 1}
            </span>
            <span className={`text-sm whitespace-nowrap ${st === 'todo' ? 'text-hub-muted' : 'text-hub-text'}`}>{s.label}</span>
          </>
        )
        return (
          <li key={s.id} className="flex items-center gap-2 min-w-0" aria-current={st === 'current' ? 'step' : undefined}>
            {st === 'done' && onStep
              ? <button className="flex items-center gap-2 rounded-lg px-1 -mx-1 hover:bg-hub-card" onClick={() => onStep(s.id)}>{body}</button>
              : <span className="flex items-center gap-2">{body}</span>}
            {i < steps.length - 1 && <span aria-hidden className={`w-8 h-px ${st === 'done' ? 'bg-hub-accent' : 'bg-hub-border'}`} />}
          </li>
        )
      })}
    </ol>
  )
}
