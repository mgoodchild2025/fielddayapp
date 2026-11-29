import { describe, expect, it } from 'vitest'
import { hoursLabel, monthLabel, orgDay, sessionCostCents, summarizeSessionCosts } from './session-costs'

const TZ = 'America/Toronto'
const s = (iso: string, minutes = 120, cancelled = false) => ({ scheduledAt: iso, durationMinutes: minutes, cancelled })

describe('session costs', () => {
  it('prices by the hour or by the session', () => {
    expect(sessionCostCents({ rateCents: 6000, unit: 'hour' }, 120)).toBe(12000)
    expect(sessionCostCents({ rateCents: 6000, unit: 'hour' }, 90)).toBe(9000)
    expect(sessionCostCents({ rateCents: 4500, unit: 'session' }, 90)).toBe(4500)
  })

  it('a 9pm Oct 31 Toronto session is October, not November', () => {
    expect(orgDay('2026-11-01T01:00:00Z', TZ)).toBe('2026-10-31')
    expect(monthLabel('2026-10')).toBe('October 2026')
  })

  it('held vs upcoming, cancelled skipped, paid months owe nothing', () => {
    const now = Date.parse('2026-11-15T12:00:00Z')
    const sum = summarizeSessionCosts(
      { rateCents: 6000, unit: 'hour' },
      [
        s('2026-10-04T23:00:00Z'), s('2026-10-11T23:00:00Z'), s('2026-11-01T01:00:00Z'), // October (last is 9pm Oct 31)
        s('2026-11-08T00:00:00Z'), s('2026-11-08T00:00:00Z', 120, true),                  // Nov: one held, one cancelled
        s('2026-11-22T00:00:00Z'), s('2026-12-06T00:00:00Z', 90),                         // upcoming
      ],
      { timeZone: TZ, nowMs: now, paid: new Map([['2026-10', { expenseId: 'e1', amountCents: 37500, paidOn: '2026-10-31' }]]) },
    )
    expect(sum.months.map((m) => [m.month, m.held, m.heldCents, m.upcoming, m.upcomingCents, !!m.paid])).toEqual([
      ['2026-10', 3, 36000, 0, 0, true],
      ['2026-11', 1, 12000, 1, 12000, false],
      ['2026-12', 0, 0, 1, 9000, false],
    ])
    expect(sum.heldCents).toBe(48000)
    expect(sum.paidCents).toBe(37500)   // what was actually paid
    expect(sum.owedCents).toBe(12000)   // November's held session
    expect(sum.upcomingCents).toBe(21000)
    expect(sum.heldMinutes).toBe(480)
  })

  it('hours read naturally', () => {
    expect(hoursLabel(480)).toBe('8 h')
    expect(hoursLabel(450)).toBe('7.5 h')
    expect(hoursLabel(45)).toBe('45 min')
  })
})
