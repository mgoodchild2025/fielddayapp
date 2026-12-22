import { headers } from 'next/headers'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { canAccess } from '@/lib/features'
import { UpgradePrompt } from '@/components/ui/upgrade-prompt'
import { DiscountForm } from './discount-form'
import { DiscountRow } from './discount-row'
import { HelpLink } from '@/components/ui/help-link'
import type { Metadata } from 'next'
import { discountUseCounts } from '@/lib/discount-uses'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Discount codes' }

export default async function AdminDiscountsPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin', 'league_admin'])
  const timeZone = await getOrgTimezone(org.id)

  if (!await canAccess(org.id, 'discount_codes')) {
    return (
      <div className="max-w-3xl">
        <h1 className="text-2xl font-bold mb-6">Discount Codes</h1>
        <UpgradePrompt feature="Discount / promo codes" requiredTier="pro" />
      </div>
    )
  }
  const supabase = createServiceRoleClient()

  const [{ data: rawCodes }, { data: leagues }] = await Promise.all([

    supabase
      .from('discount_codes')
      .select('*, league:leagues!discount_codes_league_id_fkey(name)')
      .eq('organization_id', org.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('leagues')
      .select('id, name')
      .eq('organization_id', org.id)
      .is('deleted_at', null)
      .not('status', 'in', '(archived,draft)')
      .order('name'),
  ])

  // Flatten the joined league name onto each code row

  // Uses = purchases holding the code (the same rule as "Used by" and every
  // limit check) — not the old counter, which went up on each checkout attempt.
  const useCounts = await discountUseCounts(supabase, org.id, (rawCodes ?? []).map((c) => c.id))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const codes = (rawCodes ?? []).map((c: any) => ({
    ...c,
    use_count: useCounts.get(c.id) ?? 0,
    league_name: (Array.isArray(c.league) ? c.league[0] : c.league)?.name ?? null,
    league: undefined,
  }))

  return (
    <div className="max-w-3xl">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Discount Codes</h1>
        <HelpLink href="https://docs.fielddayapp.ca/registration-payments/discount-codes" label="How discount codes work" />
      </div>

      <div className="bg-white rounded-lg border p-5 mb-6">
        <h2 className="font-semibold mb-4">Create New Code</h2>
        <DiscountForm leagues={leagues ?? []} />
      </div>

      {(codes ?? []).length === 0 ? (
        <p className="text-sm text-gray-400 text-center py-8">No discount codes yet.</p>
      ) : (
        <div className="bg-white rounded-lg border sm:overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-100 max-sm:block">
            <thead className="bg-gray-50 max-sm:hidden">
              <tr>
                {['Code', 'Discount', 'Uses', 'Expires', 'Active', ''].map(h => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 max-sm:block">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {(codes ?? []).map((code: any) => (
                <DiscountRow key={code.id} code={code} timeZone={timeZone} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
