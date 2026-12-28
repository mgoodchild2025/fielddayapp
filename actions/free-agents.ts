'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentOrg } from '@/lib/tenant'
import { assertPaymentAdmin } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { recordAuditLog, getAuditActor } from '@/lib/audit'
import { createNotifications } from '@/lib/notify'
import { formatDollars } from '@/lib/money'
import { freeAgentFeeCents } from '@/lib/free-agent'
import { changeOwnFreeAgent, chargeFreeAgent } from '@/lib/free-agent-store'

/** The player's own choice on the register page, for a registration that already exists. */
export async function chooseFreeAgent(input: { registrationId: string; on: boolean }): Promise<{ error: string | null }> {
  const parsed = z.object({ registrationId: z.string().uuid(), on: z.boolean() }).safeParse(input)
  if (!parsed.success) return { error: 'Invalid input' }
  const org = await getCurrentOrg(await headers())
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }
  return changeOwnFreeAgent(createServiceRoleClient(), org.id, user.id, parsed.data.registrationId, parsed.data.on)
}

/**
 * Mark a registered player as a free agent (or not). Org admins only: it
 * creates or cancels money owed. Marking puts the fee on their account and
 * tells them where to pay it; unmarking drops what they still owe and refuses
 * once they've paid (that needs a refund first).
 */
export async function setFreeAgent(input: { registrationId: string; on: boolean }): Promise<{ error: string | null }> {
  const parsed = z.object({ registrationId: z.string().uuid(), on: z.boolean() }).safeParse(input)
  if (!parsed.success) return { error: 'Invalid input' }
  const { registrationId, on } = parsed.data
  const org = await getCurrentOrg(await headers())
  const auth = await assertPaymentAdmin(org)
  if (auth.error) return { error: auth.error }

  const db = createServiceRoleClient()
  const { data: reg } = await db.from('registrations')
    .select('id, user_id, league_id, free_agent, league:leagues!registrations_league_id_fkey(name, slug, currency, payment_mode, free_agent_price_cents)')
    .eq('id', registrationId).eq('organization_id', org.id).maybeSingle()
  const league = Array.isArray(reg?.league) ? reg.league[0] : reg?.league
  if (!reg || !league) return { error: 'Registration not found' }
  if (reg.free_agent === on) return { error: null }

  let amountCents = 0
  if (on) {
    if (freeAgentFeeCents(league) <= 0) return { error: 'Set a free agent fee on the event first.' }
    const { error } = await db.from('registrations').update({ free_agent: true }).eq('id', reg.id).eq('organization_id', org.id)
    if (error) return { error: error.message }
    const charged = await chargeFreeAgent(db, org.id, reg, league)
    if (charged.error) {
      await db.from('registrations').update({ free_agent: false }).eq('id', reg.id).eq('organization_id', org.id)
      return { error: charged.error }
    }
    amountCents = charged.amountCents
  } else {
    const { data: paid } = await db.from('payments').select('id')
      .eq('organization_id', org.id).eq('registration_id', reg.id)
      .in('status', ['paid', 'manual']).gt('amount_cents', 0).limit(1)
    if (paid && paid.length > 0) return { error: 'They’ve already paid. Record a refund on their payment first.' }
    const { error } = await db.from('registrations').update({ free_agent: false }).eq('id', reg.id).eq('organization_id', org.id)
    if (error) return { error: error.message }
    // What they still owed goes with it (paid and refunded rows are history).
    const { error: delError } = await db.from('payments').delete()
      .eq('organization_id', org.id).eq('registration_id', reg.id).eq('status', 'pending')
      .in('payment_method', ['cash', 'etransfer', 'cheque', 'other'])
    if (delError) return { error: delError.message }
  }

  if (on && reg.user_id && amountCents > 0) {
    await createNotifications({
      organization_id: org.id,
      user_id: reg.user_id,
      type: 'payment_due',
      title: `Free agent fee: ${formatDollars(amountCents)}`,
      body: `You're playing in ${league.name} as a free agent, so you pay your own fee.`,
      data: { href: `/register/${league.slug}`, link_label: 'Pay now' },
    })
  }

  const actor = await getAuditActor()
  await recordAuditLog({
    orgId: org.id,
    actorUserId: actor.actorUserId,
    actorLabel: actor.actorLabel,
    action: on ? 'registration.free_agent_on' : 'registration.free_agent_off',
    targetType: 'registration',
    targetId: reg.id,
    metadata: { league_id: reg.league_id, amount_cents: amountCents },
  })

  revalidatePath(`/admin/events/${reg.league_id}/registrations`)
  revalidatePath('/admin/payments')
  return { error: null }
}
