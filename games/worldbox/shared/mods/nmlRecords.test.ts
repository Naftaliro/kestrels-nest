import { existsSync, readdirSync, readFileSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearCompileTimestamp, isDisabled, parseRecords, readRecordsFile, serializeRecords, setDisabled, writeRecordsFile } from './nmlRecords'
import { cleanupTemp, FIXTURES, tempDir, write } from './testUtil'

afterEach(cleanupTemp)

const SAMPLE = readFileSync(path.join(FIXTURES, 'mod_compile_records.sample.json'), 'utf8')

describe('compile records', () => {
  it('keeps .NET tick values exact through a round trip', () => {
    const recs = parseRecords(SAMPLE)
    const core = recs.DEV_3HZ_WORLDBOX_CORESCALE
    expect(core.disabled).toBe(false)
    expect(String(core.timestamp)).toBe('639314063497649176') // > 2^53: kept as text
    const again = serializeRecords(recs)
    expect(again.replace(/\r\n/g, '\n').trim()).toBe(SAMPLE.replace(/\r\n/g, '\n').trim())
  })

  it('switches a mod off and on, creating a record if needed', () => {
    const recs = parseRecords(SAMPLE)
    setDisabled(recs, 'DEV_3HZ_WORLDBOX_CORESCALE', true)
    setDisabled(recs, 'SOMEONE_NEW', true)
    const back = parseRecords(serializeRecords(recs))
    expect(back.DEV_3HZ_WORLDBOX_CORESCALE.disabled).toBe(true)
    expect(back.SOMEONE_NEW).toMatchObject({ disabled: true, mod_id: 'SOMEONE_NEW', timestamp: 0, compile_timestamp: 0 })
  })

  it('clears compile timestamps to force a recompile', () => {
    const recs = parseRecords(SAMPLE)
    clearCompileTimestamp(recs, 'DEV_3HZ_WORLDBOX_SUITEHUB')
    expect(recs.DEV_3HZ_WORLDBOX_SUITEHUB.compile_timestamp).toBe(0)
    expect(recs.DEV_3HZ_WORLDBOX_SUITEHUB.timestamp).toBe(0)
  })

  it('treats an empty or missing file as no records', async () => {
    expect(parseRecords('')).toEqual({})
    const f = await readRecordsFile(tempDir())
    expect(f.records).toEqual({})
  })

  it('folds the legacy disabled_mods.txt in and removes it', async () => {
    const nml = tempDir()
    write(path.join(nml, 'mod_compile_records.json'), SAMPLE)
    write(path.join(nml, 'disabled_mods.txt'), 'OLD_MOD\r\nDEV_3HZ_WORLDBOX_COOPHOST\n')
    const f = await readRecordsFile(nml)
    expect(isDisabled(f, 'OLD_MOD')).toBe(true)
    expect(isDisabled(f, 'DEV_3HZ_WORLDBOX_COOPHOST')).toBe(true)
    await writeRecordsFile(nml, f)
    expect(existsSync(path.join(nml, 'disabled_mods.txt'))).toBe(false)
    const again = await readRecordsFile(nml)
    expect(again.records.OLD_MOD.disabled).toBe(true)
    expect(again.records.DEV_3HZ_WORLDBOX_COOPHOST.disabled).toBe(true)
    expect(String(again.records.DEV_3HZ_WORLDBOX_CORESCALE.compile_timestamp)).toBe('639314085967669772')
  })

  it('keeps fields it does not know', () => {
    const recs = parseRecords('{"A":{"mod_id":"A","disabled":false,"future_field":{"x":1},"timestamp":5,"compile_timestamp":6}}')
    expect(parseRecords(serializeRecords(recs)).A.future_field).toEqual({ x: 1 })
  })
})

describe('an unreadable records file', () => {
  it('is kept as a .corrupt copy before it is replaced', async () => {
    const dir = tempDir()
    const p = path.join(dir, 'mod_compile_records.json')
    write(p, '{"HALF_WRITTEN": {"disabled": tr')
    const file = await readRecordsFile(dir)
    expect(file.unreadable).toBe(true)
    setDisabled(file.records, 'X', true)
    await writeRecordsFile(dir, file)
    const copies = readdirSync(dir).filter(n => n.startsWith('mod_compile_records.json.corrupt-'))
    expect(copies).toHaveLength(1)
    expect(readFileSync(path.join(dir, copies[0]), 'utf8')).toBe('{"HALF_WRITTEN": {"disabled": tr')
    expect(isDisabled(await readRecordsFile(dir), 'X')).toBe(true)
  })
})
