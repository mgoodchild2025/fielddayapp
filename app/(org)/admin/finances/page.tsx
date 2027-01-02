import { FileText } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { requireOrgMember } from '@/lib/auth'
import { canAccess } from '@/lib/features'
import { UpgradePrompt } from '@/components/ui/upgrade-prompt'
import { getShopPnl, getOrgPnl, getOrgOverhead, getAllocationTargets } from '@/actions/finances'
import { OrgOverheadManager } from '@/components/finances/org-overhead-manager'
import { listAdminDocuments } from '@/actions/admin-documents'
import { AdminDocumentsCard } from '@/components/documents/admin-documents-card'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getOrgTaxRates } from '@/lib/tax'
import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Finances' }

function money(cents: number): string {
  const neg = cents < 0
  return `${neg ? '−' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`
}

function pct(fraction: number | null): string {
  return fraction === null ? '—' : `${Math.round(fraction * 100)}%`
}

export default async function FinancesPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin'])

  if (!(await canAccess(org.id, 'financial_tools'))) {
    return (
      <div className="max-w-3xl">
        <h1 className="text-2xl font-bold mb-6">Finances</h1>
        <UpgradePrompt feature="Financial tools" requiredTier="pro" />
      </div>
    )
  }

  const [shop, pnl, overhead, allocationTargets, orgDocuments, taxRates] = await Promise.all([
    getShopPnl(org.id),
    getOrgPnl(org.id),
    getOrgOverhead(org.id),
    getAllocationTargets(org.id),
    listAdminDocuments(org.id, null),
    getOrgTaxRates(createServiceRoleClient(), org.id),
  ])
  // Combined active sales-tax rate — the overhead form's one-tap "Calc X%" helper.
  const defaultTaxPct = taxRates.reduce((sum, r) => sum + (r.percentage > 0 ? r.percentage : 0), 0)

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-10">
      <div>
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-gray-900">Finances</h1>
          <Link
            href="/admin/finances/report"
            className="inline-flex items-center px-3 py-1.5 rounded-md border text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <InlineIcon icon={FileText} />Financial report
          </Link>
        </div>
        <p className="text-sm text-gray-500 mt-1">
          Track profit across your events and shop. Set a unit cost on items to see margins.
        </p>
      </div>

      {/* ── Org-wide P&L overview ──────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-lg font-semibold text-gray-900">Overview</h2>
          {/* These figures cover a rolling window, not all time. Say so next to
              them — an unlabelled total reads as lifetime and understates the
              business. The dated report covers any other range. */}
          <p className="text-xs text-gray-500">
            {pnl.periodLabel} <span className="text-gray-500">(since {pnl.periodStart})</span>
            {' · '}
            <Link href="/admin/finances/report" className="underline underline-offset-2 hover:text-gray-700">
              Run a dated report
            </Link>
          </p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border p-4">
            <p className="text-xs text-gray-500">Total revenue</p>
            <p className="text-xl font-bold text-gray-900 mt-1">{money(pnl.revenueCents)}</p>
            <p className="text-xs text-gray-500 mt-1">
              registrations + merch{pnl.jerseyRevenueCents > 0 ? ' + jerseys' : ''}{pnl.refundedCents > 0 ? ` − ${money(pnl.refundedCents)} refunds` : ''}
            </p>
          </div>
          <div className="bg-white rounded-xl border p-4">
            <p className="text-xs text-gray-500">Total costs</p>
            <p className="text-xl font-bold text-gray-900 mt-1">{money(pnl.costCents)}</p>
            <p className="text-xs text-gray-500 mt-1">expenses + COGS + overhead</p>
          </div>
          <div className="bg-white rounded-xl border p-4">
            <p className="text-xs text-gray-500">Net profit</p>
            <p className={`text-xl font-bold mt-1 ${pnl.profitCents < 0 ? 'text-red-600' : 'text-green-700'}`}>{money(pnl.profitCents)}</p>
            <p className="text-xs text-gray-500 mt-1">{pct(pnl.marginPct)} margin</p>
          </div>
          <div className="bg-white rounded-xl border p-4">
            <p className="text-xs text-gray-500">Overhead</p>
            <p className="text-xl font-bold text-gray-900 mt-1">{money(pnl.overheadCents)}</p>
            <p className="text-xs text-gray-500 mt-1">org-wide</p>
          </div>
        </div>

        {pnl.events.length > 0 && (
          <div className="bg-white rounded-lg border overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-100 text-sm">
                <thead>
                  <tr className="bg-gray-50 text-left">
                    <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">Event</th>
                    <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500">Revenue</th>
                    <th className="max-sm:hidden px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500">Costs</th>
                    <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500">Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {pnl.events.map((e) => (
                    <tr key={e.leagueId ?? e.name} className="hover:bg-gray-50/50">
                      <td className="px-4 py-3 text-gray-800 max-w-[260px] truncate">
                        {e.leagueId ? (
                          <Link href={`/admin/events/${e.leagueId}/finances`} className="hover:underline" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
                            {e.name}
                          </Link>
                        ) : e.name}
                      </td>
                      <td className="px-4 py-3 text-right text-gray-700">{money(e.revenueCents)}</td>
                      <td className="max-sm:hidden px-4 py-3 text-right text-gray-500">{money(e.costCents)}</td>
                      <td className={`px-4 py-3 text-right font-medium ${e.profitCents < 0 ? 'text-red-600' : 'text-green-700'}`}>{money(e.profitCents)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-gray-50 border-t font-semibold text-gray-800">
                    <td className="px-4 py-3">Overhead (org-wide)</td>
                    <td className="px-4 py-3 text-right text-gray-300">—</td>
                    <td className="max-sm:hidden px-4 py-3 text-right">{money(pnl.overheadCents)}</td>
                    <td className="px-4 py-3 text-right text-red-600">{money(-pnl.overheadCents)}</td>
                  </tr>
                  <tr className="bg-gray-50 border-t font-bold text-gray-900">
                    <td className="px-4 py-3">Net</td>
                    <td className="px-4 py-3 text-right">{money(pnl.revenueCents)}</td>
                    <td className="max-sm:hidden px-4 py-3 text-right">{money(pnl.costCents)}</td>
                    <td className={`px-4 py-3 text-right ${pnl.profitCents < 0 ? 'text-red-600' : 'text-green-700'}`}>{money(pnl.profitCents)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* ── Overhead ledger ────────────────────────────────────────────────── */}
      <OrgOverheadManager initialOverhead={overhead} allocationTargets={allocationTargets} defaultTaxPct={defaultTaxPct} />

      {/* Org-level admin documents (insurance certs, facility contracts…) */}
      <AdminDocumentsCard leagueId={null} initialDocuments={orgDocuments} />

      {/* ── Shop profit & loss ─────────────────────────────────────────────── */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-gray-900">Shop profit</h2>

        {shop.orderCount === 0 ? (
          <div className="bg-white rounded-lg border border-dashed p-8 text-center space-y-1">
            <p className="text-sm font-medium text-gray-600">No shop sales yet</p>
            <p className="text-xs text-gray-500">Profit appears here once items sell from the standalone shop.</p>
          </div>
        ) : (
          <>
            {/* Summary cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white rounded-xl border p-4">
                <p className="text-xs text-gray-500">Revenue</p>
                <p className="text-xl font-bold text-gray-900 mt-1">{money(shop.revenueCents)}</p>
                <p className="text-xs text-gray-500 mt-1">{shop.orderCount} order{shop.orderCount !== 1 ? 's' : ''}</p>
              </div>
              <div className="bg-white rounded-xl border p-4">
                <p className="text-xs text-gray-500">Cost of goods</p>
                <p className="text-xl font-bold text-gray-900 mt-1">{money(shop.cogsCents)}</p>
                <p className="text-xs text-gray-500 mt-1">tracked items only</p>
              </div>
              <div className="bg-white rounded-xl border p-4">
                <p className="text-xs text-gray-500">Profit</p>
                <p className={`text-xl font-bold mt-1 ${shop.profitCents < 0 ? 'text-red-600' : 'text-green-700'}`}>
                  {money(shop.profitCents)}
                </p>
                <p className="text-xs text-gray-500 mt-1">revenue − COGS</p>
              </div>
              <div className="bg-white rounded-xl border p-4">
                <p className="text-xs text-gray-500">Margin</p>
                <p className="text-xl font-bold text-gray-900 mt-1">{pct(shop.margin)}</p>
                <p className="text-xs text-gray-500 mt-1">on tracked sales</p>
              </div>
            </div>

            {shop.untrackedItemCount > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
                {shop.untrackedItemCount} sold item{shop.untrackedItemCount !== 1 ? 's have' : ' has'} no unit cost set, so
                {shop.untrackedItemCount !== 1 ? ' their' : ' its'} profit isn&rsquo;t counted. Add a unit cost on the item
                in <span className="font-medium">Shop → Items</span> to include it.
              </div>
            )}

            {/* Per-item breakdown */}
            <div className="bg-white rounded-lg border overflow-hidden">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-100 text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-left">
                      <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">Item</th>
                      <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-gray-500">Units</th>
                      <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500">Revenue</th>
                      <th className="max-sm:hidden px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500">COGS</th>
                      <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500">Profit</th>
                      <th className="max-sm:hidden px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500">Margin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {shop.items.map((it) => (
                      <tr key={it.itemId} className="hover:bg-gray-50/50">
                        <td className="px-4 py-3 text-gray-800 max-w-[220px] truncate">{it.name}</td>
                        <td className="px-4 py-3 text-center text-gray-700">{it.unitsSold}</td>
                        <td className="px-4 py-3 text-right text-gray-700">{money(it.revenueCents)}</td>
                        <td className="max-sm:hidden px-4 py-3 text-right text-gray-500">
                          {it.costCents === null ? <span className="text-gray-300">—</span> : money(it.costCents)}
                        </td>
                        <td className={`px-4 py-3 text-right font-medium ${it.profitCents === null ? 'text-gray-300' : it.profitCents < 0 ? 'text-red-600' : 'text-green-700'}`}>
                          {it.profitCents === null ? 'no cost' : money(it.profitCents)}
                        </td>
                        <td className="max-sm:hidden px-4 py-3 text-right text-gray-700">{pct(it.margin)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-gray-50 border-t font-semibold text-gray-800">
                      <td className="px-4 py-3">Total</td>
                      <td />
                      <td className="px-4 py-3 text-right">{money(shop.revenueCents)}</td>
                      <td className="max-sm:hidden px-4 py-3 text-right">{money(shop.cogsCents)}</td>
                      <td className={`px-4 py-3 text-right ${shop.profitCents < 0 ? 'text-red-600' : 'text-green-700'}`}>{money(shop.profitCents)}</td>
                      <td className="max-sm:hidden px-4 py-3 text-right">{pct(shop.margin)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
