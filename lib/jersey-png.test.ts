import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { USUAL_PRINT, type JerseyLine, type JerseyProduct } from './jersey'
import { letteringPngs, PNG_DPI } from './jersey-png'

const product = {
  printColours: [{ name: 'Black', hex: '#000000' }, { name: 'Gold', hex: '#f2b705' }],
  sizes: [{ label: 'M', extraCents: 0 }, { label: 'Youth M', extraCents: 0 }],
  hasBackName: true, hasBackNumber: true, hasFrontNumber: false, printSizes: USUAL_PRINT,
} as unknown as JerseyProduct
const line = (label: string, printName: string | null, number: string | null, size = 'M'): JerseyLine => ({ id: label, userId: null, label, printName, number, size, confirmed: false })
const order = { product, lettering: 'varsity' as const, outline: 'none' as const, outlineColour: null, printColour: 'Black' }
const inches = async (png: Uint8Array) => { const m = await sharp(png).metadata(); return { w: m.width / PNG_DPI, h: m.height / PNG_DPI, m } }

describe('names and numbers as pictures', () => {
  it('names each file like the PDF page and skips what a shirt doesn’t have', async () => {
    const files = await letteringPngs(order, [line('Thảo Nguyễn', 'NGUYỄN', '12'), line('Spare', null, '7'), line('Ivan', 'ИВАН', null), line('Mix', 'LEEИ', null)])
    expect(Object.keys(files)).toEqual([
      'names and numbers/1 Thao Nguyen - back name.png', 'names and numbers/1 Thao Nguyen - back number.png',
      'names and numbers/2 Spare - back number.png', 'names and numbers/4 Mix - back name (LETTERS MISSING).png',
    ])
  })
  it('is real size at 300 dots per inch, see-through, trimmed to the ink', async () => {
    const files = await letteringPngs(order, [line('A', 'LEE', '88'), line('B', 'LEE', '88', 'Youth M')])
    const [name, number, , small] = await Promise.all(Object.values(files).map(inches))
    expect(number.m.density).toBe(300)
    expect(number.m.hasAlpha).toBe(true)
    expect(number.h).toBeCloseTo(USUAL_PRINT.backNumber, 1)
    expect(name.h).toBeCloseTo(USUAL_PRINT.backName, 1)
    expect(small.h).toBeCloseTo(USUAL_PRINT.backNumber * USUAL_PRINT.smallPercent / 100, 1)
    const { data, info } = await sharp(Object.values(files)[1]).raw().toBuffer({ resolveWithObject: true })
    expect(data[3]).toBe(0) // a corner outside the round 8
    expect([...data].some((v, i) => i % info.channels === 3 && v === 255)).toBe(true)
  })
  it('puts a second colour under the number, inside the same size', async () => {
    const png = Object.values(await letteringPngs({ ...order, outline: 'second', outlineColour: 'Gold' }, [line('A', null, '88')]))[0]
    expect((await inches(png)).h).toBeCloseTo(USUAL_PRINT.backNumber, 1)
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    const seen = new Set<string>()
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`)
    expect(seen.has('0,0,0') && seen.has('242,183,5')).toBe(true)
  })
})
