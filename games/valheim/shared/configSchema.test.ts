import { describe, expect, it } from 'vitest';
import { SERVER_SCHEMA, profileFromValues, shareableServerInfo, validateValues, valuesFromProfile } from './configSchema';
import { buildServerArgs, defaultServerProfile } from './serverArgs';

describe('SERVER_SCHEMA', () => {
  it('every field has a known category, unique key and sane options', () => {
    const cats = new Set(SERVER_SCHEMA.categories.map((c) => c.id));
    const keys = new Set<string>();
    for (const f of SERVER_SCHEMA.fields) {
      expect(cats.has(f.category), f.key).toBe(true);
      expect(keys.has(f.key), f.key).toBe(false);
      keys.add(f.key);
      if (f.type === 'enum' || f.type === 'multiEnum') expect(f.options?.length, f.key).toBeGreaterThan(1);
      if (f.visibleWhen) expect(SERVER_SCHEMA.fields.some((g) => g.key === f.visibleWhen!.key), f.key).toBe(true);
    }
    expect(SERVER_SCHEMA.fields.find((f) => f.key === 'password')?.secret).toBe(true);
    expect(SERVER_SCHEMA.fields.find((f) => f.key === 'modifiers.raids')?.options?.map((o) => o.value)).toEqual(['normal', 'none', 'muchless', 'less', 'more', 'muchmore']);
  });
});

describe('values <-> profile', () => {
  it('round-trips a full profile', () => {
    const p = defaultServerProfile({
      name: 'Vikings', world: 'Midgard', password: 'skal-123', crossplay: true, public: true, port: 2466,
      modifierMode: 'apply', preset: 'casual', modifiers: { raids: 'none', portals: 'casual' }, setKeys: ['nomap'],
      backups: 6, instanceId: 'b', saveDir: 'D:\\vh', extraArgs: ['-foo'],
    });
    const back = profileFromValues(valuesFromProfile(p));
    expect(back).toEqual(p);
    expect(buildServerArgs(back)).toEqual(buildServerArgs(p));
  });

  it('drops defaults and modifiers when mode is keep', () => {
    const v = valuesFromProfile(defaultServerProfile({ name: 'A server', world: 'W', password: 'hello1' }));
    v['modifiers.combat'] = 'hard';
    const p = profileFromValues(v);
    expect(p.modifiers).toBeUndefined();
    expect(p.saveIntervalSec).toBeUndefined();
    expect(buildServerArgs(p)).toEqual(['-nographics', '-batchmode', '-name', 'A server', '-port', '2456', '-world', 'W', '-password', 'hello1', '-public', '0']);
  });

  it('validates through the arg validator', () => {
    const v = valuesFromProfile(defaultServerProfile({ name: 'Midgard Hall', world: 'W', password: 'midgard' }));
    expect(validateValues(v).some((i) => i.field === 'password' && i.level === 'error')).toBe(true);
  });

  it('shareable info never contains password or paths', () => {
    const p = defaultServerProfile({ name: 'N', world: 'W', password: 'secret-pw', saveDir: 'C:\\x', logFile: 'C:\\l', modifierMode: 'apply', modifiers: { raids: 'none' } });
    const s = shareableServerInfo(p);
    expect(JSON.stringify(s)).not.toMatch(/secret-pw|C:\\\\/);
    expect(s.modifiers).toEqual({ raids: 'none' });
  });
});
