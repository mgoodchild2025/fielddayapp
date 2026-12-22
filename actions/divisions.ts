'use server'

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getCurrentOrg } from '@/lib/tenant'
import { requireEventAdmin } from '@/lib/auth'

export async function createDivision(leagueId: string, name: string) {
  if (!name.trim()) return { error: 'Name required' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireEventAdmin(org, { league: leagueId })

  const db = createServiceRoleClient()
  // The event must be this org's (else a division gets attached to someone
  // else's event).
  const { data: ownLeague } = await db.from('leagues').select('id').eq('id', leagueId).eq('organization_id', org.id).maybeSingle()
  if (!ownLeague) return { error: 'Event not found' }

  const { data: existing } = await db
    .from('divisions')
    .select('sort_order')
    .eq('league_id', leagueId)
    .eq('organization_id', org.id)
    .order('sort_order', { ascending: false })
    .limit(1)
    .single()

  const nextOrder = (existing?.sort_order ?? -1) + 1

  const { error } = await db.from('divisions').insert({
    league_id: leagueId,
    organization_id: org.id,
    name: name.trim(),
    sort_order: nextOrder,
  })

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${leagueId}/divisions`)
  return { error: null }
}

export async function deleteDivision(divisionId: string, leagueId: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireEventAdmin(org, { league: leagueId, division: divisionId })

  const db = createServiceRoleClient()

  // Unassign all teams first
  await db
    .from('teams')
    .update({ division_id: null })
    .eq('division_id', divisionId)
    .eq('organization_id', org.id)

  const { error } = await db
    .from('divisions')
    .delete()
    .eq('id', divisionId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${leagueId}/divisions`)
  return { error: null }
}

export async function setTeamDivision(
  teamId: string,
  leagueId: string,
  divisionId: string | null
) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireEventAdmin(org, { league: leagueId, team: teamId, division: divisionId })

  const db = createServiceRoleClient()
  if (divisionId) {
    const { data: ownDivision } = await db.from('divisions').select('id').eq('id', divisionId).eq('organization_id', org.id).maybeSingle()
    if (!ownDivision) return { error: 'Division not found' }
  }
  const { error } = await db
    .from('teams')
    .update({ division_id: divisionId })
    .eq('id', teamId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${leagueId}/divisions`)
  return { error: null }
}
