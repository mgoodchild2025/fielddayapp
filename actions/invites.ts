'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getCurrentOrg } from '@/lib/tenant'
import { sendEmail, buildPickupInviteEmail } from '@/lib/email'
import { trustedOrigin } from '@/lib/trusted-origin'
import { assertEventAdmin, type EventRefs } from '@/lib/event-access'

async function requireInviteAdmin(refs: EventRefs) {
  const org = await getCurrentOrg(await headers())
  const { error } = await assertEventAdmin(org, refs)
  return { error: error ?? null, org, db: createServiceRoleClient() }
}

export async function invitePlayerToPickup(
  leagueId: string,
  email: string,
  inviteType: 'season' | 'drop_in' = 'season',
) {
  const { error, org, db } = await requireInviteAdmin({ league: leagueId })
  if (error) return { error }

  const normalizedEmail = email.trim().toLowerCase()

  const [{ data: league }, { data: branding }] = await Promise.all([
    db.from('leagues').select('name, slug').eq('id', leagueId).eq('organization_id', org.id).single(),
    db.from('org_branding').select('logo_url').eq('organization_id', org.id).single(),
  ])

  if (!league) return { error: 'League not found' }

  // For drop-in invites, block if there's already a pending drop-in invite for this email
  if (inviteType === 'drop_in') {

    const { data: existing } = await db
      .from('pickup_invites')
      .select('id')
      .eq('league_id', leagueId)
      .eq('email', normalizedEmail)
      .eq('invite_type', 'drop_in')
      .eq('status', 'pending')
      .maybeSingle()
    if (existing) return { error: 'This player already has a pending drop-in invite' }
  }


  const { data: invite, error: insertError } = await db
    .from('pickup_invites')
    .insert({
      organization_id: org.id,
      league_id: leagueId,
      email: normalizedEmail,
      invite_type: inviteType,
    })
    .select('token')
    .single()

  if (insertError) {
    if (insertError.code === '23505') return { error: 'This email has already been invited for the season' }
    return { error: insertError.message }
  }

  const origin = await trustedOrigin(await headers())
  const inviteUrl = inviteType === 'drop_in'
    ? `${origin}/events/${league.slug}?invite=${invite.token}&mode=drop_in`
    : `${origin}/events/${league.slug}?invite=${invite.token}`

  await sendEmail({
    to: normalizedEmail,
    subject: inviteType === 'drop_in'
      ? `You're invited as a drop-in to ${league.name}`
      : `You're invited to ${league.name}`,
    html: buildPickupInviteEmail({
      orgName: org.name,
      leagueName: league.name,
      inviteUrl,
      isDropIn: inviteType === 'drop_in',
    }),
  })

  revalidatePath(`/admin/events/${leagueId}/invites`)
  return { error: null }
}

export async function revokePickupInvite(inviteId: string, leagueId: string) {
  const { error, org, db } = await requireInviteAdmin({ league: leagueId, pickupInvite: inviteId })
  if (error) return { error }


  const { error: deleteError } = await db
    .from('pickup_invites')
    .delete()
    .eq('id', inviteId)
    .eq('organization_id', org.id)

  if (deleteError) return { error: deleteError.message }

  revalidatePath(`/admin/events/${leagueId}/invites`)
  return { error: null }
}

export async function getPickupInvites(leagueId: string) {
  const { error, org, db } = await requireInviteAdmin({ league: leagueId })
  if (error) return { data: null, error }


  const { data, error: fetchError } = await db
    .from('pickup_invites')
    .select('id, email, status, invite_type, invited_at')
    .eq('league_id', leagueId)
    .eq('organization_id', org.id)
    .order('invited_at', { ascending: false })

  if (fetchError) return { data: null, error: fetchError.message }
  return { data, error: null }
}




