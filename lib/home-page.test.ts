import { describe, expect, it } from 'vitest'
import { cardColumns, mergeSections, splitAbout } from './home-page'

const defaults = ['events', 'champions', 'about', 'staff', 'photos'].map((key) => ({ key, visible: true }))
const keys = (l: { key: string }[]) => l.map((s) => s.key)

describe('mergeSections', () => {
  it('uses the default order when nothing is saved', () => {
    expect(keys(mergeSections(null, defaults))).toEqual(keys(defaults))
  })
  it('puts a new section after the one before it, keeping the saved order', () => {
    const stored = [{ key: 'staff', visible: true }, { key: 'events', visible: true }, { key: 'about', visible: false }, { key: 'photos', visible: true }]
    const merged = mergeSections(stored, defaults)
    expect(keys(merged)).toEqual(['staff', 'events', 'champions', 'about', 'photos'])
    expect(merged.find((s) => s.key === 'about')!.visible).toBe(false)
  })
  it('drops sections another theme had', () => {
    expect(keys(mergeSections([{ key: 'sponsors', visible: true }], defaults))).toEqual(keys(defaults))
  })
})

describe('cardColumns', () => {
  it('fills the row for one, two and four cards', () => {
    expect(cardColumns(1)).toBe('grid-cols-1')
    expect(cardColumns(2)).not.toContain('lg:')
    expect(cardColumns(4)).not.toContain('lg:')
    expect(cardColumns(3)).toContain('lg:grid-cols-3')
  })
})

describe('splitAbout', () => {
  it('leaves short text whole', () => {
    expect(splitAbout('Hello.\n\nShort second paragraph.')).toEqual({ lead: 'Hello.\n\nShort second paragraph.', rest: null })
  })
  it('folds everything after the first paragraph when it is long', () => {
    const long = 'x'.repeat(250)
    expect(splitAbout(`First.\n\n${long}\n\nLast.`)).toEqual({ lead: 'First.', rest: `${long}\n\nLast.` })
  })
})
