import Link from 'next/link'
import { Shirt } from 'lucide-react'
import { dayInTimezone, offeredTo, pastDeadline, singlesOpen } from '@/lib/jersey'
import { formatDollars } from '@/lib/money'
import { canAccess } from '@/lib/features'
import { loadJerseyProducts, loadTeamJerseyOrder, type Db } from '@/lib/jersey-store'

/**
 * The way in from the team page: what the viewer should do next, or nothing
 * when there's no order and nothing to order. Never breaks the team page.
 */
export async function JerseyTeamLink({ db, orgId, teamId, leagueId, userId, isManager, timezone }: {
  db: Db; orgId: string; teamId: string; leagueId: string | null; userId: string; isManager: boolean; timezone: string
}) {
  const [allowed, order, products] = await Promise.all([
    canAccess(orgId, 'merchandise_shop'),
    loadTeamJerseyOrder(db, orgId, teamId),
    isManager ? loadJerseyProducts(db, orgId) : Promise.resolve([]),
  ])
  if (!allowed) return null
  const mine = order?.lines.find((l) => l.userId === userId)
  let text: string | null = null
  let urgent = false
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
    if (singlesOpen(order.product, 'open', leagueId)) { text = `Order your shirt: ${formatDollars(order.product.singlePriceCents!)}`; urgent = true }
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
  if (!text) return null
  return (
    <Link href={`/teams/${teamId}/jerseys`} className="press mt-4 flex min-h-14 items-center gap-3 rounded-xl border bg-white px-4 py-3 hover:bg-gray-50">
      <Shirt className="h-5 w-5 shrink-0 text-gray-500" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-900">Team jerseys</span>
        <span className={`block text-sm ${urgent ? 'font-medium text-brand-ink' : 'text-gray-500'}`}>{text}</span>
      </span>
      <span aria-hidden="true" className="text-gray-400">→</span>
    </Link>
  )
}
