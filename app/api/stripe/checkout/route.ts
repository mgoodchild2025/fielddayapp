import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import Stripe from 'stripe'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createServerClient } from '@/lib/supabase/server'
import { registrationBasePriceCents, applyDiscountCode, teamFeeCents } from '@/lib/registration-price'
import { isCodeUsedUp } from '@/lib/discount-uses'
import { getOrgTaxRates, stripeTaxRateIds } from '@/lib/tax'
import { canAccess } from '@/lib/features'
import { createEnrollment } from '@/lib/payment-plans'
import { checkoutRateLimiter, getClientIp } from '@/lib/rate-limit'
import { safeRelativePath } from '@/lib/safe-redirect'
import { isEventAdmin } from '@/lib/event-access'

const playerSchema = z.object({
  leagueId: z.string().uuid(),
  leagueSlug: z.string(),
  userId: z.string().uuid(),
  registrationId: z.string().uuid(),
  orgId: z.string().uuid(),
  discountId: z.string().uuid().optional(),   // validated discount code id
  planId: z.string().uuid().optional(),
  /** Where Cancel at Stripe returns to: the register URL the player was on
   *  (keeps mode=drop_in / key / invite / session). Validated below. */
  returnTo: z.string().max(500).optional(),        // payment plan — charge first instalment only
  merchSelections: z.array(z.object({
    itemId: z.string().uuid(),
    variantId: z.string().uuid().nullable(),
    quantity: z.number().int().positive(),
  })).optional().default([]),
})

const teamSchema = z.object({
  leagueId: z.string().uuid(),
  leagueSlug: z.string(),
  teamId: z.string().uuid(),
  orgId: z.string().uuid(),
  discountId: z.string().uuid().optional(),
})

export async function POST(request: NextRequest) {
  if (checkoutRateLimiter.check(getClientIp(request)).limited) {
    return NextResponse.json({ error: 'Too many requests — please wait a few minutes and try again.' }, { status: 429 })
  }
  // Every caller of this route is a signed-in surface (registration step 3,
  // the dashboard pending-payment button, the team payment panel). Guests use
  // the separate guest-dropin-checkout route. Without this check an anonymous
  // request could open a Checkout Session against any org's live secret key.
  const authClient = await createServerClient()
  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const body = await request.json()
  const db = createServiceRoleClient()

  // ── Team payment ──────────────────────────────────────────────────────────
  const teamParsed = teamSchema.safeParse(body)
  if (teamParsed.success && 'teamId' in body && !('registrationId' in body)) {
    const { leagueId, leagueSlug, teamId, orgId, discountId: teamDiscountId } = teamParsed.data

    // Org-scope both lookups: the org id arrives in the request body, so an
    // unscoped lookup would happily pair one org's team with another org's
    // Stripe key.
    const [{ data: league }, { data: team }, { data: paymentSettings }] = await Promise.all([
      db.from('leagues').select('name, price_cents, currency, max_teams, early_bird_price_cents, early_bird_deadline').eq('id', leagueId).eq('organization_id', orgId).single(),
      db.from('teams').select('name, league_id').eq('id', teamId).eq('organization_id', orgId).single(),

      db.from('org_payment_settings').select('stripe_secret_key, registration_payment_mode, registration_manual_instructions').eq('organization_id', orgId).single(),
    ])

    if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
    if (!team) return NextResponse.json({ error: 'Team not found' }, { status: 404 })
    if (team.league_id !== leagueId) {
      return NextResponse.json({ error: 'Team does not belong to this event' }, { status: 400 })
    }

    // Who may pay a team fee: an admin of the event, or a manager of that team —
    // the same rule the team page uses to decide whether to show the panel.
    const [{ data: teamAdmin }, { data: teamMembership }] = await Promise.all([
      db.from('org_members').select('role')
        .eq('organization_id', orgId).eq('user_id', user.id).eq('status', 'active')
        .in('role', ['org_admin', 'league_admin']).maybeSingle(),
      db.from('team_members').select('role')
        .eq('team_id', teamId).eq('user_id', user.id).eq('status', 'active').maybeSingle(),
    ])
    const paysAsAdmin = !!teamAdmin && await isEventAdmin({ id: orgId }, { team: teamId })
    if (!paysAsAdmin && !['captain', 'coach'].includes(teamMembership?.role ?? '')) {
      return NextResponse.json({ error: 'Not authorized to pay for this team' }, { status: 403 })
    }

    // Apply discount server-side
    let teamPriceCents: number = teamFeeCents(league)
    let teamDiscountApplied: { id: string } | null = null
    if (teamDiscountId && teamPriceCents > 0) {

      const { data: dr } = await db
        .from('discount_codes')
        .select('id, type, value, active, expires_at, max_uses, use_count, applies_to')
        .eq('id', teamDiscountId).eq('organization_id', orgId).single()
      if (
        dr && dr.active &&
        (!dr.expires_at || new Date(dr.expires_at) > new Date()) &&
        !(await isCodeUsedUp(db, orgId, dr, `t:${teamId}`)) &&
        (dr.applies_to === 'all' || dr.applies_to === 'leagues')
      ) {
        const reduction = dr.type === 'percent'
          ? Math.round(teamPriceCents * dr.value / 100)
          : Math.min(dr.value * 100, teamPriceCents)
        teamPriceCents = Math.max(0, teamPriceCents - reduction)
        teamDiscountApplied = { id: dr.id }
      }
    }

    // ── Manual payment mode — skip Stripe entirely ───────────────────────────
    const isManual = paymentSettings?.registration_payment_mode === 'manual' || !paymentSettings?.stripe_secret_key
    if (isManual) {
      const instructions = paymentSettings?.registration_manual_instructions ?? null
      if (teamDiscountApplied) {

        await db.rpc('increment_discount_use', { discount_id: teamDiscountApplied.id })
      }
      return NextResponse.json({ manual: true, instructions })
    }

    // ── Capacity guard: prevent payment if event is now full ─────────────────
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const maxTeams = (league as any).max_teams as number | null
    if (maxTeams) {
      const { count: teamCount } = await db
        .from('teams')
        .select('*', { count: 'exact', head: true })
        .eq('league_id', leagueId)
        .eq('organization_id', orgId)
        .eq('status', 'active')
      if ((teamCount ?? 0) > maxTeams) {
        return NextResponse.json({ error: 'This event is full — no more team spots available.' }, { status: 409 })
      }
    }

    // Prevent duplicate payment

    const { data: existing } = await db
      .from('payments')
      .select('id, status')
      .eq('team_id', teamId)
      .eq('league_id', leagueId)
      .eq('payment_type', 'team')
      .maybeSingle()

    if (existing?.status === 'paid') {
      return NextResponse.json({ error: 'This team has already paid.' }, { status: 409 })
    }

    // Non-null: the isManual early-return above covers the missing-key case.
    const orgStripe = new Stripe(paymentSettings.stripe_secret_key as string, {
      apiVersion: '2026-05-27.dahlia' as const,
      typescript: true,
    })

    const origin = request.headers.get('origin') ?? process.env.NEXT_PUBLIC_APP_URL ?? ''

    // Sales tax: attach the org's Stripe tax-rate objects (subtotal → discounts → tax)
    const teamTaxIds = stripeTaxRateIds(await getOrgTaxRates(db, orgId), 'registrations')

    const session = await orgStripe.checkout.sessions.create({
      payment_method_types: ['card'],
      mode: 'payment',
      currency: league.currency,
      line_items: [
        {
          price_data: {
            currency: league.currency,
            unit_amount: teamPriceCents,
            product_data: { name: `${league.name} — ${team.name} (Team)` },
          },
          quantity: 1,
          ...(teamTaxIds.length > 0 ? { tax_rates: teamTaxIds } : {}),
        },
      ],
      metadata: { teamId, leagueId, orgId, paymentType: 'team' },
      payment_intent_data: {
        metadata: { teamId, leagueId, orgId, paymentType: 'team' },
      },
      success_url: `${origin}/teams/${teamId}?payment=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/teams/${teamId}`,
    })

    // Upsert — if a pending payment already exists, replace it
    if (existing) {

      await db
        .from('payments')
        .update({
          stripe_checkout_session_id: session.id,
          amount_cents: teamPriceCents,
          status: 'pending',
        })
        .eq('id', existing.id)
    } else {

      await db
        .from('payments')
        .insert({
          organization_id: orgId,
          team_id: teamId,
          league_id: leagueId,
          stripe_checkout_session_id: session.id,
          amount_cents: teamPriceCents,
          currency: league.currency,
          status: 'pending',
          payment_type: 'team',
        })
    }

    if (teamDiscountApplied) {

      await db.rpc('increment_discount_use', { discount_id: teamDiscountApplied.id })
    }

    return NextResponse.json({ url: session.url })
  }

  // ── Per-player payment (existing flow) ───────────────────────────────────
  const parsed = playerSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const { leagueId, leagueSlug, userId, registrationId, orgId, discountId, planId, merchSelections, returnTo } = parsed.data

  // A player pays their own registration. Both callers send the signed-in
  // user's own id, so anything else is a forged request.
  if (userId !== user.id) {
    return NextResponse.json({ error: 'Not authorized to pay for this registration' }, { status: 403 })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db2 = db as any
  const [{ data: league }, { data: paymentSettings }, { data: profile }, { data: registration }] = await Promise.all([
    db2.from('leagues').select('name, price_cents, currency, drop_in_price_cents, max_participants, payment_mode, free_agent_price_cents, early_bird_price_cents, early_bird_deadline, event_type, season_pass_prorate').eq('id', leagueId).eq('organization_id', orgId).single(),
    db2.from('org_payment_settings').select('stripe_secret_key, registration_payment_mode, registration_manual_instructions').eq('organization_id', orgId).maybeSingle(),
    db2.from('profiles').select('email').eq('id', userId).single(),
    db2.from('registrations').select('registration_type, session_id, user_id, league_id, free_agent').eq('id', registrationId).eq('organization_id', orgId).single(),
  ])

  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  if (!registration || registration.user_id !== userId || registration.league_id !== leagueId) {
    return NextResponse.json({ error: 'Registration not found' }, { status: 404 })
  }

  // ── Capacity guard: per-player events ────────────────────────────────────
  // For session-based drop-ins the cap applies PER SESSION (the session's own
  // capacity when set, otherwise the event max); otherwise it's the event-wide
  // max. The pending registration for this player already exists, so the count
  // includes it — hence the strict `>` comparison.
  if (league.payment_mode !== 'per_team' && league.max_participants) {
    const sessionId = registration?.session_id ?? null
    if (sessionId) {
      const { data: sess } = await db2
        .from('event_sessions')
        .select('capacity')
        .eq('id', sessionId)
        .eq('organization_id', orgId)
        .maybeSingle()
      const cap = sess?.capacity ?? league.max_participants
      const { count: regCount } = await db
        .from('registrations')
        .select('*', { count: 'exact', head: true })
        .eq('league_id', leagueId)
        .eq('organization_id', orgId)
        .eq('session_id', sessionId)
        .in('status', ['pending', 'active'])
      if ((regCount ?? 0) > cap) {
        return NextResponse.json({ error: 'This event is full — no more spots available.' }, { status: 409 })
      }
    } else {
      const { count: regCount } = await db
        .from('registrations')
        .select('*', { count: 'exact', head: true })
        .eq('league_id', leagueId)
        .eq('organization_id', orgId)
        .in('status', ['pending', 'active'])
      if ((regCount ?? 0) > league.max_participants) {
        return NextResponse.json({ error: 'This event is full — no more spots available.' }, { status: 409 })
      }
    }
  }

  // One server-side price for card and offline payers (lib/registration-price.ts).
  const base = await registrationBasePriceCents(db, orgId, leagueId, league, registration?.registration_type, registration?.user_id, undefined, registration?.free_agent)
  const isDropIn = base.isDropIn
  let priceCents: number = base.priceCents
  const passQuoteLabel = base.passQuoteLabel
  const earlyBirdActive = base.earlyBirdActive

  // Apply discount server-side (re-validate to prevent price tampering)
  const discounted = await applyDiscountCode(db2, orgId, discountId, priceCents, isDropIn ? 'dropins' : 'leagues', { leagueId, purchaseKey: `r:${registrationId}` })
  priceCents = discounted.priceCents
  const discountApplied = discounted.discount

  // Manual payment mode — skip Stripe entirely and return instructions to the client
  const isManualRegistration =
    paymentSettings?.registration_payment_mode === 'manual' || !paymentSettings?.stripe_secret_key
  if (isManualRegistration) {
    const instructions = paymentSettings?.registration_manual_instructions ?? null
    // Mark the registration active (the spot is reserved) and record what's
    // OWED as a pending offline payment. It used to be status 'manual', which
    // the ledger counts as collected — so money never received showed in Total
    // Collected and the player got no "payment outstanding" banner. Resume
    // treats an active registration as settled, so the step doesn't reappear.
    // Only insert if no payment record exists yet for this registration.

    const { data: existingCompletedPayment } = await db
      .from('payments')
      .select('id')
      .eq('registration_id', registrationId)
      .in('status', ['paid', 'manual', 'pending'])
      .limit(1)
      .maybeSingle()

    await Promise.all([
      db.from('registrations').update({ status: 'active' }).eq('id', registrationId),
      ...(!existingCompletedPayment ? [

        db.from('payments').insert({
          organization_id: orgId,
          registration_id: registrationId,
          user_id: userId,
          league_id: leagueId,
          amount_cents: priceCents,
          currency: league.currency,
          status: 'pending',
          payment_method: 'other',
          payment_type: 'player',
          discount_code_id: discountApplied?.id ?? null,
          discount_cents: discountApplied?.cents ?? 0,
        }),
      ] : []),
    ])
    if (discountApplied) {
      await db2.rpc('increment_discount_use', { discount_id: discountApplied.id })
    }
    return NextResponse.json({ manual: true, instructions })
  }

  // ── Merchandise: validate server-side prices and create pending orders ──────
  type MerchItemRow = { id: string; price_cents: number; name: string; is_active: boolean }
  type MerchVariantRow = { id: string; item_id: string; label: string; stock_quantity: number | null }
  type LeagueMerchRow = { item_id: string; price_override_cents: number | null }

  let merchOrderIds: string[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const merch_line_items: any[] = []

  if (merchSelections.length > 0) {
    const itemIds = [...new Set(merchSelections.map((s) => s.itemId))]
    const variantIds = merchSelections.map((s) => s.variantId).filter(Boolean) as string[]

    const [{ data: merchItems }, { data: merchVariants }, { data: leagueMerchRows }] = await Promise.all([

      db.from('merchandise_items').select('id, price_cents, name, is_active').in('id', itemIds),
      variantIds.length > 0

        ? db.from('merchandise_variants').select('id, item_id, label, stock_quantity').in('id', variantIds)
        : Promise.resolve({ data: [] }),
      // Fetch price overrides for this league

      db.from('league_merchandise')
        .select('item_id, price_override_cents')
        .eq('league_id', leagueId)
        .in('item_id', itemIds),
    ])

    const itemMap = new Map<string, MerchItemRow>()
    for (const i of (merchItems ?? []) as MerchItemRow[]) itemMap.set(i.id, i)

    const variantMap = new Map<string, MerchVariantRow>()
    for (const v of (merchVariants ?? []) as MerchVariantRow[]) variantMap.set(v.id, v)

    // Map item_id → effective price (override if set, else base)
    const effectivePriceMap = new Map<string, number>()
    for (const row of (leagueMerchRows ?? []) as LeagueMerchRow[]) {
      const base = itemMap.get(row.item_id)?.price_cents ?? 0
      effectivePriceMap.set(row.item_id, row.price_override_cents ?? base)
    }

    const orderRows: {
      organization_id: string
      league_id: string
      registration_id: string
      user_id: string
      item_id: string
      variant_id: string | null
      quantity: number
      unit_price_cents: number
      status: string
    }[] = []

    for (const sel of merchSelections) {
      const item = itemMap.get(sel.itemId)
      if (!item || !item.is_active) continue

      const variant = sel.variantId ? variantMap.get(sel.variantId) : null
      if (sel.variantId && !variant) continue

      // Use server-side effective price (override ?? base); never trust client-sent price
      const effectivePrice = effectivePriceMap.get(item.id) ?? item.price_cents

      orderRows.push({
        organization_id: orgId,
        league_id: leagueId,
        registration_id: registrationId,
        user_id: userId,
        item_id: item.id,
        variant_id: sel.variantId ?? null,
        quantity: sel.quantity,
        unit_price_cents: effectivePrice,
        status: 'pending',
      })

      const itemLabel = variant ? `${item.name} — ${variant.label}` : item.name
      merch_line_items.push({
        price_data: {
          currency: league.currency,
          unit_amount: effectivePrice,
          product_data: { name: itemLabel },
        },
        quantity: sel.quantity,
      })
    }

    if (orderRows.length > 0) {

      const { data: insertedOrders } = await db
        .from('merchandise_orders')
        .insert(orderRows)
        .select('id')
      merchOrderIds = ((insertedOrders ?? []) as { id: string }[]).map((r) => r.id)
    }
  }

  const orgStripe = new Stripe(paymentSettings.stripe_secret_key, {
    apiVersion: '2026-05-27.dahlia' as const,
    typescript: true,
  })

  const origin = request.headers.get('origin') ?? process.env.NEXT_PUBLIC_APP_URL ?? ''
  // Cancel at Stripe goes back to the page the player was on. The bare
  // /register/<slug> dropped drop-in mode, the session and any link key /
  // invite: a drop-in landed in the season-pass flow at the season price and
  // link-only players were bounced. Only same-site paths under this event's
  // register page are accepted; otherwise rebuild what we know.
  const safeReturn = safeRelativePath(returnTo ?? null)
  const cancelUrl = safeReturn && (safeReturn === `/register/${leagueSlug}` || safeReturn.startsWith(`/register/${leagueSlug}?`))
    ? `${origin}${safeReturn}`
    : registration.registration_type === 'drop_in'
      ? `${origin}/register/${leagueSlug}?mode=drop_in${registration.session_id ? `&session=${registration.session_id}` : ''}`
      : `${origin}/register/${leagueSlug}`


  // ── Fully covered by a discount ($0 total, no merch) ─────────────────────
  // A Stripe Checkout session needs at least one line item; an empty cart errors.
  // Activate the registration directly instead of charging $0.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const merchTotalCents = merch_line_items.reduce((s: number, li: any) => s + (li.price_data.unit_amount * (li.quantity ?? 1)), 0)

  // Sales tax: registration fee lines get registration-scoped rates, merch
  // lines get merch-scoped rates — Stripe itemizes both on the receipt.
  const orgTaxRates = await getOrgTaxRates(db, orgId)
  const regTaxIds = stripeTaxRateIds(orgTaxRates, 'registrations')
  const merchTaxIds = stripeTaxRateIds(orgTaxRates, 'merch')
  if (merchTaxIds.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const li of merch_line_items as any[]) li.tax_rates = merchTaxIds
  }
  if (priceCents === 0 && merchTotalCents === 0) {

    const { data: existingPaid } = await db
      .from('payments').select('id').eq('registration_id', registrationId).in('status', ['paid', 'manual']).limit(1).maybeSingle()
    await Promise.all([
      db.from('registrations').update({ status: 'active' }).eq('id', registrationId),
      ...(!existingPaid ? [

        db.from('payments').insert({
          organization_id: orgId,
          registration_id: registrationId,
          user_id: userId,
          league_id: leagueId,
          amount_cents: 0,
          currency: league.currency,
          status: 'paid',
          payment_method: 'other',
          payment_type: 'player',
          paid_at: new Date().toISOString(),
          discount_code_id: discountApplied?.id ?? null,
          discount_cents: discountApplied?.cents ?? 0,
        }),
      ] : []),
    ])
    if (discountApplied) await db2.rpc('increment_discount_use', { discount_id: discountApplied.id })
    return NextResponse.json({ url: `${origin}/register/${leagueSlug}/success` })
  }

  // ── Payment plan instalment mode ─────────────────────────────────────────
  if (planId && priceCents > 0) {
    // Feature gate
    const hasPlans = await canAccess(orgId, 'payment_plans')
    if (!hasPlans) {
      return NextResponse.json({ error: 'Payment plans are not available on this plan' }, { status: 403 })
    }

    // Validate plan belongs to this org + league and is enabled

    const { data: plan } = await db
      .from('payment_plans')
      .select('id, name, installments, enabled')
      .eq('id', planId)
      .eq('league_id', leagueId)
      .eq('organization_id', orgId)
      .single()

    if (!plan || !plan.enabled) {
      return NextResponse.json({ error: 'Payment plan not available' }, { status: 400 })
    }

    // Create the enrollment + instalment schedule
    const enrollResult = await createEnrollment({
      leagueId,
      planId,
      registrationId,
      totalCents: priceCents,
    })
    if (enrollResult.error || !enrollResult.enrollmentId) {
      return NextResponse.json({ error: enrollResult.error ?? 'Failed to create payment plan' }, { status: 500 })
    }

    // Fetch the first instalment

    const { data: firstInstalment } = await db
      .from('payment_plan_installments')
      .select('id, installment_number, amount_cents')
      .eq('enrollment_id', enrollResult.enrollmentId)
      .eq('installment_number', 1)
      .single()

    if (!firstInstalment) {
      return NextResponse.json({ error: 'Failed to retrieve first instalment' }, { status: 500 })
    }

    const instalment1Cents = firstInstalment.amount_cents
    const regLineName = `Instalment 1 of ${plan.installments} — ${league.name}`

    const instSession = await orgStripe.checkout.sessions.create({
      payment_method_types: ['card'],
      mode: 'payment',
      currency: league.currency,
      line_items: [
        ...(instalment1Cents > 0 ? [{
          price_data: {
            currency: league.currency,
            unit_amount: instalment1Cents,
            product_data: { name: regLineName },
          },
          quantity: 1,
          ...(regTaxIds.length > 0 ? { tax_rates: regTaxIds } : {}),
        }] : []),
        ...merch_line_items,
      ],
      customer_email: profile?.email ?? undefined,
      metadata: {
        paymentType: 'installment',
        registrationId,
        leagueId,
        userId,
        orgId,
        enrollmentId: enrollResult.enrollmentId,
        installmentId: firstInstalment.id,
        installmentNumber: '1',
        ...(merchOrderIds.length > 0 ? { merchOrderIds: merchOrderIds.join(',') } : {}),
      },
      payment_intent_data: {
        metadata: {
          paymentType: 'installment',
          registrationId,
          leagueId,
          userId,
          orgId,
          enrollmentId: enrollResult.enrollmentId,
          installmentId: firstInstalment.id,
          installmentNumber: '1',
        },
      },
      success_url: `${origin}/register/${leagueSlug}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: cancelUrl,
    })

    // Save session ID on the instalment for dedup

    await db
      .from('payment_plan_installments')
      .update({ stripe_checkout_session_id: instSession.id })
      .eq('id', firstInstalment.id)

    if (discountApplied) {
      await db2.rpc('increment_discount_use', { discount_id: discountApplied.id })
    }

    return NextResponse.json({ url: instSession.url })
  }

  // ── Standard full-price Stripe session ───────────────────────────────────
  const session = await orgStripe.checkout.sessions.create({
    payment_method_types: ['card'],
    mode: 'payment',
    currency: league.currency,
    line_items: [
      ...(priceCents > 0 ? [{
        price_data: {
          currency: league.currency,
          unit_amount: priceCents,
          product_data: {
            name: isDropIn ? `${league.name} — Drop-in` : passQuoteLabel ? `${league.name} — ${passQuoteLabel}` : earlyBirdActive ? `${league.name} — Early Bird` : league.name,
          },
        },
        quantity: 1,
        ...(regTaxIds.length > 0 ? { tax_rates: regTaxIds } : {}),
      }] : []),
      ...merch_line_items,
    ],
    customer_email: profile?.email ?? undefined,
    metadata: {
      registrationId,
      leagueId,
      userId,
      orgId,
      paymentType: 'player',
      ...(merchOrderIds.length > 0 ? { merchOrderIds: merchOrderIds.join(',') } : {}),
    },
    // Copy context onto the PaymentIntent too, so payment_intent.payment_failed
    // events carry registration/league/org info (Checkout does NOT propagate
    // session metadata to the PaymentIntent automatically).
    payment_intent_data: {
      metadata: { registrationId, leagueId, userId, orgId, paymentType: 'player' },
    },
    success_url: `${origin}/register/${leagueSlug}/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl,
  })


  await db.from('payments').insert({
    organization_id: orgId,
    registration_id: registrationId,
    user_id: userId,
    league_id: leagueId,
    stripe_checkout_session_id: session.id,
    amount_cents: priceCents,
    currency: league.currency,
    status: 'pending',
    payment_type: 'player',
    discount_code_id: discountApplied?.id ?? null,
    discount_cents: discountApplied?.cents ?? 0,
  })

  // Lock in discount use count now that a Stripe session is created
  if (discountApplied) {
    await db2.rpc('increment_discount_use', { discount_id: discountApplied.id })
  }

  return NextResponse.json({ url: session.url })
}
