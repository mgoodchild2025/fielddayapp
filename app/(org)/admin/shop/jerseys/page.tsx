import { headers } from 'next/headers'
import Link from 'next/link'
import { Shirt } from 'lucide-react'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'
import { canAccess } from '@/lib/features'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { formatDateOnly } from '@/lib/format-time'
import { formatDollars } from '@/lib/money'
import { dayInTimezone, pastDeadline, type JerseyQuote, type JerseyStatus } from '@/lib/jersey'
import { loadJerseyProducts } from '@/lib/jersey-store'
import { payState } from '@/lib/jersey-pay'
import { JerseyPayPill, JerseyStatusPill } from '@/components/jerseys/jersey-status'
import { AdminSingles, type AdminSingle } from '@/components/jerseys/admin-singles'
import { ShopTabs } from '@/components/merchandise/shop-tabs'
import { EmptyState } from '@/components/ui/empty-state'
import { UpgradePrompt } from '@/components/ui/upgrade-prompt'

export const metadata: Metadata = { title: 'Team jerseys' }

export default async function AdminJerseysPage() {
  const org = await getCurrentOrg(await headers())
  await requireOrgMember(org, ['org_admin'])
  if (!(await canAccess(org.id, 'merchandise_shop'))) {
    return (
      <div className="max-w-3xl">
        <h1 className="text-2xl font-bold mb-6">Shop</h1>
        <UpgradePrompt feature="Merchandise shop" requiredTier="pro" />
      </div>
    )
  }
  const db = createServiceRoleClient()
  const [products, { data: orders }, { data: singleRows }, tz] = await Promise.all([
    loadJerseyProducts(db, org.id),
    db.from('team_jersey_orders')
      .select('id, team_name, event_name, status, colour, quote, pay_mode, submitted_at, paid_at, paid_cents, refunded_cents, created_at, team_id, product:jersey_products(name), team_jersey_lines(count)')
      .is('team_jersey_lines.declined_at', null)
      .eq('organization_id', org.id).eq('is_single', false).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(300),
    // Half-finished ones aren't the club's to act on yet.
    db.from('team_jersey_orders')
      .select('id, team_id, team_name, event_name, buyer_name, status, colour, paid_at, paid_cents, refunded_cents, product:jersey_products(name), team_jersey_lines(print_name, number, size)')
      .eq('organization_id', org.id).eq('is_single', true).not('status', 'in', '(collecting,checkout,cancelled)').order('created_at', { ascending: false }).limit(500),
    getOrgTimezone(org.id),
  ])
  const today = dayInTimezone(tz)
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: tz })

  const singles: AdminSingle[] = (singleRows ?? []).map((o) => {
    const l = o.team_jersey_lines[0]
    const product = Array.isArray(o.product) ? o.product[0] : o.product
    return {
      id: o.id, team: o.team_name, event: o.event_name, name: o.buyer_name ?? 'Player', status: o.status as JerseyStatus,
      detail: [l?.print_name, l?.number, l?.size, product?.name, o.colour].filter(Boolean).join(' · '),
      pay: payState({ paidAt: o.paid_at, paidCents: o.paid_cents, refundedCents: o.refunded_cents }),
    }
  })
  const singlesOf = (teamId: string | null) => (singleRows ?? []).filter((s) => teamId && s.team_id === teamId).length

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Shop</h1>
        <p className="text-sm text-gray-500 mt-1">Set up the jerseys teams can order, and see every team’s order.</p>
      </div>
      <ShopTabs activeTab="jerseys" />

      <section aria-labelledby="jersey-orders" className="space-y-3">
        <h2 id="jersey-orders" className="font-semibold text-gray-900">Team orders</h2>
        {(orders ?? []).length === 0 ? (
          <EmptyState icon={Shirt} title="No jersey orders yet" hint={products.some((p) => p.isActive) ? 'Captains start an order from their team page.' : 'Set up a jersey below, then captains can order it from their team page.'} />
        ) : (
          <ul className="divide-y rounded-lg border bg-white">
            {(orders ?? []).map((o) => {
              const quote = o.quote as unknown as JerseyQuote | null
              const product = Array.isArray(o.product) ? o.product[0] : o.product
              const count = quote?.quantity ?? (o.team_jersey_lines as unknown as { count: number }[])[0]?.count ?? 0
              return (
                <li key={o.id}>
                  <Link href={`/admin/shop/jerseys/${o.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-gray-900">{o.team_name}</span>
                      <span className="block text-sm text-gray-500">
                        {[o.event_name, quote?.productName ?? product?.name, o.colour, o.pay_mode === 'players' ? `players order their own (${singlesOf(o.team_id)} so far)` : `${count} ${count === 1 ? 'shirt' : 'shirts'}`].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="flex flex-wrap justify-end gap-1">
                        {(o.paid_at || !['collecting', 'open', 'checkout'].includes(o.status)) && <JerseyPayPill state={payState({ paidAt: o.paid_at, paidCents: o.paid_cents, refundedCents: o.refunded_cents })} />}
                        <JerseyStatusPill status={o.status as JerseyStatus} />
                      </span>
                      <span className="mt-1 block text-xs text-gray-500">{o.submitted_at && !['collecting', 'checkout'].includes(o.status) ? `Submitted ${day(o.submitted_at)}` : `Started ${day(o.created_at)}`}</span>
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {singles.length > 0 && (
        <section aria-labelledby="jersey-singles" className="space-y-3">
          <div><h2 id="jersey-singles" className="font-semibold text-gray-900">Players’ own shirts</h2>
            <p className="text-sm text-gray-500">Ordered and paid for one at a time.</p></div>
          <AdminSingles singles={singles} />
        </section>
      )}

      <section aria-labelledby="jersey-products" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="jersey-products" className="font-semibold text-gray-900">Jerseys you offer</h2>
          <Link href="/admin/shop/jerseys/setup/new" className="press inline-flex min-h-10 items-center rounded-md bg-brand-primary px-4 text-sm font-semibold text-on-brand">Add a jersey</Link>
        </div>
        {products.length === 0 ? (
          <p className="text-sm text-gray-500">None yet. Add the shirt your supplier prints, with its colours, sizes and price.</p>
        ) : (
          <ul className="divide-y rounded-lg border bg-white">
            {products.map((p) => {
              const closed = pastDeadline(p.orderDeadline, today)
              return (
                <li key={p.id}>
                  <Link href={`/admin/shop/jerseys/setup/${p.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-gray-900">{p.name}</span>
                      <span className="block text-sm text-gray-500">
                        {[formatDollars(p.priceCents), p.singlePriceCents !== null && `${formatDollars(p.singlePriceCents)} on its own`, `${p.colours.length} colours`, `${p.sizes.length} sizes`, p.orderDeadline && `order by ${formatDateOnly(p.orderDeadline)}`].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${p.isActive && !closed ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                      {!p.isActive ? 'Off' : closed ? 'Deadline passed' : 'Open'}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
