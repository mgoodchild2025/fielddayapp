import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { CheckinSoundPicker } from '@/components/settings/checkin-sound-picker'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Check-in settings' }

export default async function AdminCheckinPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin', 'league_admin'])
  const db = createServiceRoleClient()


  const { data: branding } = await db
    .from('org_branding')
    .select('*')
    .eq('organization_id', org.id)
    .single()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const checkinSound = (branding as any)?.checkin_sound ?? null

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold mb-6">Check-In Settings</h1>
        <CheckinSoundPicker currentSound={checkinSound} orgId={org.id} />
      </div>
    </div>
  )
}
