import { describe, it, expect } from 'vitest';
import { newServer, normalizeServer, applyEdit, toValheimProfile, publicView, isServerId } from './storedServer';
import { SERVER_FORM, cfgSchema, CFG_CODEC, cfgFileId } from './coreSchemas';
import { schemaProblems } from '../../../shared/config/schema';
import { parseFlatJson, updateFlatJson } from '../../../shared/config/formats/json';

describe('stored Valheim servers', () => {
  it('fills in defaults (crossplay on) and repairs broken values', () => {
    const s = newServer('s-abcdef', 'C:\\srv', { name: 'Vikings' });
    expect(s).toMatchObject({ crossplay: true, public: false, port: 2456, modded: false, snapshots: { everyMinutes: 30, keepLast: 24, dailyDays: 7 } });
    expect(Object.keys(s.modifiers).sort()).toEqual(['combat', 'deathpenalty', 'portals', 'raids', 'resources']);
    const broken = normalizeServer({ port: 'nope', modifiers: { combat: 'insane' }, setKeys: 'nomap,godmode', snapshots: { keepLast: 0 } });
    expect(broken.port).toBe(2456);
    expect(broken.modifiers.combat).toBe('normal');
    expect(broken.setKeys).toEqual(['nomap']);
    expect(broken.snapshots.keepLast).toBe(1);
    expect(isServerId('s-abcdef')).toBe(true);
    expect(isServerId('../x')).toBe(false);
  });

  it('only lets the window change what it may, and the id and install folder stay', () => {
    const s = newServer('s-abcdef', '/srv', {});
    const e = applyEdit(s, { id: 's-hacked1', installDir: '/etc', name: 'New', modifiers: { raids: 'none' } });
    expect(e).toMatchObject({ id: 's-abcdef', installDir: '/srv', name: 'New' });
    expect(e.modifiers).toMatchObject({ raids: 'none', combat: 'normal' });
    expect(publicView({ ...s, password: 'secret1' })).not.toHaveProperty('password');
  });

  it('passes modifiers to the command line only when set to apply', () => {
    const s = applyEdit(newServer('s-abcdef', '/srv', {}), { preset: 'hard', modifiers: { raids: 'none' } });
    const keep = toValheimProfile(s, { saveDir: '/d', logFile: '/d/l.txt' });
    expect(keep.preset).toBeUndefined();
    const apply = toValheimProfile(applyEdit(s, { modifierMode: 'apply' }), { saveDir: '/d', logFile: '/d/l.txt' });
    expect(apply).toMatchObject({ preset: 'hard', modifiers: { raids: 'none' } });
  });

  it("the settings form is a valid core schema and works on the server's own JSON", () => {
    expect(schemaProblems(SERVER_FORM)).toEqual([]);
    const text = JSON.stringify(newServer('s-abcdef', '/srv', {}), null, 2);
    const values = parseFlatJson(text);
    expect(values['modifiers.combat']).toBe('normal');
    expect(values['snapshots.everyMinutes']).toBe('30');
    for (const f of SERVER_FORM.fields) expect(values, f.key).toHaveProperty(f.key);
    const after = JSON.parse(updateFlatJson(text, { 'modifiers.combat': 'hard', crossplay: 'false', setKeys: 'nomap,nobuildcost' }));
    expect(after.modifiers.combat).toBe('hard');
    expect(after.crossplay).toBe(false);
    expect(after.setKeys).toEqual(['nomap', 'nobuildcost']);
  });

  it('mod .cfg files: fields from the comments, writes that keep everything else', () => {
    const text = '## Settings file was created by plugin X\n\n[Gen.eral]\n\n## Mode\n# Setting type: String\n# Default value: A\n# Acceptable values: A, B\nMode = A\n\n# Setting type: Int32\n# Default value: 4\n# Acceptable value range: From 1 to 9\nCount = 4\n';
    const s = cfgSchema(text);
    expect(schemaProblems(s)).toEqual([]);
    expect(s.fields.map((f) => [f.key, f.type])).toEqual([['Gen.eral.Mode', 'enum'], ['Gen.eral.Count', 'int']]);
    expect(CFG_CODEC.read(text)).toEqual({ 'Gen.eral.Mode': 'A', 'Gen.eral.Count': '4' });
    expect(CFG_CODEC.write(text, { 'Gen.eral.Count': '7' })).toBe(text.replace('Count = 4', 'Count = 7'));
    expect(cfgFileId('com.x.y.cfg')).toBe('cfg-com.x.y.cfg');
    expect(cfgFileId('../x.cfg')).toBeNull();
  });
});
