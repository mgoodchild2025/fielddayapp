import { Clipper, ClipperOffset, ClipType, EndType, JoinType, PolyFillType, PolyType, type Paths } from 'clipper-lib'
import { describe, expect, it } from 'vitest'
import { JERSEY_FONTS } from './jersey-fonts'
import { outlineColourFor, outlineReach, outlinesOffered, USUAL_PRINT, withOutline, type JerseyProduct } from './jersey'
import { LETTERING_IDS, setText, type SetText } from './jersey-lettering'
import { outlinePath } from './jersey-outline'

const K = 2000 // per inch
const read = (d: string): Paths => [...d.matchAll(/M([^Z]*)Z/g)].map(([, p]) => p.split('L').map((q) => { const [x, y] = q.split(' ').map(Number); return { X: Math.round(x * K), Y: Math.round(y * K) } }))
const grow = (p: Paths, by: number) => { const o = new ClipperOffset(3, 1); o.AddPaths(p, JoinType.jtMiter, EndType.etClosedPolygon); const out: Paths = []; o.Execute(out, by * K); return out }
const cross = (a: Paths, b: Paths, how: number) => {
  const c = new Clipper(), out: Paths = []
  c.AddPaths(a, PolyType.ptSubject, true); c.AddPaths(b, PolyType.ptClip, true)
  c.Execute(how, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero)
  return out
}
const area = (p: Paths) => p.reduce((sum, r) => sum + r.reduce((a, q, i) => { const n = r[(i + 1) % r.length]; return a + (q.X * n.Y - n.X * q.Y) / 2 }, 0), 0) / K / K
const box = (p: Paths) => { const x = p.flat().map((q) => q.X / K), y = p.flat().map((q) => q.Y / K); return [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)] }
/** The number itself: a second-colour shape shrunk to nothing, i.e. set with a hair of an edge. */
const ink = (s: SetText) => read(outlinePath({ ...s, edge: 0.002 }, 'second')!)
const EDGE = outlineReach(USUAL_PRINT, 'gap')
const numbers = ['7', '08', '12', '34', '56', '89', '23', '66']

describe('outline round a number', () => {
  for (const id of LETTERING_IDS) {
    it(`${id}: fits the size asked for and stays clear of the number`, () => {
      for (const n of numbers) {
        const s = setText(JERSEY_FONTS[id], n, 8, 12, EDGE)!
        expect(s.width).toBeLessThanOrEqual(12.001)
        expect(s.height).toBeLessThanOrEqual(8.001)
        const ring = read(outlinePath(s, 'gap')!)
        const [x0, x1, y0, y1] = box(ring)
        // Round letters dip a little past the line, as they do without an outline.
        expect(Math.abs(x0)).toBeLessThan(0.2); expect(Math.abs(x1 - s.width)).toBeLessThan(0.2) // a slanted corner reaches a little further
        expect(y1 - y0, n).toBeGreaterThan(s.height - 0.05); expect(y1 - y0, n).toBeLessThan(s.height * 1.09)
        // The gap is at least as wide as it should be, everywhere.
        expect(Math.abs(area(cross(grow(ink(s), 0.125 * 0.96), ring, ClipType.ctIntersection))), n).toBeLessThan(0.005)
        // Nothing thinner than the line: pared by 45% of it from both sides, every piece is still there.
        const core = grow(ring, -0.125 * 0.45)
        expect(Math.abs(area(cross(ring, grow(core, 0.125 * 0.6), ClipType.ctDifference))), n).toBeLessThan(0.02)
      }
    })
    it(`${id}: a second colour sits under the whole number and shows all round`, () => {
      for (const n of numbers) {
        const s = setText(JERSEY_FONTS[id], n, 8, 12, EDGE)!
        const under = read(outlinePath(s, 'second')!)
        expect(Math.abs(area(cross(grow(ink(s), 0.24), under, ClipType.ctDifference))), n).toBeLessThan(0.02)
      }
    })
  }
  it('is the same shape at any scale, and none without an edge', () => {
    const big = setText(JERSEY_FONTS.varsity, '12', 8, 12, 0.25)!, small = setText(JERSEY_FONTS.varsity, '12', 80, 120, 2.5)!
    expect(area(read(outlinePath(small, 'gap')!)) / 100).toBeCloseTo(area(read(outlinePath(big, 'gap')!)), 1)
    expect(outlinePath(setText(JERSEY_FONTS.varsity, '12', 8, 12)!, 'gap')).toBeNull()
    expect(setText(JERSEY_FONTS.varsity, 'SAM', 2.5, 12, 0.25)!.edge).toBe(0)
  })
  it('gives every number on a team the same height', () => {
    for (const id of LETTERING_IDS) expect(new Set(numbers.map((n) => setText(JERSEY_FONTS[id], n, 8, 12, EDGE)!.height.toFixed(6))).size).toBe(1)
  })
})

describe('outline choices', () => {
  const p = { printColours: [{ name: 'White', hex: '#ffffff' }, { name: 'Gold', hex: '#ffcc00' }], outlines: ['none', 'second'], outlineExtraCents: 400, priceCents: 3000, singlePriceCents: 4000, hasFrontNumber: false, hasBackNumber: true } as unknown as JerseyProduct
  it('never uses the numbers’ own colour', () => {
    expect(outlineColourFor(p, 'White', 'White')).toBe('Gold')
    expect(outlineColourFor(p, 'Gold', 'Gold')).toBe('White')
    expect(outlineColourFor({ printColours: [p.printColours[0]] }, 'White', null)).toBeNull()
  })
  it('hides a second colour when there’s only one, and everything when there are no numbers', () => {
    expect(outlinesOffered(p)).toEqual(['none', 'second'])
    expect(outlinesOffered({ ...p, printColours: [p.printColours[0]] })).toEqual(['none'])
    expect(outlinesOffered({ ...p, hasBackNumber: false })).toEqual(['none'])
  })
  it('charges the extra only for a second colour', () => {
    expect([withOutline(p, 'second').priceCents, withOutline(p, 'second').singlePriceCents, withOutline(p, 'gap').priceCents]).toEqual([3400, 4400, 3000])
    expect(withOutline({ ...p, hasBackNumber: false }, 'second').priceCents).toBe(3000)
  })
})
