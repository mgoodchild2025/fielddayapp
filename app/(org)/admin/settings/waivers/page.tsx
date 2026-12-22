import { headers } from 'next/headers'
import Link from 'next/link'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { WaiverList } from './waiver-list'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Waivers' }

export default async function AdminWaiversPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin', 'league_admin'])
  const db = createServiceRoleClient()


  const { data: waivers } = await db
    .from('waivers')
    .select('*')
    .eq('organization_id', org.id)
    .order('is_active', { ascending: false }) // active first
    .order('created_at', { ascending: false })

  // Fetch signature counts for all waivers in one query

  const { data: sigCounts } = await db
    .from('waiver_signatures')
    .select('waiver_id')
    .in('waiver_id', (waivers ?? []).map((w: { id: string }) => w.id))

  const sigCountMap = new Map<string, number>()
  for (const row of sigCounts ?? []) {
    sigCountMap.set(row.waiver_id, (sigCountMap.get(row.waiver_id) ?? 0) + 1)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const waiversWithCounts = (waivers ?? []).map((w: any) => ({
    ...w,
    signature_count: sigCountMap.get(w.id) ?? 0,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pdf_url: (w as any).pdf_url ?? null,
  }))

  return (
    <div className="max-w-3xl">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Waivers</h1>
          <p className="text-sm text-gray-500 mt-1">
            The <strong>active</strong> waiver is shown to players during registration. Each league can also use a specific waiver set on its Overview page.
          </p>
        </div>
        <Link
          href="/admin/settings/waivers/signatures"
          className="shrink-0 text-sm font-medium px-3 py-1.5 rounded-md border hover:bg-gray-50 transition-colors"
          style={{ color: 'var(--brand-primary-ink, var(--brand-primary))', borderColor: 'var(--brand-primary)' }}
        >
          View Signed Waivers →
        </Link>
      </div>

      <WaiverList waivers={waiversWithCounts} timeZone={await getOrgTimezone(org.id)} />
    </div>
  )
}
