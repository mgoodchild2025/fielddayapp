/**
 * Session costs (migration 215): a rate an event pays for each session it
 * actually runs — court rental by the hour, a referee per session. Pure rules;
 * loading and saving live in actions/finances.ts. Tested in
 * session-costs.test.ts.
 *
 *  - A session's cost = rate × its length (per hour) or the rate (per session).
 *  - It counts once the session has started and wasn't cancelled ("held");
 *    later sessions are "upcoming" — a projection, never counted as spent.
 *  - Sessions group by the ORG's calendar month (a 9pm session on Oct 31 in
 *    Toronto is October, not November UTC).
 *  - A month is paid when the admin records it (an event_expenses row with
 *    session_cost_id + cost_month); the paid amount is what was actually paid.
 */

export interface CostRule { rateCents: number; unit: 'hour' | 'session' }
export interface CostSession { scheduledAt: string; durationMinutes: number; cancelled: boolean }
export interface PaidMonth { expenseId: string; amountCents: number; paidOn: string | null }

export interface CostMonth {
  month: string          // 'YYYY-MM'
  label: string          // 'October 2026'
  held: number
  heldMinutes: number
  heldCents: number
  upcoming: number
  upcomingCents: number
  paid: PaidMonth | null
}

export interface SessionCostSummary {
  months: CostMonth[]
  held: number
  heldMinutes: number
  heldCents: number
  upcoming: number
  upcomingCents: number
  /** What was actually paid (the recorded amounts). */
  paidCents: number
  /** Held sessions in months not yet marked paid — owed. */
  owedCents: number
}

export function sessionCostCents(rule: CostRule, durationMinutes: number): number {
  if (rule.unit === 'session') return rule.rateCents
  return Math.round(rule.rateCents * Math.max(0, durationMinutes) / 60)
}

/** The org-timezone calendar day ('YYYY-MM-DD') of an instant. */
export function orgDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** "8 h", "7.5 h", "90 min". */
export function hoursLabel(minutes: number): string {
  if (minutes > 0 && minutes < 60) return `${minutes} min`
  const h = Math.round((minutes / 60) * 100) / 100
  return `${h} h`
}

export function summarizeSessionCosts(
  rule: CostRule,
  sessions: CostSession[],
  opts: { timeZone: string; nowMs: number; paid: Map<string, PaidMonth> },
): SessionCostSummary {
  const byMonth = new Map<string, CostMonth>()
  const monthOf = (m: string) => {
    let row = byMonth.get(m)
    if (!row) {
      row = { month: m, label: monthLabel(m), held: 0, heldMinutes: 0, heldCents: 0, upcoming: 0, upcomingCents: 0, paid: opts.paid.get(m) ?? null }
      byMonth.set(m, row)
    }
    return row
  }
  for (const s of sessions) {
    if (s.cancelled) continue
    const row = monthOf(orgDay(s.scheduledAt, opts.timeZone).slice(0, 7))
    const cents = sessionCostCents(rule, s.durationMinutes)
    if (Date.parse(s.scheduledAt) <= opts.nowMs) {
      row.held++; row.heldMinutes += s.durationMinutes; row.heldCents += cents
    } else {
      row.upcoming++; row.upcomingCents += cents
    }
  }
  // A paid month with no sessions left (all cancelled after paying) still shows.
  for (const m of opts.paid.keys()) monthOf(m)

  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month))
  const sum = (f: (m: CostMonth) => number) => months.reduce((t, m) => t + f(m), 0)
  return {
    months,
    held: sum((m) => m.held),
    heldMinutes: sum((m) => m.heldMinutes),
    heldCents: sum((m) => m.heldCents),
    upcoming: sum((m) => m.upcoming),
    upcomingCents: sum((m) => m.upcomingCents),
    paidCents: sum((m) => m.paid?.amountCents ?? 0),
    owedCents: sum((m) => (m.paid ? 0 : m.heldCents)),
  }
}
