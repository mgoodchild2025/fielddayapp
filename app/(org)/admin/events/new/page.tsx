import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { canAccess } from '@/lib/features'
import { NewEventForm } from './new-event-form'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Create event' }

export default async function NewEventPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin', 'league_admin'])
  const db = createServiceRoleClient()

  const [{ data: waivers }, { data: ruleTemplates }, hasEarlyBird] = await Promise.all([
    db
      .from('waivers')
      .select('id, title, version')
      .eq('organization_id', org.id)
      .order('created_at', { ascending: false }),

    db
      .from('league_rule_templates')
      .select('id, title, content')
      .eq('organization_id', org.id)
      .order('created_at', { ascending: false }),
    canAccess(org.id, 'early_bird_pricing'),
  ])

  return <NewEventForm waivers={waivers ?? []} ruleTemplates={ruleTemplates ?? []} hasEarlyBird={hasEarlyBird} />
}
