import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { requireOrgMember } from '@/lib/auth'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { SponsorManager } from './sponsor-manager'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sponsors' }

export default async function SponsorsPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin'])

  const db = createServiceRoleClient()

  const { data: sponsors } = await db
    .from('org_sponsors')
    .select('id, name, logo_url, website_url, tier, display_order')
    .eq('organization_id', org.id)
    .order('tier').order('display_order')

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-bold mb-2">Sponsors</h1>
      <p className="text-sm text-gray-500 mb-6">
        Your club&apos;s sponsors. The Club and Pro website themes show them on your home page, with Gold largest. To choose who shows on an
        event and its TV screens, open that event&apos;s Sponsors tab.
      </p>
      <SponsorManager initialSponsors={sponsors ?? []} />
    </div>
  )
}
