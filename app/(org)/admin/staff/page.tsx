import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { requireOrgMember } from '@/lib/auth'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { StaffManager } from './staff-manager'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Staff & volunteers' }

export default async function StaffPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin'])

  const db = createServiceRoleClient()

  const { data: staff } = await db
    .from('org_staff')
    .select('id, name, role, bio, avatar_url, display_order')
    .eq('organization_id', org.id)
    .order('display_order')

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-bold mb-2">Staff & Volunteers</h1>
      <p className="text-sm text-gray-500 mb-6">
        The people featured on your home page: coordinators, coaches, referees and volunteers.
      </p>
      <StaffManager initialStaff={staff ?? []} />
    </div>
  )
}
