// Local mirror of the draft GameModule contract pieces this module needs
// (docs/ARCHITECTURE.md). When core lands `shared/games/types.ts`, these
// should be replaced by imports from there; the shapes are kept compatible.

export type { Side } from '../../../shared/mods/thunderstore/packages';
import type { Side } from '../../../shared/mods/thunderstore/packages';

export type ConfigFieldType =
  | 'string'
  | 'password'
  | 'int'
  | 'number'
  | 'bool'
  | 'enum'
  | 'multiEnum'
  | 'path';

export interface ConfigOption {
  value: string;
  label: string;
  help?: string;
}

export interface ConfigField {
  key: string;
  label: string;
  help?: string;
  type: ConfigFieldType;
  range?: { min?: number; max?: number; step?: number };
  options?: ConfigOption[];
  default?: string | number | boolean | string[];
  side: Exclude<Side, 'unknown'>;
  category: string;
  /** Never put this value in share codes or logs. */
  secret?: boolean;
  /** Shown only in an "advanced" fold. */
  advanced?: boolean;
  /** Field is only meaningful when another field has a value. */
  visibleWhen?: { key: string; equals: string | number | boolean };
}

export interface ConfigCategory {
  id: string;
  label: string;
  help?: string;
}

export interface ConfigSchema {
  id: string;
  title: string;
  categories: ConfigCategory[];
  fields: ConfigField[];
}

export interface ValidationIssue {
  field: string;
  level: 'error' | 'warning';
  message: string;
}

/** A plain directory entry, so world discovery stays pure (core does the fs calls). */
export interface DirEntry {
  name: string;
  isDirectory: boolean;
  size?: number;
  mtimeMs?: number;
}
