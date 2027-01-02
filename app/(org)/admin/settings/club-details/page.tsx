import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { canAccess } from '@/lib/features'
import type { RailwayDnsRecord } from '@/lib/railway'
import { verifyCnameRecords } from '@/lib/dns-check'
import { ClubDetailsForm } from './club-details-form'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Club details' }

export default async function ClubDetailsPage() {
  const org = await getCurrentOrg(await headers())
  await requireOrgMember(org, ['org_admin'])

  const [{ data: branding }, canCustomDomain] = await Promise.all([
    createServiceRoleClient()
      .from('org_branding')
      .select('tagline, contact_email, custom_domain, social_instagram, social_facebook, social_x, social_tiktok, social_youtube, timezone, railway_cname_host, railway_cname_value, railway_txt_host, railway_txt_value')
      .eq('organization_id', org.id)
      .maybeSingle(),
    canAccess(org.id, 'custom_domain'),
  ])

  // Build initial DNS records from stored columns, then verify CNAME status via
  // Cloudflare DoH so the page always shows accurate status without requiring
  // the user to click "Check DNS" each time.
  const rawDnsRecords: RailwayDnsRecord[] = []
  if (branding?.railway_cname_host && branding?.railway_cname_value) {
    rawDnsRecords.push({
      hostlabel: branding.railway_cname_host,
      requiredValue: branding.railway_cname_value,
      recordType: 'CNAME',
      status: 'PENDING',
    })
  }
  if (branding?.railway_txt_host && branding?.railway_txt_value) {
    rawDnsRecords.push({
      hostlabel: branding.railway_txt_host,
      requiredValue: branding.railway_txt_value,
      recordType: 'TXT',
      status: 'PENDING',
    })
  }
  const initialDnsRecords = rawDnsRecords.length > 0
    ? await verifyCnameRecords(rawDnsRecords, branding?.custom_domain ?? undefined)
    : rawDnsRecords

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-bold mb-6">Club details</h1>
      <ClubDetailsForm details={branding} orgId={org.id} initialDnsRecords={initialDnsRecords} canCustomDomain={canCustomDomain} />
    </div>
  )
}
