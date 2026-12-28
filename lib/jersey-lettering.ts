/**
 * The lettering styles for names and numbers, as SHAPES: lib/jersey-fonts/*.json
 * (built by scripts/build-jersey-fonts.py) holds each letter's outline. The flat
 * preview, the 3D shirt and the print shop's file all set text with `setText`,
 * so what the captain approves is what gets printed. Pure; tested.
 */
export const LETTERINGS = [
  { id: 'varsity', label: 'Varsity', font: 'Graduate, thickened' },
  { id: 'tall', label: 'Tall', font: 'Anton' },
  { id: 'slab', label: 'Slab', font: 'Alfa Slab One' },
  { id: 'angular', label: 'Angular', font: 'Chakra Petch Bold' },
  { id: 'slanted', label: 'Slanted', font: 'Kanit Black Italic' },
  { id: 'chunky', label: 'Chunky', font: 'Bungee' },
  { id: 'stencil', label: 'Stencil', font: 'Black Ops One' },
] as const
export type LetteringId = (typeof LETTERINGS)[number]['id']
export const LETTERING_IDS = LETTERINGS.map((l) => l.id) as LetteringId[]
export const isLettering = (id: unknown): id is LetteringId => LETTERING_IDS.some((l) => l === id)
export const letteringName = (id: LetteringId) => LETTERINGS.find((l) => l.id === id)!

export interface Lettering {
  upem: number
  /** Height of capitals, and of digits. */
  cap: number
  fig: number
  /** [advance, ink left, ink right, outline (y down, baseline 0)] */
  glyphs: Record<string, [number, number, number, string]>
  kern: Record<string, number>
}

/** Every style draws these (the build script checks): A–Z, 0–9, space . ' - and accented Latin capitals, Vietnamese too. */
const DRAWN = /[A-Z0-9 .'\-\u00C0-\u00D6\u00D8-\u00DE\u0100-\u0137\u0139-\u0148\u014A-\u017E\u01A0\u01AF\u0218\u021A\u1E9E\u1EA0-\u1EF9]/
/** Letters in a name that no style can draw (another alphabet), each once. */
export function undrawable(text: string | null): string[] {
  return [...new Set([...(text ?? '').normalize('NFC')].filter((c) => !DRAWN.test(c)))]
}

export interface SetText {
  /** Outlines with their x, in font units; draw at (x, baseline) scaled by `scaleX`, `scaleY`. */
  glyphs: { d: string; x: number }[]
  scaleX: number
  scaleY: number
  /** Overall, outline included. */
  width: number
  /** What it came to: less than asked for when the text had to shrink to fit. */
  height: number
  /** How far the outline reaches past the letters; 0 = no outline. The first letter's ink starts here. */
  edge: number
}

/** An outline scaled and moved, as plain coordinates (every command in the files is absolute). */
export function movePath(d: string, scaleX: number, scaleY: number, dx: number, dy: number): string {
  const n = (v: number) => String(Math.round(v * 1000) / 1000)
  return d.replace(/([MLHVQCZ])([^MLHVQCZ]*)/g, (_, cmd: string, args: string) => {
    let i = 0
    return cmd + args.replace(/-?\d+(?:\.\d+)?/g, (v) => {
      const across = cmd === 'H' || (cmd !== 'V' && i++ % 2 === 0)
      return n(across ? Number(v) * scaleX + dx : Number(v) * scaleY + dy)
    })
  })
}

const base = (c: string) => c.normalize('NFD')[0]

/** Letters are narrowed by up to this much before they get shorter, as print shops do. */
const NARROWEST = 0.75
const GAP = 0.02
/** Ink width of the widest two digits side by side. */
function widestNumber(font: Lettering): number {
  const digits = [...'0123456789'].map((c) => font.glyphs[c])
  return Math.max(...digits.map(([advance, left]) => advance - left)) + font.upem * GAP + Math.max(...digits.map(([, , right]) => right))
}

/**
 * Text at a letter height and no wider than allowed: narrowed first, then made
 * smaller. A number is set as if it were the widest two digits, so every number
 * on a team is the same height and shape. x runs from the ink's left edge.
 * `edge` leaves room round a number for an outline, inside the height and width.
 */
export function setText(font: Lettering, text: string, height: number, maxWidth: number, edge = 0): SetText | null {
  const chars = [...text.normalize('NFC')].filter((c) => font.glyphs[c])
  if (chars.length === 0) return null
  const glyphs: SetText['glyphs'] = []
  const gap = font.upem * GAP
  let x = 0, left = Infinity, right = -Infinity
  chars.forEach((c, i) => {
    const [advance, inkLeft, inkRight, d] = font.glyphs[c]
    if (d) {
      glyphs.push({ d, x })
      left = Math.min(left, x + inkLeft)
      right = Math.max(right, x + inkRight)
    }
    const next = chars[i + 1]
    x += advance + gap + (next ? font.kern[base(c) + base(next)] ?? 0 : 0)
  })
  if (glyphs.length === 0) return null
  const number = /^\d+$/.test(text)
  if (number && edge > 0) return setOutlined(font, chars, height, maxWidth, edge)
  const wanted = height / (number ? font.fig : font.cap)
  const room = maxWidth / Math.max(right - left, number ? widestNumber(font) : 0)
  const scaleX = Math.min(wanted, room), scaleY = Math.min(wanted, scaleX / NARROWEST)
  return { glyphs: glyphs.map((g) => ({ ...g, x: g.x - left })), scaleX, scaleY, width: (right - left) * scaleX, height: height * (scaleY / wanted), edge: 0 }
}

/** Digits far enough apart for each to have its own outline (one and a half of them between two digits' ink). */
function setOutlined(font: Lettering, chars: string[], height: number, maxWidth: number, edge: number): SetText {
  const apart = edge * 2.5
  const widest = Math.max(...[...'0123456789'].map((c) => font.glyphs[c][2] - font.glyphs[c][1]))
  const wanted = (height - edge * 2) / font.fig
  const scaleX = Math.min(wanted, (maxWidth - edge * 2 - apart) / (widest * 2)), scaleY = Math.min(wanted, scaleX / NARROWEST)
  let at = edge
  const glyphs = chars.map((c) => {
    const [, left, right, d] = font.glyphs[c]
    const x = at / scaleX - left
    at += (right - left) * scaleX + apart
    return { d, x }
  })
  return { glyphs, scaleX, scaleY, width: at - apart + edge, height: font.fig * scaleY + edge * 2, edge }
}
