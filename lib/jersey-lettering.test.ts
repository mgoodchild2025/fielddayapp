import { describe, expect, it } from 'vitest'
import { artLayout, MAX_TEXT_WIDTH, PER_INCH, placeText, SHIRT_H } from './jersey-art'
import { JERSEY_FONTS } from './jersey-fonts'
import { LETTERING_IDS, movePath, setText, undrawable } from './jersey-lettering'
import { checkOrder, isSmallSize, LOGO_SPOTS, PRINT_LIMITS, readPrintSizes, USUAL_PRINT, type PrintSizes } from './jersey'

describe('the lettering files', () => {
  it('draw every character we say they can, in every style', () => {
    const all = Array.from({ length: 0x1f00 - 0x20 }, (_, i) => String.fromCharCode(i + 0x20))
      // What a name can hold: capitals only (cleanPrintName upper-cases it).
      .filter((c) => c.toUpperCase() === c && undrawable(c).length === 0 && c.normalize('NFC') === c)
    expect(all.length).toBeGreaterThan(170)
    for (const id of LETTERING_IDS) {
      expect(all.filter((c) => !JERSEY_FONTS[id].glyphs[c]), id).toEqual([])
      expect(all.filter((c) => c !== ' ' && !JERSEY_FONTS[id].glyphs[c][3]), id).toEqual([])
    }
  })
  it('knows what it cannot draw', () => {
    expect(undrawable("O'BRIEN-NGUYỄN ŁÉ")).toEqual([])
    expect(undrawable('ИВАН')).toEqual(['И', 'В', 'А', 'Н'])
    expect(undrawable(null)).toEqual([])
  })
})

describe('setText', () => {
  it('sets capitals and digits at the height asked for', () => {
    for (const id of LETTERING_IDS) {
      const f = JERSEY_FONTS[id]
      expect(setText(f, 'LEE', 2.5, 12)!.height).toBeCloseTo(2.5)
      expect(setText(f, '7', 8, 14)!.scaleY * f.fig).toBeCloseTo(8)
    }
  })
  it('narrows a long name, then shrinks it, to fit', () => {
    const t = setText(JERSEY_FONTS.chunky, 'WWWWWWWWWWWWWW', 2.5, 12)!
    expect(t.width).toBeCloseTo(12)
    expect(t.height).toBeLessThan(2.5)
    expect(t.scaleX / t.scaleY).toBeCloseTo(0.75)
    const mild = setText(JERSEY_FONTS.slab, 'NGUYE', 2.5, 12)!
    expect(mild.height).toBeCloseTo(2.5)
    expect(mild.scaleX).toBeLessThan(mild.scaleY)
  })
  it('gives every number on a team the same height and shape, and never past the edge', () => {
    for (const id of LETTERING_IDS) {
      const all = Array.from({ length: 110 }, (_, n) => (n < 100 ? String(n) : `0${n - 100}`)).map((n) => setText(JERSEY_FONTS[id], n, 8, 12)!)
      expect(new Set(all.map((t) => `${t.scaleX} ${t.scaleY}`)).size, id).toBe(1)
      expect(all[0].height, id).toBeGreaterThan(7)
      expect(Math.max(...all.map((t) => t.width)), id).toBeLessThanOrEqual(12.001)
    }
  })
  it('kerns, accents included, and joins split accents first', () => {
    const f = JERSEY_FONTS.slab
    expect(setText(f, 'AV', 1, 99)!.width).toBeLessThan((f.glyphs.A[0] + f.glyphs.V[0]) * setText(f, 'AV', 1, 99)!.scaleX)
    expect(setText(f, 'E\u0301', 1, 99)!.glyphs[0].d).toBe(f.glyphs['É'][3])
  })
  it('is nothing for nothing it can draw', () => {
    expect(setText(JERSEY_FONTS.tall, 'ЖЖ', 1, 9)).toBeNull()
    expect(setText(JERSEY_FONTS.tall, ' ', 1, 9)).toBeNull()
  })
})

describe('room for accents in the print file', () => {
  it('is enough for the tallest and lowest letters', () => {
    for (const id of LETTERING_IDS) {
      const { cap, glyphs } = JERSEY_FONTS[id]
      const ys = Object.values(glyphs).flatMap((g) => [...g[3].matchAll(/([MLVQC])([^MLHVQCZ]*)/g)].flatMap(([, cmd, args]) => {
        const v = (args.match(/-?\d+/g) ?? []).map(Number)
        return cmd === 'V' ? v : v.filter((_, i) => i % 2 === 1)
      }))
      expect(-Math.min(...ys) / cap - 1, id).toBeLessThan(0.8)
      expect(Math.max(...ys) / cap, id).toBeLessThan(0.55)
    }
  })
})

describe('movePath', () => {
  it('scales and moves every kind of point', () => {
    expect(movePath('M1 -2L3 4H5V6Q1 2 3 4Z', 2, 3, 10, 100)).toBe('M12 94L16 112H20V118Q12 106 16 112Z')
  })
  it('knows every command in the files', () => {
    for (const id of LETTERING_IDS) for (const g of Object.values(JERSEY_FONTS[id].glyphs)) expect(g[3]).toMatch(/^[MLHVQCZ0-9 -]*$/)
  })
})

describe('where it goes on the shirt', () => {
  it('never overlaps or runs off, at the smallest and largest sizes', () => {
    for (const end of [0, 1] as const) {
      const print = Object.fromEntries(Object.entries(PRINT_LIMITS).map(([k, v]) => [k, v[end]])) as unknown as PrintSizes
      for (const logoSpot of LOGO_SPOTS) for (const hasLogo of [true, false]) for (const hasName of [true, false]) {
        const at = artLayout({ logoSpot, hasLogo, hasName, print })
        if (at.logo) expect(at.logo.top + at.logo.h).toBeLessThan(at.frontNumber.top)
        if (hasName) expect(at.name.top + at.name.h).toBeLessThan(at.backNumber.top)
        for (const b of [at.frontNumber, at.backNumber]) expect(b.top + b.h).toBeLessThan(SHIRT_H - 45)
      }
    }
  })
  it('keeps text inside its box, to scale', () => {
    const at = artLayout({ logoSpot: null, hasLogo: false, hasName: true, print: USUAL_PRINT })
    const t = placeText(JERSEY_FONTS.tall, '12', at.backNumber)!
    expect(t.height).toBeCloseTo(8 * PER_INCH)
    expect(t.y).toBeCloseTo(at.backNumber.top + at.backNumber.h)
    expect(t.width).toBeLessThanOrEqual(MAX_TEXT_WIDTH * PER_INCH)
  })
})

describe('print settings', () => {
  it('falls back to the usual size for anything missing or silly', () => {
    expect(readPrintSizes(null)).toEqual(USUAL_PRINT)
    expect(readPrintSizes({ backNumber: 10, frontNumber: 99, backName: '3' })).toEqual({ ...USUAL_PRINT, backNumber: 10 })
  })
  it('gives youth sizes the smaller print unless told otherwise', () => {
    expect(isSmallSize({ label: 'Youth M' })).toBe(true)
    expect(isSmallSize({ label: "Men's M" })).toBe(false)
    expect(isSmallSize({ label: 'Youth M', small: false })).toBe(false)
  })
  it('stops an order whose style is no longer offered, and warns about letters it cannot draw', () => {
    const r = checkOrder({
      product: { sizes: [{ label: 'M', extraCents: 0 }], colours: [{ name: 'A', hex: '#000000' }], printColours: [{ name: 'B', hex: '#ffffff' }], minQuantity: 1, hasBackName: true, hasBackNumber: false, hasFrontNumber: false, priceCents: 1, lettering: ['slab'], printSizes: USUAL_PRINT, outlines: ['none'] },
      lines: [{ id: '1', userId: null, label: 'Ivan', printName: 'ИВАН', number: null, size: 'M', confirmed: true }],
      logo: null, logoSpot: null, colour: 'A', printColour: 'B', lettering: 'tall', outline: 'none', outlineColour: null,
    })
    expect(r.problems).toEqual(['Pick a lettering style.'])
    expect(r.warnings.some((w) => w.includes('for Ivan'))).toBe(true)
  })
})
