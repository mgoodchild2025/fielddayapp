import { describe, expect, it } from 'vitest'
import {
  checkOrder, cleanNumber, cleanPrintName, countBySize, dayInTimezone, defaultPrintName, guessTypedShirts, logoWarnings,
  makeQuote, matchSize, offeredTo, orderTotalCents, pastDeadline, withQuote,
  type JerseyLine, type JerseyLogo, type JerseyProduct, asSingle, singlesOpen, orderName, USUAL_PRINT } from './jersey'

const product: JerseyProduct = {
  id: 'p', name: 'Tee', description: null, sizeChartUrl: null, priceCents: 3000,
  colours: [{ name: 'Navy', hex: '#0b1f4b' }, { name: 'White', hex: '#ffffff' }],
  printColours: [{ name: 'White', hex: '#ffffff' }, { name: 'Black', hex: '#111111' }],
  sizes: [{ label: 'S', extraCents: 0 }, { label: 'M', extraCents: 0 }, { label: 'XXL', extraCents: 300 }],
  logoSpots: ['left_chest', 'centre_chest'], hasFrontNumber: false, hasBackName: true, hasBackNumber: true,
  minQuantity: 2, orderDeadline: null, leagueIds: null, isActive: true, payInstructions: null, singlePriceCents: null,
  lettering: ['tall', 'slab'], printSizes: USUAL_PRINT, printNotes: null, outlines: ['none', 'gap', 'second'], outlineExtraCents: 300,
}
const line = (o: Partial<JerseyLine>): JerseyLine => ({ id: 'x', userId: 'u', label: 'Sam Lee', printName: 'LEE', number: '7', size: 'M', confirmed: true, ...o })
const logo: JerseyLogo = { fileName: 'l.png', type: 'png', width: 2000, height: 1800, hasBackground: false, canPreview: true }
const check = (lines: JerseyLine[], o: Partial<Parameters<typeof checkOrder>[0]> = {}) =>
  checkOrder({ product, lines, logo, logoSpot: 'centre_chest', colour: 'Navy', printColour: 'White', lettering: 'tall', outline: 'none', outlineColour: null, ...o })

describe('names and numbers', () => {
  it('starts with the surname, in capitals', () => {
    expect(defaultPrintName('Sam Lee')).toBe('LEE')
    expect(defaultPrintName('Anna Van Dyk')).toBe('VAN DYK')
    expect(defaultPrintName('Pelé')).toBe('PELÉ')
    expect(defaultPrintName('  ')).toBeNull()
  })
  it('keeps printable characters only and fits the shirt', () => {
    expect(cleanPrintName('O’Brien-Smith')).toBe("O'BRIEN-SMITH")
    expect(cleanPrintName('<b>🏐 Ace</b>')).toBe('B ACEB')
    expect(cleanPrintName('Abcdefghijklmnopqrs')).toHaveLength(14)
    expect(cleanPrintName('🏐')).toBeNull()
  })
  it('keeps leading zeros and refuses anything past 99', () => {
    expect(cleanNumber('07')).toBe('07')
    expect(cleanNumber(' #12 ')).toBe('12')
    expect(cleanNumber('100')).toBeNull()
    expect(cleanNumber('MVP')).toBeNull()
  })
})

describe('sizes', () => {
  it('matches the same label but never guesses a cut', () => {
    expect(matchSize('XXL', [{ label: '2XL', extraCents: 0 }])).toBe('2XL')
    expect(matchSize('M', product.sizes)).toBe('M')
    expect(matchSize('M', [{ label: "Men's M", extraCents: 0 }])).toBeNull()
    expect(matchSize(null, product.sizes)).toBeNull()
  })
  it('counts and prices them in order', () => {
    const lines = [line({ size: 'XXL' }), line({ size: 'S' }), line({ size: 'XXL' }), line({ size: null })]
    expect(countBySize(product.sizes, lines)).toEqual([{ size: 'S', count: 1 }, { size: 'XXL', count: 2 }, { size: 'No size', count: 1 }])
    expect(orderTotalCents(product, lines.slice(0, 3))).toBe(9600)
  })
})

describe('when and where it is offered', () => {
  it('counts the deadline day itself', () => {
    expect(pastDeadline('2026-12-22', '2026-12-22')).toBe(false)
    expect(pastDeadline('2026-12-22', '2026-12-23')).toBe(true)
    expect(pastDeadline(null, '2026-12-23')).toBe(false)
  })
  it("uses the club's day, not UTC's", () => {
    expect(dayInTimezone('America/Toronto', new Date('2026-12-23T03:00:00Z'))).toBe('2026-12-22')
  })
  it('is offered to every event unless some are picked', () => {
    expect(offeredTo(product, 'a')).toBe(true)
    expect(offeredTo({ ...product, leagueIds: ['b'] }, 'a')).toBe(false)
    expect(offeredTo({ ...product, isActive: false }, 'a')).toBe(false)
  })
})

describe('checkOrder', () => {
  it('passes a complete order', () => {
    expect(check([line({}), line({ number: '8' })])).toEqual({ problems: [], warnings: [] })
  })
  it('stops on a missing or withdrawn size and the minimum', () => {
    const { problems } = check([line({ size: 'XS' })])
    expect(problems).toEqual(['This jersey needs at least 2 shirts. You have 1.', 'Pick a size for Sam Lee.'])
  })
  it('lets an admin waive the minimum', () => {
    const r = check([line({})], { waiveMinimum: true })
    expect(r.problems).toEqual([])
    expect(r.warnings).toHaveLength(1)
  })
  it('keeps a paid order at what was paid, but lets a name or same-price size change', () => {
    const paid = { paidTotalCents: 6000 }
    expect(check([line({ printName: 'LEIGH', size: 'S' }), line({ number: '8' })], paid).problems).toEqual([])
    expect(check([line({ size: 'XXL' }), line({ number: '8' })], paid).problems[0]).toMatch(/\$60\. They now come to \$63/)
  })
  it('only warns about duplicate numbers; 7 and 07 are different', () => {
    expect(check([line({}), line({ label: 'Jo' })]).warnings).toEqual(['Sam Lee and Jo have the same number (7).'])
    expect(check([line({}), line({ label: 'Jo' })]).problems).toEqual([])
    expect(check([line({}), line({ number: '07' })]).warnings).toEqual([])
  })
  it('warns when players have not confirmed, but not about spares', () => {
    expect(check([line({ confirmed: false }), line({ userId: null, number: '9', confirmed: false })]).warnings).toEqual(["Sam Lee hasn't confirmed yet."])
  })
  it('warns when the print disappears into the shirt', () => {
    expect(check([line({}), line({ number: '8' })], { colour: 'White' }).warnings).toEqual(['White print is hard to read on a White shirt.'])
  })
})

describe('logoWarnings', () => {
  it('needs more pixels for a bigger print, none for a vector', () => {
    const small = { ...logo, width: 800, height: 700 }
    expect(logoWarnings(small, 'left_chest')).toEqual([])
    expect(logoWarnings(small, 'centre_chest')[0]).toMatch(/800×700.*1500/)
    expect(logoWarnings({ ...small, type: 'svg' }, 'centre_chest')).toEqual([])
  })
  it('flags a solid background', () => {
    expect(logoWarnings({ ...logo, hasBackground: true }, 'left_chest')).toHaveLength(1)
  })
})

describe('quote', () => {
  it('keeps the terms the order went in with', () => {
    const q = makeQuote(product, [line({}), line({ size: 'XXL' })])
    expect(q.totalCents).toBe(6300)
    expect(withQuote({ ...product, priceCents: 9900, name: 'New' }, q)).toMatchObject({ priceCents: 3000, name: 'Tee' })
  })
})

describe('shirts ordered one at a time', () => {
  const offered = { ...product, isActive: true, leagueIds: null, priceCents: 3000, singlePriceCents: 4500, minQuantity: 8, orderDeadline: '2026-01-01' }
  it('has its own price, and no minimum or team deadline', () => {
    expect(asSingle(offered)).toMatchObject({ priceCents: 4500, minQuantity: 1, orderDeadline: null })
  })
  it('opens only once the design is set, and only where singles are offered', () => {
    for (const s of ['open', 'submitted', 'ordered', 'ready', 'delivered'] as const) expect(singlesOpen(offered, s, null)).toBe(true)
    for (const s of ['collecting', 'checkout', 'cancelled'] as const) expect(singlesOpen(offered, s, null)).toBe(false)
    expect(singlesOpen({ ...offered, singlePriceCents: null }, 'open', null)).toBe(false)
    expect(singlesOpen({ ...offered, isActive: false }, 'open', null)).toBe(false)
    expect(singlesOpen({ ...offered, leagueIds: ['a'] }, 'open', 'b')).toBe(false)
  })
  it('names the player', () => {
    expect(orderName({ is_single: true, buyer_name: 'Jo Park', team_name: 'Nets' })).toBe('Jo Park (Nets)')
    expect(orderName({ is_single: false, buyer_name: null, team_name: 'Nets' })).toBe('Nets')
  })
})

describe('shirts typed in before the player joined', () => {
  const typed = (id: string, label: string) => ({ id, userId: null, label })
  const sam = { userId: 'sam', name: 'Sam Lee' }
  const guess = (labels: string[], people = [sam]) => Object.fromEntries(guessTypedShirts(labels.map((l, i) => typed(String(i), l)), people))
  it('spots the same person however they were typed', () => {
    for (const l of ['Sam Lee', 'sam lee ', 'Sam', 'Sam L.', 'Lee', 'Sám']) expect(guess(['Spare', l])).toEqual({ sam: '1' })
    expect(guess(['Jo S.'], [{ userId: 'jo', name: 'Jo van Smit' }])).toEqual({ jo: '0' })
  })
  it('leaves anyone else alone', () => {
    for (const l of ['Spare', 'Samir', 'Sam Smith', 'Sam Lee Jr', '?']) expect(guess([l])).toEqual({})
    expect(guessTypedShirts([{ id: '1', userId: 'x', label: 'Sam Lee' }], [sam]).size).toBe(0)
  })
  it('doesn’t guess when a name fits two shirts or two people', () => {
    expect(guess(['Sam', 'Sam L'])).toEqual({})
    expect(guess(['Sam'], [sam, { userId: 'b', name: 'Sam Roy' }])).toEqual({})
  })
})
