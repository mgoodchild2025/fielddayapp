import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { newsDue, readWhatsNew, RALLY_NEWS_PUSHES, type RallyNewsPush } from './rally-news'

const n = (id: number, date: string): RallyNewsPush => ({ id, date, title: 't', body: 'b' })

describe('newsDue', () => {
  it('sends what is fresh and not sent, oldest first', () => {
    const items = [n(3, '2026-12-10'), n(2, '2026-12-09'), n(1, '2026-12-01')]
    expect(newsDue(items, new Set(), '2026-12-10').map((x) => x.id)).toEqual([2, 3])
    expect(newsDue(items, new Set([2]), '2026-12-10').map((x) => x.id)).toEqual([3])
  })
  it('never sends one dated in the future or past the fresh window', () => {
    expect(newsDue([n(1, '2026-12-11')], new Set(), '2026-12-10')).toEqual([])
    expect(newsDue([n(1, '2026-12-02')], new Set(), '2026-12-10')).toEqual([])
    expect(newsDue([n(1, '2026-12-03')], new Set(), '2026-12-10').length).toBe(1)
  })
})

describe('the game page and the push list agree', () => {
  const html = readFileSync(join(__dirname, '..', 'public', 'rally-point', 'index.html'), 'utf8')
  const list = readWhatsNew(html)
  it('reads the game list', () => {
    expect(list.size).toBeGreaterThan(0)
    const ids = [...list.keys()]
    expect(ids).toEqual([...ids].sort((a, b) => b - a)) // newest first
    expect(new Set(ids).size).toBe(ids.length) // no id twice
  })
  it('every push is a What\'s new line with the same date', () => {
    for (const p of RALLY_NEWS_PUSHES) expect(list.get(p.id), `push ${p.id}`).toBe(p.date)
  })
  it('pushes are short enough for a lock screen', () => {
    for (const p of RALLY_NEWS_PUSHES) { expect(p.title.length).toBeLessThanOrEqual(60); expect(p.body.length).toBeLessThanOrEqual(140) }
  })
})
