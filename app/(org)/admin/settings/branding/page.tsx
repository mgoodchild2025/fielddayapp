import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { BrandingForm } from './branding-form'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Branding' }

export default async function AdminBrandingPage() {
  const org = await getCurrentOrg(await headers())
  await requireOrgMember(org, ['org_admin'])

  const { data: branding } = await createServiceRoleClient()
    .from('org_branding')
    .select('primary_color, secondary_color, bg_color, text_color, heading_font, body_font, logo_url')
    .eq('organization_id', org.id)
    .maybeSingle()

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-bold mb-6">Branding</h1>
      <BrandingForm branding={branding} orgId={org.id} />
    </div>
  )
}
