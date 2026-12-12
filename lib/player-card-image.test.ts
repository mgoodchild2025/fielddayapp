import { describe, it, expect } from 'vitest'
import { cardImageModel, plainText, photoCrop, photoFit, medalShelf, SHELF_MAX } from './player-card-image'
import type { PlayerCardData } from './player-card'

const NO_MEDALS = { gold: 0, silver: 0, bronze: 0, tier_champion: 0 }

function card(over: Partial<PlayerCardData> = {}): PlayerCardData {
  return {
    bio: { name: 'Sam Lee', photoUrl: null, teamName: 'Net Results', position: 'Setter', jerseyNumber: '7', hometown: 'Guelph', yearsPlaying: 3 },
    career: {
      seasons: [],
      seasonCount: 3,
      tables: [{
        sport: 'volleyball', recordColumns: true,
        columns: [{ key: '__w', label: 'W' }, { key: '__l', label: 'L' }, { key: '__t', label: 'T' }],
        rows: [], totals: { __w: 21, __l: 9, __t: 0 },
      }],
    },
    medals: NO_MEDALS,
    ...over,
  }
}

describe('plainText', () => {
  it('drops emoji and trims', () => {
    expect(plainText('  Spike 🏐 queen 👑🏽 ', 40)).toBe('Spike queen')
    expect(plainText('🔥🔥', 40)).toBeNull()
    expect(plainText(null, 40)).toBeNull()
  })
  it('cuts long text with an ellipsis', () => {
    expect(plainText('abcdefghij', 5)).toBe('abcd…')
  })
})

describe('cardImageModel', () => {
  it('words a team-record player', () => {
    const m = cardImageModel(card())
    expect(m.name).toBe('Sam Lee')
    expect(m.initial).toBe('S')
    expect(m.numberLine).toBe('#7 · Setter')
    expect(m.meta).toBe('3rd season · Guelph')
    // Ties at zero are left out.
    expect(m.stats).toEqual([
      { label: 'Seasons', value: '3' },
      { label: 'Wins', value: '21' },
      { label: 'Losses', value: '9' },
    ])
    expect(m.rookie).toBe(false)
  })

  it('uses real stat columns, three numbers at most, medals on the shelf', () => {
    const m = cardImageModel(card({
      career: {
        seasons: [], seasonCount: 2, reigningChampion: true,
        tables: [{
          sport: 'volleyball', recordColumns: false,
          columns: [{ key: 'kills', label: 'Kills' }, { key: 'aces', label: 'Aces' }, { key: 'blocks', label: 'Blocks' }],
          rows: [], totals: { kills: 140, aces: 22, blocks: 9 },
        }],
      },
      medals: { gold: 1, silver: 1, bronze: 0, tier_champion: 0 },
    }))
    expect(m.stats.map((s) => s.label)).toEqual(['Seasons', 'Kills', 'Aces'])
    expect(m.shelf).toEqual([{ kind: 'gold', count: 1 }, { kind: 'silver', count: 1 }])
    expect(m.champion).toBe(true)
    expect(m.medals).toEqual({ gold: 1, silver: 1, bronze: 0, titles: 0 })
  })

  it('handles a rookie with no card details', () => {
    const m = cardImageModel(card({
      bio: { name: '', photoUrl: null },
      career: { seasons: [], tables: [], seasonCount: 1 },
    }))
    expect(m.name).toBe('Player')
    expect(m.numberLine).toBeNull()
    expect(m.meta).toBeNull()
    expect(m.stats).toEqual([{ label: 'Season', value: '1' }])
    expect(m.rookie).toBe(true)
  })
})

describe('photoCrop', () => {
  it('cuts a tall photo a little above centre', () => {
    // 1000×2000 into a 1:1 box: 1000 tall, 40% of the spare 1000 above.
    expect(photoCrop(1000, 2000, 500, 500)).toEqual({ left: 0, top: 400, width: 1000, height: 1000 })
  })
  it('centres a wide photo', () => {
    expect(photoCrop(3000, 1000, 1000, 1000)).toEqual({ left: 1000, top: 0, width: 1000, height: 1000 })
  })
  it('uses the whole photo when the shape already matches', () => {
    expect(photoCrop(980, 760, 980, 760)).toEqual({ left: 0, top: 0, width: 980, height: 760 })
  })
})

describe('photoFit', () => {
  it('fills the box when the shapes are close', () => {
    expect(photoFit(1500, 1000, 980, 660)).toBe('cover')
    expect(photoFit(1200, 900, 980, 660)).toBe('cover') // 4:3 keeps 90% of its height
    expect(photoFit(1000, 900, 980, 660)).toBe('contain') // would lose a quarter of its height
  })
  it('shows a tall phone photo whole', () => {
    expect(photoFit(900, 1200, 980, 660)).toBe('contain')
    expect(photoFit(1080, 1920, 980, 660)).toBe('contain')
  })
})

describe('medalShelf', () => {
  it('lines medals up one by one, best first', () => {
    expect(medalShelf({ gold: 1, silver: 0, bronze: 2, title: 1 })).toEqual([
      { kind: 'gold', count: 1 }, { kind: 'bronze', count: 1 }, { kind: 'bronze', count: 1 }, { kind: 'title', count: 1 },
    ])
  })
  it('groups by kind once there are too many', () => {
    expect(medalShelf({ gold: SHELF_MAX, silver: 1, bronze: 0, title: 0 })).toEqual([
      { kind: 'gold', count: SHELF_MAX }, { kind: 'silver', count: 1 },
    ])
  })
  it('is empty without medals', () => {
    expect(medalShelf({ gold: 0, silver: 0, bronze: 0, title: 0 })).toEqual([])
  })
})
