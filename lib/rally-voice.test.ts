import { describe, expect, it } from 'vitest'
import { finishClip, isSlur, toWav, voiceKey, voiceRequest } from './rally-voice'

describe('voiceRequest', () => {
  it('says a typed name like the recorded ones', () => {
    expect(voiceRequest('pa', 'n', 'GOODCHILD')).toEqual({ voice: 'pa', kind: 'n', key: 'GOODCHILD', text: 'Goodchild!', path: 'pa/n-GOODCHILD.wav' })
    expect(voiceRequest('pa', 'n', 'de jong')?.text).toBe('De Jong!')
    expect(voiceRequest('pa', 'n', "O'BRIEN")?.text).toBe("O'Brien!")
    expect(voiceRequest('dj', 't', 'NET RESULTS')).toMatchObject({ key: 'NETRESULTS', text: 'Net Results,' })
    expect(voiceRequest('pa', 'n', 'MÜLLER')?.key).toBe('MULLER')
    expect(voiceRequest('pa', 'n', 'Zoë')?.key).toBe('ZOE')
  })
  it('refuses what it should not say', () => {
    expect(voiceRequest('pbp', 'n', 'SAM')?.path).toBe('pbp/n-SAM.wav')
    expect(voiceRequest('pbp', 't', 'NET RESULTS')).toBeNull()
    expect(voiceRequest('col', 'n', 'SAM')).toBeNull()
    expect(voiceRequest('pa', 'x', 'SAM')).toBeNull()
    expect(voiceRequest('pa', 'n', 'A')).toBeNull()
    expect(voiceRequest('pa', 'n', 'ABCDEFGHIJKLMNOPQ')).toBeNull()
    expect(voiceRequest('pa', 'n', '<script>')).toBeNull()
    expect(voiceRequest('pa', 'n', '23')).toBeNull()
    expect(voiceRequest('pa', 'n', 'N1GGER')).toBeNull()
    expect(voiceRequest('pa', 'n', 123)).toBeNull()
  })
  it('says a team with its home town', () => {
    expect(voiceRequest('pa', 't', 'Toronto Pancakes')).toMatchObject({ key: 'TORONTOPANCAKES', text: 'Toronto Pancakes!' })
    expect(voiceRequest('pa', 't', 'Mississauga Thunder Hawks')?.path).toBe('pa/t-MISSISSAUGATHUNDERHAWKS.wav')
    expect(voiceRequest('pa', 'h', 'Team Canada')).toBeNull()
    expect(voiceRequest('pa', 'n', 'Toronto Pancakes X')).toBeNull() // players stay at 16
    expect(voiceRequest('pa', 't', 'A'.repeat(29))).toBeNull()
  })
})

describe('isSlur', () => {
  it('folds leet and spacing but lets lookalikes through', () => {
    expect(isSlur('Team Nigeria')).toBe(false)
    expect(isSlur('Team Nigger')).toBe(true)
    expect(isSlur('f a g')).toBe(false) // (spaced letters are single words; the stems catch the long ones)
    expect(isSlur('fag')).toBe(true)
    expect(isSlur('spicy')).toBe(false)
    expect(isSlur('raccoon')).toBe(false)
    expect(isSlur('r3tard')).toBe(true)
  })
  it('catches accented and lookalike letters', () => {
    expect(isSlur('Nïgger')).toBe(true)
    expect(isSlur('nіgger')).toBe(true) // Cyrillic і
    expect(isSlur('Fàggot')).toBe(true)
    expect(isSlur('Zoë')).toBe(false)
    expect(isSlur('Équipe Nigeria')).toBe(false)
    expect(voiceRequest('pa', 'n', 'Nïgger')).toBeNull()
  })
})

describe('finishClip / toWav', () => {
  it('trims, levels and pads', () => {
    const s = new Float32Array(1000); for (let i = 400; i < 600; i++) s[i] = 0.5 * Math.sin(i)
    const out = finishClip(s, 1000)
    expect(out.length).toBeGreaterThan(190); expect(out.length).toBeLessThan(410)
    expect(Math.max(...out.map(Math.abs))).toBeCloseTo(0.89, 2)
    expect(finishClip(new Float32Array(50), 1000).length).toBe(0)
  })
  it('writes a WAV header', () => {
    const w = toWav(new Float32Array([0, 0.5, -0.5]), 24000)
    expect(new TextDecoder().decode(w.slice(0, 4))).toBe('RIFF'); expect(w.length).toBe(50)
  })
  it('keys names', () => expect(voiceKey("o'brien-smith")).toBe('OBRIENSMITH'))
})
