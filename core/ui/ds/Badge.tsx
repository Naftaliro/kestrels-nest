// Badges: a word or two of status. Tinted at 10% so the tone colour still reads on top
// (checked in logic.test.ts). Use `dot` for live states (running, starting).

import type { ReactNode } from 'react'
import type { Tone } from '../design/tokens'

const TONES: Record<Tone, string> = {
  neutral: 'bg-hub-subtext/10 text-hub-subtext border-hub-subtext/25',
  accent: 'bg-hub-accent/10 text-hub-accent border-hub-accent/30',
  success: 'bg-hub-success/10 text-hub-success border-hub-success/30',
  warn: 'bg-hub-warn/10 text-hub-warn border-hub-warn/30',
  danger: 'bg-hub-danger/10 text-hub-danger border-hub-danger/30',
  info: 'bg-hub-info/10 text-hub-info border-hub-info/30',
  fix: 'bg-hub-fix/10 text-hub-fix border-hub-fix/30',
}
const DOTS: Record<Tone, string> = {
  neutral: 'bg-hub-subtext', accent: 'bg-hub-accent', success: 'bg-hub-success', warn: 'bg-hub-warn',
  danger: 'bg-hub-danger', info: 'bg-hub-info', fix: 'bg-hub-fix',
}

export interface BadgeProps {
  tone?: Tone
  icon?: ReactNode
  dot?: boolean
  // a pulsing dot, for "starting" and the like (still under reduced motion)
  pulse?: boolean
  title?: string
  className?: string
  children: ReactNode
}

export function Badge({ tone = 'neutral', icon, dot, pulse, title, className = '', children }: BadgeProps) {
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 h-6 px-2 rounded-md border text-xs font-medium whitespace-nowrap ${TONES[tone]} ${className}`}>
      {dot && <span aria-hidden className={`w-1.5 h-1.5 rounded-full ${DOTS[tone]} ${pulse ? 'animate-pulse motion-reduce:animate-none' : ''}`} />}
      {icon}
      {children}
    </span>
  )
}
