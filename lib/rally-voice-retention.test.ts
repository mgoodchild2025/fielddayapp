import { describe, expect, it } from 'vitest'
import { staleVoiceFiles } from './rally-voice-retention'

describe('staleVoiceFiles', () => {
  it('picks files recorded before the cutoff, never folders', () => {
    const cutoff = Date.parse('2026-06-01T00:00:00Z')
    expect(staleVoiceFiles('pa', [
      { name: 'n-OLD.wav', id: '1', created_at: '2026-01-01T00:00:00Z' },
      { name: 'n-NEW.wav', id: '2', created_at: '2026-07-01T00:00:00Z' },
      { name: 'sub', id: null, created_at: null },
    ], cutoff)).toEqual(['pa/n-OLD.wav'])
  })
})
