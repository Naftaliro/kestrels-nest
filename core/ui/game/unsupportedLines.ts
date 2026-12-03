// What the "not on your OS" screen says. The headline is picked from this table (the same one
// for the same game and tab, so it doesn't change every time you click), then the plain facts
// follow: what doesn't work here, and the workaround or plan if there is one. Tune freely.
//
// {game} = the game's name, {os} = this OS, {what} = "the dedicated server", "mods"...

import type { SupportArea, SupportLevel } from '../../../shared/games/types'

export const UNSUPPORTED_HEADLINES: string[] = [
  "{game} took one look at {os} and asked for a different computer.",
  "We tried to run {what} on {os}. It ran away instead.",
  "{what} on {os}? Bold. The penguins and the windows are still in talks.",
  "This is where {what} would be, if {os} and {game} were on speaking terms.",
  "{what} doesn't do {os}. We asked nicely. Twice.",
  "Error 418: {os} is a teapot as far as {what} is concerned.",
  "{game}'s {what} packed its bags when it heard the word {os}.",
]

// for things that are coming, a lighter line
export const PLANNED_HEADLINES: string[] = [
  "{what} on {os} is on the way. It's just taking the scenic route.",
  "Not yet on {os}, but it's on the list (and the list is real).",
  "{what} is still learning to speak {os}. Lessons are going well.",
]

export const AREA_NAMES: Record<SupportArea | 'either', string> = {
  client: 'playing the game',
  server: 'the dedicated server',
  mods: 'mods',
  either: 'this',
}

// the plain-words part under the headline
export const LEVEL_EXPLAINED: Record<SupportLevel, string> = {
  native: '',
  proton: '',
  'via-wine': "It only exists for Windows. Running it through Wine or Proton from here is planned; until then it needs a Windows PC (or a Windows VM).",
  planned: "It's planned for this OS, it just isn't built yet.",
  unsupported: "It doesn't run on this OS, and there's no workaround the app knows of.",
}

// a stable pick: the same text gives the same line
export function pickLine(lines: string[], seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return lines[h % lines.length]
}

export function fillLine(line: string, vars: { game: string; os: string; what: string }): string {
  const out = line.replace(/\{game\}/g, vars.game).replace(/\{os\}/g, vars.os).replace(/\{what\}/g, vars.what)
  return out.charAt(0).toUpperCase() + out.slice(1)
}

export function unsupportedText(o: { game: string; os: string; area: SupportArea | 'either'; level: SupportLevel; note?: string; tab: string }) {
  const planned = o.level === 'planned' || o.level === 'via-wine'
  const what = AREA_NAMES[o.area]
  const headline = fillLine(pickLine(planned ? PLANNED_HEADLINES : UNSUPPORTED_HEADLINES, `${o.game}:${o.tab}:${o.os}`), { game: o.game, os: o.os, what })
  const facts = `${what.charAt(0).toUpperCase() + what.slice(1)} for ${o.game} isn't supported on ${o.os}.`
  return { headline, facts, explain: LEVEL_EXPLAINED[o.level], note: o.note, planned }
}
