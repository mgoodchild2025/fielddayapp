import { dayInTimezone, offeredTo, pastDeadline, singlesOpen } from '@/lib/jersey'
import { formatDollars } from '@/lib/money'
import { canAccess } from '@/lib/features'
import { loadJerseyProducts, loadTeamJerseyOrder, type Db } from '@/lib/jersey-store'

export interface JerseyStatusInput {
  db: Db; orgId: string; teamId: string; leagueId: string | null; userId: string; isManager: boolean; timezone: string
}

/** What this viewer should do next about the team's jerseys, or null when there's nothing to say. */
export async function teamJerseyStatus({ db, orgId, teamId, leagueId, userId, isManager, timezone }: JerseyStatusInput): Promise<{
  text: string
  urgent: boolean
  /** Waiting on this viewer. An offer to buy a shirt isn't: nobody has to. */
  todo: boolean
} | null> {
  const [allowed, order, products] = await Promise.all([
    canAccess(orgId, 'merchandise_shop'),
    loadTeamJerseyOrder(db, orgId, teamId),
    isManager ? loadJerseyProducts(db, orgId) : Promise.resolve([]),
  ])
  if (!allowed) return null
  const mine = order?.lines.find((l) => l.userId === userId)
  let text: string | null = null
  let urgent = false
  let offer = false
  const own = order && order.product.singlePriceCents !== null
    ? (await db.from('team_jersey_orders').select('status, paid_at').eq('team_id', teamId).eq('organization_id', orgId)
        .eq('is_single', true).eq('created_by', userId).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(1)).data?.[0]
    : undefined
  if (own?.status === 'collecting' || own?.status === 'checkout') {
    text = own.paid_at ? 'Your shirt is open for changes' : 'Finish ordering your shirt'
    urgent = true
  } else if (own && !mine) {
    text = !own.paid_at ? 'Your shirt isn’t paid yet' : own.status === 'ready' ? 'Your shirt is ready for pickup' : own.status === 'delivered' ? 'Handed out' : 'Your shirt is ordered'
    urgent = !own.paid_at || own.status === 'ready'
  } else if (order?.status === 'open') {
    if (singlesOpen(order.product, 'open', leagueId)) { text = `Order your shirt: ${formatDollars(order.product.singlePriceCents!)}`; urgent = true; offer = true }
  } else if (order?.status === 'collecting' && order.payMode === 'players') {
    if (isManager) { text = 'Finish the design so your team can order'; urgent = true }
  } else if (order?.status === 'collecting') {
    if (mine && !mine.confirmed) { text = 'Check your shirt, or say no'; urgent = true }
    else if (isManager) {
      const waiting = order.lines.filter((l) => l.userId && !l.confirmed).length
      text = order.lines.length === 0 ? 'No shirts on the order yet' : waiting > 0 ? `${waiting} of ${order.lines.length} still to confirm` : 'Ready to submit'
    } else if (mine) text = 'Your shirt is confirmed'
    else if (order.declined.some((l) => l.userId === userId)) text = 'You’re not getting a shirt'
  } else if (order?.status === 'checkout') {
    if (isManager) { text = 'Finish paying to send the order'; urgent = true } else if (mine) text = 'Your shirt is confirmed'
  } else if (order && !isManager && !mine) {
    if (singlesOpen(order.product, order.status, leagueId)) text = 'Order your own shirt'
  } else if (order) {
    if (isManager && !order.pay.paidAt) { text = 'Submitted, not paid yet'; urgent = true }
    else if (isManager || mine) text = order.status === 'ready' ? 'Ready for pickup' : order.status === 'delivered' ? 'Handed out' : 'Order submitted'
  } else {
    const today = dayInTimezone(timezone)
    if (products.some((p) => offeredTo(p, leagueId) && !pastDeadline(p.orderDeadline, today))) text = 'Design and order your team’s shirts'
  }
  return text ? { text, urgent, todo: urgent && !offer } : null
}

/** The dashboard's jersey to-dos. Only teams with a live order are looked at; a failure shows none. */
export async function jerseyTodos(
  base: Pick<JerseyStatusInput, 'db' | 'orgId' | 'userId' | 'timezone'>,
  teams: { teamId: string; teamName: string; leagueId: string; isManager: boolean }[],
): Promise<{ teamId: string; teamName: string; text: string }[]> {
  if (teams.length === 0) return []
  try {
    const { data } = await base.db.from('team_jersey_orders').select('team_id')
      .eq('organization_id', base.orgId).in('team_id', teams.map((t) => t.teamId)).not('status', 'in', '(cancelled,delivered)')
    const live = new Set((data ?? []).map((r) => r.team_id))
    const found = await Promise.all(teams.filter((t) => live.has(t.teamId)).map(async (t) => {
      const status = await teamJerseyStatus({ ...base, teamId: t.teamId, leagueId: t.leagueId, isManager: t.isManager })
      return status?.todo ? [{ teamId: t.teamId, teamName: t.teamName, text: status.text }] : []
    }))
    return found.flat()
  } catch (err) {
    console.error('[dashboard] jersey to-dos failed', err)
    return []
  }
}
