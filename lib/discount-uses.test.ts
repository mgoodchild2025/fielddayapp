import { describe, expect, it } from 'vitest'
import { shapeDiscountUses } from './discount-uses'

describe('discount uses', () => {
  it('names players (guests too), groups a shop checkout, newest first', () => {
    const uses = shapeDiscountUses(
      [
        { id: 'p1', status: 'paid', amount_cents: 4500, discount_cents: 500, created_at: '2026-10-01', paid_at: '2026-10-02', league: { name: 'Fall' }, player: { full_name: 'Sam Lee', email: 's@x.com' }, registration: null },
        { id: 'p2', status: 'pending', amount_cents: 4500, discount_cents: 500, created_at: '2026-10-05', paid_at: null, league: [{ name: 'Fall' }], player: null, registration: { guest_name: 'Guest Gail' } },
        { id: 'p3', status: 'manual', amount_cents: 0, discount_cents: 5000, created_at: '2026-09-01', paid_at: null, league: null, player: { full_name: null, email: 'jo@x.com' }, registration: null },
      ],
      [
        { id: 'o1', payment_id: 'pay9', status: 'paid', discount_cents: 200, created_at: '2026-10-03', buyer_name: null, buyer: { full_name: 'Ana Ruiz' } },
        { id: 'o2', payment_id: 'pay9', status: 'paid', discount_cents: 300, created_at: '2026-10-03', buyer_name: null, buyer: { full_name: 'Ana Ruiz' } },
      ],
    )
    expect(uses.map((u) => [u.name, u.where, u.savedCents, u.status])).toEqual([
      ['Guest Gail', 'Fall', 500, 'Owes'],
      ['Ana Ruiz', 'Shop', 500, 'Paid'],
      ['Sam Lee', 'Fall', 500, 'Paid'],
      ['jo', 'Event', 5000, 'Free'],
    ])
  })
  it('a team fee is named by the team', () => {
    const [u] = shapeDiscountUses([{ id: 't1', status: 'pending', amount_cents: 40000, discount_cents: 5000, created_at: '2026-11-25', paid_at: null, league: { name: 'Winter' }, player: { full_name: 'Matt G', email: 'm@x.com' }, registration: null, team: { name: 'Pancakes' } }], [])
    expect([u.name, u.status]).toEqual(['Pancakes · team fee', 'Owes'])
  })
})
