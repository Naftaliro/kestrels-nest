// World modifiers as documented in the "Valheim Dedicated Server Manual.pdf"
// shipped with the server (app 896660). Values are passed lowercase; the
// server parses them case-insensitively (the manual itself mixes cases).

export const WORLD_PRESETS = ['normal', 'casual', 'easy', 'hard', 'hardcore', 'immersive', 'hammer'] as const;
export type WorldPreset = (typeof WORLD_PRESETS)[number];

export const WORLD_MODIFIERS = {
  combat: ['veryeasy', 'easy', 'hard', 'veryhard'],
  deathpenalty: ['casual', 'veryeasy', 'easy', 'hard', 'hardcore'],
  resources: ['muchless', 'less', 'more', 'muchmore', 'most'],
  raids: ['none', 'muchless', 'less', 'more', 'muchmore'],
  portals: ['casual', 'hard', 'veryhard'],
} as const;
export type WorldModifierKey = keyof typeof WORLD_MODIFIERS;
export type WorldModifierValue<K extends WorldModifierKey> = (typeof WORLD_MODIFIERS)[K][number];
export type WorldModifiers = { [K in WorldModifierKey]?: WorldModifierValue<K> | 'normal' };

export const WORLD_SETKEYS = ['nobuildcost', 'playerevents', 'passivemobs', 'nomap'] as const;
export type WorldSetKey = (typeof WORLD_SETKEYS)[number];

/** Name the server expects on the command line (manual spelling). */
export const MODIFIER_ARG_NAME: Record<WorldModifierKey, string> = {
  combat: 'Combat',
  deathpenalty: 'DeathPenalty',
  resources: 'Resources',
  raids: 'Raids',
  portals: 'Portals',
};

export const PRESET_LABELS: Record<WorldPreset, string> = {
  normal: 'Normal',
  casual: 'Casual',
  easy: 'Easy',
  hard: 'Hard',
  hardcore: 'Hardcore',
  immersive: 'Immersive',
  hammer: 'Hammer (build mode)',
};

export const MODIFIER_LABELS: Record<WorldModifierKey, string> = {
  combat: 'Combat difficulty',
  deathpenalty: 'Death penalty',
  resources: 'Resource rate',
  raids: 'Raids',
  portals: 'Portals',
};

export const VALUE_LABELS: Record<string, string> = {
  normal: 'Normal',
  veryeasy: 'Very easy',
  easy: 'Easy',
  hard: 'Hard',
  veryhard: 'Very hard',
  casual: 'Casual',
  hardcore: 'Hardcore',
  muchless: 'Much less',
  less: 'Less',
  more: 'More',
  muchmore: 'Much more',
  most: 'Most',
  none: 'None',
};

export const SETKEY_LABELS: Record<WorldSetKey, { label: string; help: string }> = {
  nobuildcost: { label: 'No build cost', help: 'Building pieces cost nothing.' },
  playerevents: { label: 'Player-based raids', help: 'Raids depend on each player\'s own progress instead of world progress.' },
  passivemobs: { label: 'Passive enemies', help: 'Enemies do not attack unless provoked.' },
  nomap: { label: 'No map', help: 'Disables the map and minimap for everyone.' },
};

export function isWorldPreset(v: string): v is WorldPreset {
  return (WORLD_PRESETS as readonly string[]).includes(v.toLowerCase());
}

export function isModifierValue(key: WorldModifierKey, v: string): boolean {
  const lower = v.toLowerCase();
  return lower === 'normal' || (WORLD_MODIFIERS[key] as readonly string[]).includes(lower);
}

export function isSetKey(v: string): v is WorldSetKey {
  return (WORLD_SETKEYS as readonly string[]).includes(v.toLowerCase());
}
