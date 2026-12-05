/**
 * Rally Point's announcers saying a name nobody recorded yet (`app/api/rally-point/voice`). Pure: what may be said,
 * how it's said, and where the clip is kept. The game's recorded sprites cover the stock names; anything typed (your
 * Locker room name, a team name) is rendered once on the server and kept, so the next match says it in the same voice.
 */

export const VOICE_IDS = { pa: 'am_michael', dj: 'am_puck', pbp: 'am_fenrir' } as const // the arena PA, the beach DJ, the TV play-by-play
export const VOICE_SPEED = { pa: 1.04, dj: 1.12, pbp: 1.14 } as const
/** The PA's drawn-out call for the home team as they run out ("TEEAAMM… CANAAADAAA!"): slower, every stressed vowel held. */
export const HYPE_SPEED = 0.82
export type VoiceId = keyof typeof VOICE_IDS
export type VoiceKind = 'n' | 't' | 'h' // a player's name, a team's name, the PA's drawn-out home-team call

// slurs never get a voice (the same list and folding as the game's chat filter)
const SLUR_SUB = ['nigger', 'nigga', 'faggot', 'tranny', 'retard', 'sandnigger', 'towelhead', 'raghead', 'wetback', 'beaner']
const SLUR_WORD = ['fag', 'fags', 'kike', 'kikes', 'spic', 'spics', 'chink', 'chinks', 'coon', 'coons', 'gook', 'gooks', 'paki', 'pakis', 'dyke', 'dykes', 'negro', 'nigs', 'nig']
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '|': 'i' }
export function isSlur(text: string): boolean {
  const t = text.toLowerCase().replace(/[013457@$!|]/g, (c) => LEET[c])
  const squash = t.replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1')
  if (SLUR_SUB.some((w) => squash.includes(w.replace(/(.)\1+/g, '$1')))) return true
  return t.split(/[^a-z]+/).filter(Boolean).some((w) => SLUR_WORD.includes(w) || SLUR_WORD.includes(w.replace(/(.)\1+/g, '$1')))
}

/** The game's key for a name: capitals and digits only ("De Jong" → "DEJONG"). */
export const voiceKey = (s: string) => s.toUpperCase().replace(/Ü/g, 'U').replace(/[^A-Z0-9]/g, '')

export type VoiceRequest = { voice: VoiceId; kind: VoiceKind; key: string; text: string; path: string }
/**
 * A request the server will render: a known voice, a name of letters (any alphabet's Latin letters, spaces, apostrophes,
 * hyphens and dots), 2–16 characters for a player and up to 28 for a team (a team is said with its home town or as
 * "Team Canada": "Toronto Pancakes"), at least two letters, no slur. Said like the recorded ones: "Goodchild!", and the
 * DJ's team names with a comma (he carries on into the next words). `h` is the PA only. Else null.
 */
export function voiceRequest(v: unknown, kind: unknown, word: unknown): VoiceRequest | null {
  if (v !== 'pa' && v !== 'dj' && v !== 'pbp') return null
  if (kind !== 'n' && (kind !== 't' || v === 'pbp') && (kind !== 'h' || v !== 'pa')) return null // (the booth only says players' names; the hype call is the PA's)
  if (typeof word !== 'string') return null
  const w = word.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (w.length < 2 || w.length > (kind === 'n' ? 16 : 28) || !/^[\p{Script=Latin} '’.\-]+$/u.test(w)) return null
  const key = voiceKey(w.normalize('NFD').replace(/[̀-ͯ]/g, ''))
  if (key.length < 2 || /^\d+$/.test(key) || isSlur(w)) return null
  const spoken = w.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase()).replace(/\.$/, '')
  const text = spoken + (kind === 't' && v === 'dj' ? ',' : '!')
  return { voice: v, kind, key, text, path: `${v}/${kind}-${key}.wav` }
}

/** Trim the silence off a render, bring it to the recorded clips' level and pad it 0.1 s each side. */
export function finishClip(samples: Float32Array, rate: number): Float32Array {
  let peak = 0
  for (const x of samples) peak = Math.max(peak, Math.abs(x))
  if (peak < 1e-4) return new Float32Array(0)
  const gate = peak * 0.02
  let a = 0, b = samples.length - 1
  while (a < b && Math.abs(samples[a]) < gate) a++
  while (b > a && Math.abs(samples[b]) < gate) b--
  const pad = Math.round(rate * 0.1), g = 0.89 / peak
  const out = new Float32Array(b - a + 1 + pad * 2)
  for (let i = a; i <= b; i++) out[pad + i - a] = samples[i] * g
  return out
}

/** 16-bit mono PCM WAV. */
export function toWav(samples: Float32Array, rate: number): Uint8Array {
  const buf = new ArrayBuffer(44 + samples.length * 2), d = new DataView(buf)
  const s = (o: number, t: string) => { for (let i = 0; i < t.length; i++) d.setUint8(o + i, t.charCodeAt(i)) }
  s(0, 'RIFF'); d.setUint32(4, 36 + samples.length * 2, true); s(8, 'WAVE'); s(12, 'fmt ')
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, rate, true)
  d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); s(36, 'data'); d.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) d.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true)
  return new Uint8Array(buf)
}

// Kokoro's phonemes are IPA from espeak: a stressed syllable is marked ˈ and long vowels carry ː
const VOWEL = 'aeiouæɑɐɒɔəɛɜɪʊʌɚɝ'
/**
 * The hype call: hold the stressed vowel of every word ("tˈiːm" → "tˈiːːːm"), open the last word's final schwa into a
 * held "ah" ("kˈænədə" → "kˈæːːːnədɑːːː") and leave a breath between words. Rendered slower (HYPE_SPEED).
 */
export function stretchPhonemes(ph: string): string {
  const words = ph.replace(/[!.,?…]/g, '').trim().split(/\s+/).filter(Boolean)
  const held = new RegExp(`ˈ([^${VOWEL}]*)([${VOWEL}])ː?`)
  return words.map((w, i) => {
    let out = w.replace(held, (_m, c: string, v: string) => `ˈ${c}${v}ːːː`)
    if (i === words.length - 1 && !out.endsWith('ːːː')) out = out.replace(/ə$/, 'ɑːːː').replace(new RegExp(`([${VOWEL.replace('ə', '')}])ː?$`), '$1ːːː')
    return out
  }).join('… ') + '!'
}
