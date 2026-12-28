import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'
import { canAccess } from '@/lib/features'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { formatDollars } from '@/lib/money'
import { getOrgTaxRates } from '@/lib/tax'
import { jerseyDue, payState } from '@/lib/jersey-pay'
import { JerseyAdminPayment } from '@/components/jerseys/jersey-admin-payment'
import { checkOrder, countBySize, linePriceCents, LOGO_SPOT_LABEL, OUTLINE_LABEL } from '@/lib/jersey'
import { letteringName } from '@/lib/jersey-lettering'
import { lookOf } from '@/lib/jersey-look'
import { loadJerseyOrder } from '@/lib/jersey-store'
import { JerseyAdminActions } from '@/components/jerseys/jersey-admin-actions'
import { JerseyGallery } from '@/components/jerseys/jersey-gallery'
import { JerseyChecks, JerseyStatusPill } from '@/components/jerseys/jersey-status'
import { BackLink } from '@/components/ui/back-link'

export const metadata: Metadata = { title: 'Jersey order' }

export default async function AdminJerseyOrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params
  const org = await getCurrentOrg(await headers())
  await requireOrgMember(org, ['org_admin'])
  if (!(await canAccess(org.id, 'merchandise_shop'))) notFound()
  const db = createServiceRoleClient()
  const [order, rates, timeZone] = await Promise.all([loadJerseyOrder(db, org.id, orderId), getOrgTaxRates(db, org.id), getOrgTimezone(org.id)])
  if (!order) notFound()
  const { product, lines } = order
  const { problems, warnings } = checkOrder({ ...order, waiveMinimum: true })
  const due = jerseyDue(product, lines, rates)
  const owedCents = order.pay.dueCents ?? due.totalCents
  const state = payState(order.pay)
  const keptCents = (order.pay.paidCents ?? 0) - order.pay.refundedCents
  const numbers = product.hasBackNumber || product.hasFrontNumber
  const facts: [string, string][] = [
    ['Jersey', product.name], ['Shirt colour', order.colour], ['Print colour', [order.printColour, product.printColours.find((c) => c.name === order.printColour)?.code].filter(Boolean).join(' · ')],
    ...(product.hasBackName || numbers ? [['Lettering', letteringName(order.lettering).label]] as [string, string][] : []),
    ...(numbers && order.outline !== 'none' ? [['Number outline', order.outline === 'second' ? order.outlineColour ?? 'Second colour' : OUTLINE_LABEL.gap]] as [string, string][] : []),
    ['Logo', order.logo && order.logoSpot ? `${LOGO_SPOT_LABEL[order.logoSpot]} · ${order.logo.fileName}` : 'None'],
    ...(order.payMode === 'captain' ? [[order.isSingle ? 'Shirt' : 'Shirts', formatDollars(due.subtotalCents)], ['Total with tax', formatDollars(owedCents)]] as [string, string][] : []),
  ]

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div>
        <BackLink fallbackHref="/admin/shop/jerseys" fallbackLabel="Team jerseys" />
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold text-gray-900">{order.isSingle ? order.buyerName ?? 'Player' : order.teamName}</h1>
          <JerseyStatusPill status={order.status} />
        </div>
        <p className="text-sm text-gray-500">
          {[order.isSingle && `Own shirt for ${order.teamName}`, order.eventName].filter(Boolean).join(' · ')}
          {order.teamId && !order.isSingle && ['collecting', 'open'].includes(order.status) && <> · <Link href={`/teams/${order.teamId}/jerseys`} className="text-brand-ink hover:underline">Open the team’s order page</Link></>}
        </p>
      </div>
      <JerseyAdminActions orderId={order.id} status={order.status} shirts={lines.length} single={order.isSingle} unpaid={state === 'unpaid'} keptCents={keptCents} />
      {order.status === 'collecting' && <p className="text-sm text-gray-600">{order.isSingle ? 'The player is changing this. It comes back once they send it in again.' : order.payMode === 'players' ? 'The captain is choosing the design. Players then order their own.' : 'The team is still filling this in. You can send it to the supplier once the captain submits it.'}</p>}
      {order.status === 'open' && <p className="text-sm text-gray-600">Players are ordering and paying for their own shirts. They’re listed under Players’ own shirts.</p>}
      {order.status === 'checkout' && <p className="text-sm text-gray-600">The {order.isSingle ? 'player' : 'captain'} is paying by card. The order comes in once that’s done, or opens again if they stop.</p>}
      {order.payMode === 'captain' && <JerseyChecks problems={problems} warnings={warnings} />}

      <div className="grid gap-5 lg:grid-cols-[20rem_1fr] lg:items-start">
        <div className="space-y-4">
          <section className="rounded-lg border bg-white p-4"><JerseyGallery look={lookOf(order)} lines={lines} /></section>
          {((order.status !== 'collecting' && order.status !== 'open') || order.pay.paidAt) && (order.status !== 'cancelled' || order.pay.paidAt) && (
            <JerseyAdminPayment
              orderId={order.id} state={state} owedCents={owedCents} paidCents={order.pay.paidCents ?? 0} refundedCents={order.pay.refundedCents} method={order.pay.method}
              paidOn={order.pay.paidAt ? `on ${new Date(order.pay.paidAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone })}` : null}
              canMark={['submitted', 'ordered', 'ready', 'delivered'].includes(order.status)}
            />
          )}
          <dl className="rounded-lg border bg-white p-4 text-sm">
            {facts.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-1"><dt className="text-gray-500">{k}</dt><dd className="min-w-0 break-words text-right font-medium">{v}</dd></div>)}
          </dl>
          {order.notes && <section className="rounded-lg border bg-white p-4 text-sm"><h2 className="font-medium">Note from the captain</h2><p className="mt-1 whitespace-pre-wrap break-words text-gray-700">{order.notes}</p></section>}
        </div>
        <section className="overflow-hidden rounded-lg border bg-white">
          <h2 className="flex flex-wrap items-center gap-2 border-b px-4 py-3 font-semibold">
            {lines.length} {lines.length === 1 ? 'shirt' : 'shirts'}
            {countBySize(product.sizes, lines).map((s) => <span key={s.size} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">{s.size} × {s.count}</span>)}
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500"><tr>
                <th className="px-4 py-2 font-medium">Player</th>
                {product.hasBackName && <th className="px-3 py-2 font-medium">On the back</th>}
                {numbers && <th className="px-3 py-2 font-medium">No.</th>}
                <th className="px-3 py-2 font-medium">Size</th><th className="px-4 py-2 text-right font-medium">Price</th>
              </tr></thead>
              <tbody className="divide-y">
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2">{l.label}</td>
                    {product.hasBackName && <td className="whitespace-nowrap px-3 py-2 font-medium">{l.printName ?? '–'}</td>}
                    {numbers && <td className="px-3 py-2 tabular-nums">{l.number ?? '–'}</td>}
                    <td className="whitespace-nowrap px-3 py-2">{l.size ?? <span className="text-red-600">Missing</span>}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatDollars(linePriceCents(product, l.size))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {order.declined.length > 0 && <p className="border-t px-4 py-3 text-sm text-gray-600">Don’t want a shirt: {order.declined.map((l) => l.label).join(', ')}</p>}
        </section>
      </div>
    </div>
  )
}
