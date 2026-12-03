import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyValues,
  cfgHeader,
  cfgValueToJs,
  diffCfg,
  getValue,
  jsToCfgValue,
  listEntries,
  parseCfg,
  serializeCfg,
  setValue,
} from './bepinexCfg';

// Synthetic file in the exact shape BepInEx 5 writes (CRLF).
const SAMPLE = [
  '## Settings file was created by plugin Plant Everything v1.21.4',
  '## Plugin GUID: advize.PlantEverything',
  '',
  '[General]',
  '',
  '## Enables the mod.',
  '## Second description line.',
  '# Setting type: Boolean',
  '# Default value: true',
  'Enabled = true',
  '',
  '## How much faster crops grow.',
  '# Setting type: Single',
  '# Default value: 1',
  '# Acceptable value range: From 0.5 to 10',
  'GrowthMultiplier = 2.5',
  '',
  '[Server]',
  '',
  '## Lock config to server values.',
  '# Setting type: Toggle',
  '# Default value: On',
  '# Acceptable values: Off, On',
  'Lock Configuration = On',
  '',
  '## Comma list',
  '# Setting type: String',
  '# Default value: a, b',
  'Names = a, b',
  '',
].join('\r\n');

describe('parseCfg / serializeCfg', () => {
  it('round-trips byte for byte', () => {
    expect(serializeCfg(parseCfg(SAMPLE))).toBe(SAMPLE);
    const lf = SAMPLE.replace(/\r\n/g, '\n');
    expect(serializeCfg(parseCfg(lf))).toBe(lf);
    const bom = '\ufeff' + SAMPLE;
    expect(serializeCfg(parseCfg(bom))).toBe(bom);
  });

  it('keeps mixed line endings (BepInEx joins multi-line descriptions with LF in CRLF files)', () => {
    const mixed = '[S]\r\n\r\n## line one\n## line two\r\n# Setting type: Boolean\r\nA = true\r\n';
    const doc = parseCfg(mixed);
    expect(serializeCfg(doc)).toBe(mixed);
    expect(listEntries(doc)[0].description).toBe('line one\nline two');
    expect(serializeCfg(setValue(doc, 'S', 'B', 'x'))).toBe(mixed + '\r\nB = x\r\n');
    const noTrail = parseCfg('[S]\nA = 1');
    expect(serializeCfg(setValue(noTrail, 'S', 'B', '2'))).toBe('[S]\nA = 1\n\nB = 2\n');
  });

  it('reads header and entry metadata', () => {
    const doc = parseCfg(SAMPLE);
    expect(cfgHeader(doc)).toEqual({ pluginName: 'Plant Everything', pluginVersion: '1.21.4', pluginGuid: 'advize.PlantEverything' });
    const e = listEntries(doc);
    expect(e.map((x) => `${x.section}/${x.key}`)).toEqual(['General/Enabled', 'General/GrowthMultiplier', 'Server/Lock Configuration', 'Server/Names']);
    expect(e[0]).toMatchObject({ type: 'Boolean', defaultValue: 'true', description: 'Enables the mod.\nSecond description line.' });
    expect(e[1].range).toEqual({ min: 0.5, max: 10 });
    expect(e[2]).toMatchObject({ key: 'Lock Configuration', value: 'On', acceptableValues: ['Off', 'On'] });
  });

  it('round-trips the real BepInEx.cfg from BepInExPack_Valheim when available', () => {
    const p = 'C:\\GHTest\\valheim\\ts\\bep-x\\BepInExPack_Valheim\\BepInEx\\config\\BepInEx.cfg';
    if (!existsSync(p)) return;
    const text = readFileSync(p, 'utf8');
    const doc = parseCfg(text);
    expect(serializeCfg(doc)).toBe(text);
    expect(getValue(doc, 'Logging.Console', 'Enabled')).toBe('true');
    expect(listEntries(doc).length).toBeGreaterThan(15);
  });
});

describe('editing', () => {
  it('setValue changes only the value line', () => {
    const doc = setValue(parseCfg(SAMPLE), 'General', 'GrowthMultiplier', '3');
    expect(serializeCfg(doc)).toBe(SAMPLE.replace('GrowthMultiplier = 2.5', 'GrowthMultiplier = 3'));
  });
  it('setValue finds keys case-insensitively as a fallback and keeps the original casing', () => {
    const doc = setValue(parseCfg(SAMPLE), 'General', 'enabled', 'false');
    expect(getValue(doc, 'General', 'Enabled')).toBe('false');
    expect(serializeCfg(doc)).toContain('Enabled = false');
  });
  it('adds missing keys to an existing section and missing sections at the end', () => {
    let doc = setValue(parseCfg(SAMPLE), 'General', 'NewKey', 'x');
    doc = setValue(doc, 'Extra', 'Other', 'y');
    const text = serializeCfg(doc);
    expect(text).toContain('GrowthMultiplier = 2.5\r\n\r\nNewKey = x\r\n\r\n[Server]');
    expect(text.endsWith('[Extra]\r\n\r\nOther = y\r\n')).toBe(true);
  });
  it('setValue with same value returns the same doc and rejects newlines', () => {
    const doc = parseCfg(SAMPLE);
    expect(setValue(doc, 'General', 'Enabled', 'true')).toBe(doc);
    expect(() => setValue(doc, 'General', 'Enabled', 'a\nb')).toThrow();
  });
  it('values with = and empty values parse', () => {
    const d = parseCfg('[S]\nA = x=y\nB =\n');
    expect(getValue(d, 'S', 'A')).toBe('x=y');
    expect(getValue(d, 'S', 'B')).toBe('');
  });
});

describe('sync helpers', () => {
  it('diffCfg lists changed, removed and added keys', () => {
    const a = parseCfg(SAMPLE);
    const b = setValue(setValue(a, 'General', 'Enabled', 'false'), 'New', 'K', '1');
    expect(diffCfg(a, b)).toEqual([
      { section: 'General', key: 'Enabled', from: 'true', to: 'false' },
      { section: 'New', key: 'K', to: '1' },
    ]);
  });
  it('applyValues copies host values but keeps local comments', () => {
    const local = parseCfg(SAMPLE.replace('## Enables the mod.', '## Local note kept'));
    const host = parseCfg('[General]\nEnabled = false\nGrowthMultiplier = 2.5\nUnknown = 1\n');
    const { doc, changed } = applyValues(local, host);
    expect(changed).toEqual([{ section: 'General', key: 'Enabled', from: 'true', to: 'false' }]);
    const text = serializeCfg(doc);
    expect(text).toContain('## Local note kept');
    expect(text).not.toContain('Unknown');
    expect(applyValues(local, host, { addMissing: true }).changed.map((c) => c.key)).toContain('Unknown');
    expect(applyValues(local, host, { filter: (_s, k) => k !== 'Enabled' }).changed).toEqual([]);
  });
  it('converts typed values', () => {
    expect(cfgValueToJs({ type: 'Boolean', value: 'True' })).toBe(true);
    expect(cfgValueToJs({ type: 'Single', value: '2.5' })).toBe(2.5);
    expect(cfgValueToJs({ type: 'String', value: 'a, b' })).toBe('a, b');
    expect(cfgValueToJs({ type: 'LogLevel', value: 'Fatal, Error' })).toEqual(['Fatal', 'Error']);
    expect(jsToCfgValue(false)).toBe('false');
    expect(jsToCfgValue(['Fatal', 'Error'])).toBe('Fatal, Error');
  });
});
