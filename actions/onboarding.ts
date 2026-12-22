'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getCurrentOrg } from '@/lib/tenant'
import { assertOrgAdmin } from '@/lib/auth'
import { invalidateOrgCache } from '@/lib/org-cache'

export async function dismissOnboardingChecklist(): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error) return { error: auth.error }

  const db = createServiceRoleClient()
  const { error } = await db
    .from('org_branding')
    .update({ onboarding_dismissed_at: new Date().toISOString() })
    .eq('organization_id', org.id)
  invalidateOrgCache(org.id)

  if (error) return { error: error.message }

  revalidatePath('/admin/dashboard')
  return { error: null }
}
