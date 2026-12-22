'use server'

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getCurrentOrg } from '@/lib/tenant'
import { sendEmail, buildJoinRequestEmail, buildJoinApprovedEmail, buildJoinDeclinedEmail, buildCaptainAssignedEmail, buildRosterReminderEmail, buildCalendarCtaHtml } from '@/lib/email'
import { calendarSubscribeUrls, ensureCalendarToken } from '@/lib/calendar-feed'
import { convertToWebP } from '@/lib/image-utils'
import { createNotifications } from '@/lib/notify'
import { escapeHtml } from '@/lib/html-escape'
import { carryOverTeam } from '@/lib/team-carryover'
import { isEventAdmin, assertEventAdmin } from '@/lib/event-access'

// ─── Helpers ─────────────────────────────────────────────────────────────────

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O or 1/I

function generateTeamCode(): string {
  return Array.from(
    { length: 6 },
    () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
  ).join('')
}

// ─── Create team (player self-serve) ─────────────────────────────────────────

const createTeamSchema = z.object({
  leagueId: z.string().uuid(),
  name: z.string().min(2),
  color: z.string().optional(),
  /** "Bring back a past team": a team the caller captained/coached in another event. */
  fromTeamId: z.string().uuid().optional(),
})

export async function createTeam(input: z.infer<typeof createTeamSchema>) {
  const parsed = createTeamSchema.safeParse(input)
  if (!parsed.success) return { data: null, error: 'Invalid input' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)

  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { data: null, error: 'Not authenticated' }

  // ── Capacity check (per-team payment events) ──────────────────────────────
  const { data: leagueCap } = await supabase
    .from('leagues')
    .select('payment_mode, max_teams')
    .eq('id', parsed.data.leagueId)
    .eq('organization_id', org.id)
    .single()

  if (leagueCap?.payment_mode === 'per_team' && leagueCap.max_teams) {
    const { count } = await supabase
      .from('teams')
      .select('*', { count: 'exact', head: true })
      .eq('league_id', parsed.data.leagueId)
      .eq('organization_id', org.id)
      .eq('status', 'active')
    if ((count ?? 0) >= leagueCap.max_teams) {
      return { data: null, error: 'EVENT_FULL' }
    }
  }

  // Bringing back a past team: only one the caller captained or coached here,
  // in another event. Its colour comes along unless one was chosen.
  let fromTeam: { id: string; color: string | null } | null = null
  if (parsed.data.fromTeamId) {
    const db = createServiceRoleClient()
    const { data: led } = await db.from('team_members')
      .select('teams!team_members_team_id_fkey!inner(id, color, league_id, organization_id)')
      .eq('team_id', parsed.data.fromTeamId)
      .eq('user_id', user.id)
      .in('role', ['captain', 'coach'])
      .in('status', ['active', 'inactive'])
      .eq('teams.organization_id', org.id)
      .limit(1)
    const t = led?.[0]?.teams as unknown as { id: string; color: string | null; league_id: string } | null
    if (!t || t.league_id === parsed.data.leagueId) return { data: null, error: 'You can only bring back a team you captained or coached.' }
    fromTeam = { id: t.id, color: t.color }
  }

  const { data: team, error } = await supabase
    .from('teams')
    .insert({
      organization_id: org.id,
      league_id: parsed.data.leagueId,
      name: parsed.data.name,
      color: parsed.data.color ?? fromTeam?.color ?? null,
      team_code: generateTeamCode(),
    })
    .select('id, team_code')
    .single()

  if (error) return { data: null, error: error.message }

  // Logo + last time's players onto the roster plan (as returning players).
  if (fromTeam) {
    await carryOverTeam(createServiceRoleClient(), {
      orgId: org.id, fromTeamId: fromTeam.id, toTeamId: team.id, createdBy: user.id, skipUserIds: [user.id],
    })
  }

  // Add creator as captain
  await supabase.from('team_members').insert({
    organization_id: org.id,
    team_id: team.id,
    user_id: user.id,
    role: 'captain',
    status: 'active',
  })

  // Upgrade org member role from player → captain
  await supabase
    .from('org_members')
    .update({ role: 'captain' })
    .eq('organization_id', org.id)
    .eq('user_id', user.id)
    .eq('role', 'player')

  revalidatePath(`/admin/events/${parsed.data.leagueId}/teams`)
  return { data: team, error: null }
}

// ─── Helper: notify a newly-assigned captain ─────────────────────────────────

async function notifyCaptainAssigned({
  db,
  org,
  captainUserId,
  teamId,
  teamName,
  leagueId,
  headersList,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any
  org: { id: string; name: string }
  captainUserId: string
  teamId: string
  teamName: string
  leagueId: string
  headersList: Awaited<ReturnType<typeof import('next/headers')['headers']>>
}) {
  const [{ data: captainProfile }, { data: leagueRow }] = await Promise.all([
    db.from('profiles').select('email, full_name').eq('id', captainUserId).single(),
    db.from('leagues').select('name').eq('id', leagueId).single(),
  ])

  if (!captainProfile?.email) return

  const host = headersList.get('host') ?? ''
  const proto = headersList.get('x-forwarded-proto') ?? 'http'
  const teamUrl = `${proto}://${host}/teams/${teamId}`
  const leagueName = leagueRow?.name ?? ''

  // In-app notification
  await createNotifications({
    organization_id: org.id,
    user_id: captainUserId,
    type: 'captain_assigned',
    title: `You're the captain of ${teamName}`,
    body: `You've been named captain of ${teamName} for ${leagueName}. Tap to manage your roster.`,
    data: { team_url: teamUrl },
  })

  // Email
  await sendEmail({
    to: captainProfile.email,
    subject: `You're the captain of ${teamName}`,
    html: buildCaptainAssignedEmail({
      teamName,
      orgName: org.name,
      leagueName,
      teamUrl,
    }),
  })
}

// ─── Admin: create team ───────────────────────────────────────────────────────

/** A team colour is a hex value (the picker's output) — it is written into style attributes. */
const teamColor = z.string().regex(/^#[0-9a-fA-F]{3,8}$/)

const adminCreateTeamSchema = z.object({
  leagueId: z.string().uuid(),
  name: z.string().trim().min(2).max(80),
  color: teamColor.optional(),
  captainUserId: z.string().uuid().optional(),
  /** Slot label to map (e.g. "Team 3") — replaces null-team games with this team */
  slotLabel: z.string().optional(),
  /** "Copy from a past team": a team in another of this org's events. */
  fromTeamId: z.string().uuid().optional(),
})

export async function adminCreateTeam(input: z.infer<typeof adminCreateTeamSchema>) {
  const parsed = adminCreateTeamSchema.safeParse(input)
  if (!parsed.success) return { data: null, error: 'Invalid input' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  // Admins only. This used to rely on a database policy alone, and took the
  // event and the captain on trust.
  const auth = await assertEventAdmin(org, { league: parsed.data.leagueId })
  if (auth.error) return { data: null, error: auth.error }

  const db = createServiceRoleClient()
  const [{ data: league }, { data: captainMember }] = await Promise.all([
    db.from('leagues').select('id').eq('id', parsed.data.leagueId).eq('organization_id', org.id).maybeSingle(),
    parsed.data.captainUserId
      ? db.from('org_members').select('user_id').eq('organization_id', org.id)
          .eq('user_id', parsed.data.captainUserId).eq('status', 'active').maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  if (!league) return { data: null, error: 'Event not found' }
  if (parsed.data.captainUserId && !captainMember) return { data: null, error: 'That captain is not a member of this organization.' }

  let fromTeam: { id: string; color: string | null } | null = null
  if (parsed.data.fromTeamId) {
    const { data: t } = await db.from('teams').select('id, color, league_id')
      .eq('id', parsed.data.fromTeamId).eq('organization_id', org.id).maybeSingle()
    if (!t || t.league_id === parsed.data.leagueId) return { data: null, error: 'Past team not found' }
    fromTeam = { id: t.id, color: t.color }
  }

  const { data: team, error } = await db
    .from('teams')
    .insert({
      organization_id: org.id,
      league_id: parsed.data.leagueId,
      name: parsed.data.name,
      color: parsed.data.color ?? fromTeam?.color ?? null,
      team_code: generateTeamCode(),
    })
    .select('id, team_code')
    .single()

  if (error) return { data: null, error: error.message }

  // Logo + last time's players onto the roster plan (as returning players).
  if (fromTeam) {
    await carryOverTeam(db, {
      orgId: org.id, fromTeamId: fromTeam.id, toTeamId: team.id, createdBy: auth.userId as string,
      skipUserIds: parsed.data.captainUserId ? [parsed.data.captainUserId] : [],
    })
  }

  // Map template slot → real team (update matching games)
  if (parsed.data.slotLabel) {
    await Promise.all([

      db
        .from('games')
        .update({ home_team_id: team.id, home_team_label: null })
        .eq('league_id', parsed.data.leagueId)
        .eq('organization_id', org.id)
        .is('home_team_id', null)
        .eq('home_team_label', parsed.data.slotLabel),

      db
        .from('games')
        .update({ away_team_id: team.id, away_team_label: null })
        .eq('league_id', parsed.data.leagueId)
        .eq('organization_id', org.id)
        .is('away_team_id', null)
        .eq('away_team_label', parsed.data.slotLabel),
    ])
    revalidatePath(`/admin/events/${parsed.data.leagueId}/schedule`)
  }

  // Assign captain immediately if provided
  if (parsed.data.captainUserId) {
    await db.from('team_members').insert({
      organization_id: org.id,
      team_id: team.id,
      user_id: parsed.data.captainUserId,
      role: 'captain',
      status: 'active',
    })
    // Upgrade org membership role to captain
    await db
      .from('org_members')
      .update({ role: 'captain' })
      .eq('organization_id', org.id)
      .eq('user_id', parsed.data.captainUserId)
      .eq('role', 'player')

    // Notify the captain
    await notifyCaptainAssigned({
      db,
      org,
      captainUserId: parsed.data.captainUserId,
      teamId: team.id,
      teamName: parsed.data.name,
      leagueId: parsed.data.leagueId,
      headersList,
    })
  }

  revalidatePath(`/admin/events/${parsed.data.leagueId}/teams`)
  return { data: team, error: null }
}

// ─── Admin: assign a new captain to an existing team ─────────────────────────

export async function adminSetCaptain(memberId: string, teamId: string, leagueId: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()

  // Verify caller is org/league admin
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const db = createServiceRoleClient()
  const { data: orgMember } = await db
    .from('org_members')
    .select('role')
    .eq('organization_id', org.id)
    .eq('user_id', user.id).eq('status', 'active')
    .single()

  if (!orgMember || !['org_admin', 'league_admin'].includes(orgMember.role)) {
    return { error: 'Forbidden' }
  }
  const access = await assertEventAdmin(org, { league: leagueId, team: teamId, teamMember: memberId })
  if (access.error !== undefined) return { error: access.error }

  // Demote any existing captains on this team to player
  await db
    .from('team_members')
    .update({ role: 'player' })
    .eq('team_id', teamId)
    .eq('organization_id', org.id)
    .eq('role', 'captain')

  // Promote the target member
  const { data: promoted, error: promoteError } = await db
    .from('team_members')
    .update({ role: 'captain' })
    .eq('id', memberId)
    .eq('team_id', teamId)
    .eq('organization_id', org.id)
    .select('user_id')
    .single()

  if (promoteError) return { error: promoteError.message }

  // Upgrade org membership role
  if (promoted?.user_id) {
    await db
      .from('org_members')
      .update({ role: 'captain' })
      .eq('organization_id', org.id)
      .eq('user_id', promoted.user_id)
      .eq('role', 'player')

    // Fetch team name for notification
    const { data: teamRow } = await db.from('teams').select('name, league_id').eq('id', teamId).single()
    if (teamRow) {
      await notifyCaptainAssigned({
        db,
        org,
        captainUserId: promoted.user_id,
        teamId,
        teamName: teamRow.name,
        leagueId,
        headersList,
      })
    }
  }

  revalidatePath(`/admin/events/${leagueId}/teams`)
  revalidatePath(`/teams/${teamId}`)
  return { error: null }
}

// ─── Regenerate team code ─────────────────────────────────────────────────────

export async function regenerateTeamCode(teamId: string) {
  // The join code is what lets people onto the roster — only a team manager
  // or an org admin may cycle it.
  const { error: authError, org } = await requireCaptainOrCoach(teamId)
  if (authError) return { error: authError }

  const supabase = await createServerClient()

  const { data, error } = await supabase
    .from('teams')
    .update({ team_code: generateTeamCode() })
    .eq('id', teamId)
    .eq('organization_id', org.id)
    .select('team_code')
    .single()

  if (error) return { data: null, error: error.message }
  revalidatePath('/admin/events')
  return { data, error: null }
}

// ─── Join team by code (player during or after registration) ──────────────────

export async function joinTeamByCode(teamCode: string) {
  const code = teamCode.trim().toUpperCase()
  if (!code) return { data: null, error: 'No code provided' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { data: null, error: 'Not authenticated' }

  // Look up team by code within this org

  const { data: team } = await db
    .from('teams')
    .select('id, name, league_id, organization_id')
    .eq('team_code', code)
    .eq('organization_id', org.id)
    .eq('status', 'active')
    .single()

  if (!team) return { data: null, error: 'Team code not found. Check the code and try again.' }

  // ── Team size capacity check ──────────────────────────────────────────────

  const { data: leagueForSize } = await db
    .from('leagues')
    .select('max_team_size')
    .eq('id', team.league_id)
    .single()

  if (leagueForSize?.max_team_size) {
    const { count: memberCount } = await db
      .from('team_members')
      .select('*', { count: 'exact', head: true })
      .eq('team_id', team.id)
      .eq('status', 'active')
    if ((memberCount ?? 0) >= leagueForSize.max_team_size) {
      return { data: null, error: `This team is full (max ${leagueForSize.max_team_size} players).` }
    }
  }

  // Ensure org membership
  await db.from('org_members').upsert({
    organization_id: org.id,
    user_id: user.id,
    role: 'player',
    status: 'active',
  }, { onConflict: 'organization_id,user_id', ignoreDuplicates: true })

  // Add to team — upsert so re-entering the code is harmless
  const { error } = await db.from('team_members').upsert({
    organization_id: org.id,
    team_id: team.id,
    user_id: user.id,
    role: 'player',
    status: 'active',
  } as never, { onConflict: 'team_id,user_id' } as never)

  if (error) return { data: null, error: (error as { message: string }).message }

  // Also link any pending invite for this user's email

  const { data: profile } = await db.from('profiles').select('email').eq('id', user.id).single()
  if (profile?.email) {
    await db
      .from('team_members')
      .update({ user_id: user.id, status: 'active' } as never)
      .eq('team_id', team.id)
      .eq('invited_email' as never, profile.email)
      .is('user_id', null)
  }

  revalidatePath('/dashboard')
  return { data: { teamId: team.id, teamName: team.name }, error: null }
}

// ─── Validate a team code (no side effects, used for form validation) ─────────

export async function validateTeamCode(teamCode: string) {
  const code = teamCode.trim().toUpperCase()
  if (!code) return { data: null, error: 'No code provided' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const db = createServiceRoleClient()


  const { data: team } = await db
    .from('teams')
    .select('id, name')
    .eq('team_code', code)
    .eq('organization_id', org.id)
    .eq('status', 'active')
    .single()

  if (!team) return { data: null, error: 'Team code not found' }
  return { data: team, error: null }
}

// ─── Remove a player from a team ─────────────────────────────────────────────

export async function removeTeamMember(memberId: string, leagueId: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()

  const { error } = await supabase
    .from('team_members')
    .delete()
    .eq('id', memberId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${leagueId}/teams`)
  return { error: null }
}

// ─── Delete an entire team ────────────────────────────────────────────────────

export async function deleteTeam(teamId: string, leagueId: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)

  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const db = createServiceRoleClient()

  const { data: member } = await db.from('org_members').select('role')
    .eq('organization_id', org.id).eq('user_id', user.id).eq('status', 'active')
    .in('role', ['org_admin', 'league_admin']).single()
  if (!member) return { error: 'Admin access required' }
  const access = await assertEventAdmin(org, { league: leagueId, team: teamId })
  if (access.error !== undefined) return { error: access.error }

  // Null out team references in bracket_matches (preserves bracket structure)

  await db.from('bracket_matches')
    .update({ team1_id: null, team1_seed: null })
    .eq('team1_id', teamId).eq('organization_id', org.id)

  await db.from('bracket_matches')
    .update({ team2_id: null, team2_seed: null })
    .eq('team2_id', teamId).eq('organization_id', org.id)

  await db.from('bracket_matches')
    .update({ winner_team_id: null })
    .eq('winner_team_id', teamId).eq('organization_id', org.id)

  // Null out team references in games
  await db.from('games').update({ home_team_id: null } as never)
    .eq('home_team_id', teamId).eq('organization_id', org.id)
  await db.from('games').update({ away_team_id: null } as never)
    .eq('away_team_id', teamId).eq('organization_id', org.id)

  // Delete dependent rows
  await db.from('team_members').delete().eq('team_id', teamId).eq('organization_id', org.id)
  await db.from('team_join_requests').delete().eq('team_id', teamId).eq('organization_id', org.id)

  const { error } = await db.from('teams').delete().eq('id', teamId).eq('organization_id', org.id)
  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${leagueId}/teams`)
  return { error: null }
}

// ─── Request to join a team ──────────────────────────────────────────────────

export async function requestToJoinTeam(teamId: string, message?: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  // Can't request to join if already a member
  const { data: existing } = await supabase
    .from('team_members')
    .select('id')
    .eq('team_id', teamId)
    .eq('user_id', user.id)
    .single()

  if (existing) return { error: 'You are already on this team' }

  const { data: joinRequest, error } = await supabase
    .from('team_join_requests')
    .upsert({
      team_id: teamId,
      organization_id: org.id,
      user_id: user.id,
      message: message ?? null,
      status: 'pending',
    }, { onConflict: 'team_id,user_id' })
    .select('id')
    .single()

  if (error) return { error: error.message }

  // Fetch team (with league name) + requester profile in parallel
  const [{ data: team }, { data: requesterProfile }] = await Promise.all([
    db.from('teams').select('name, league:leagues!teams_league_id_fkey(name)').eq('id', teamId).single(),
    db.from('profiles').select('full_name, email').eq('id', user.id).single(),
  ])

  const teamName = team?.name ?? 'the team'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leagueRaw = (team as any)?.league
  const leagueName: string | null = leagueRaw ? (Array.isArray(leagueRaw) ? leagueRaw[0]?.name : leagueRaw.name) ?? null : null
  const playerName = requesterProfile?.full_name ?? 'A player'
  const platformDomain = process.env.NEXT_PUBLIC_PLATFORM_DOMAIN ?? 'fielddayapp.ca'
  const teamUrl = `https://${org.slug}.${platformDomain}/teams/${teamId}`

  // Fetch all captains + coaches on this team

  const { data: managers } = await db
    .from('team_members')
    .select('user_id, role, profiles!team_members_user_id_fkey(full_name, email)')
    .eq('team_id', teamId)
    .in('role', ['captain', 'coach'])
    .eq('status', 'active')

  // If no managers, fall back to org admins
  let recipients: Array<{ userId: string; email: string }> = []

  if (managers && managers.length > 0) {
    recipients = (managers as Array<{ user_id: string | null; profiles: unknown }>)
      .map((m) => {
        const profile = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles
        return { userId: m.user_id, email: (profile as { email?: string } | null)?.email ?? '' }
      })
      .filter((r): r is { userId: string; email: string } => r.userId !== null && r.email !== '')
  } else {
    const { data: orgAdmins } = await db
      .from('org_members')
      .select('user_id, profiles!org_members_user_id_fkey(email)')
      .eq('organization_id', org.id)
      .in('role', ['org_admin', 'league_admin'])
    recipients = (orgAdmins ?? []).map((a) => {
      const profile = Array.isArray(a.profiles) ? a.profiles[0] : a.profiles
      return { userId: a.user_id, email: (profile as { email?: string } | null)?.email ?? '' }
    }).filter((r) => r.email)
  }

  const emailHtml = buildJoinRequestEmail({
    teamName,
    orgName: org.name,
    playerName,
    playerEmail: requesterProfile?.email ?? '',
    message: message ?? null,
    teamUrl,
  })

  await Promise.all(
    recipients.map(async (r) => {
      // In-app notification
      await createNotifications({
        organization_id: org.id,
        user_id: r.userId,
        type: 'join_request',
        title: `${playerName} wants to join ${teamName}`,
        body: leagueName ? `Event: ${leagueName}` : null,
        data: { team_id: teamId, requester_id: user.id, request_id: joinRequest?.id },
      })
      // Email
      if (r.email) {
        await sendEmail({
          to: r.email,
          subject: `${playerName} wants to join ${teamName}`,
          html: emailHtml,
        })
      }
    })
  )

  revalidatePath('/dashboard')
  return { error: null }
}

// ─── Approve a join request ───────────────────────────────────────────────────

export async function approveJoinRequest(requestId: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  // Use service role — RLS only allows users to read their own requests
  const { data: req } = await db
    .from('team_join_requests')
    .select('team_id, user_id, organization_id')
    .eq('id', requestId)
    .eq('organization_id', org.id)
    .single()

  if (!req) return { error: 'Request not found' }

  // Verify caller is captain of this team or org/league admin
  const { data: callerMember } = await db
    .from('team_members')
    .select('role')
    .eq('team_id', req.team_id)
    .eq('user_id', user.id)
    .single()

  const { data: orgMember } = await db
    .from('org_members')
    .select('role')
    .eq('organization_id', org.id)
    .eq('user_id', user.id).eq('status', 'active')
    .single()

  const canApprove =
    ['captain', 'coach'].includes(callerMember?.role ?? '') ||
    (!!orgMember && await isEventAdmin(org, { team: req.team_id }))

  if (!canApprove) return { error: 'Unauthorized' }

  // Fetch league_id for revalidation
  const { data: team } = await db
    .from('teams')
    .select('league_id')
    .eq('id', req.team_id)
    .single()

  // Add to team
  await db.from('team_members').upsert({
    organization_id: org.id,
    team_id: req.team_id,
    user_id: req.user_id,
    role: 'player',
    status: 'active',
  }, { onConflict: 'team_id,user_id' })

  // Ensure org membership
  await db.from('org_members').upsert({
    organization_id: org.id,
    user_id: req.user_id,
    role: 'player',
    status: 'active',
  }, { onConflict: 'organization_id,user_id', ignoreDuplicates: true })

  // Update request status
  await db
    .from('team_join_requests')
    .update({ status: 'approved', reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq('id', requestId)

  // Fetch team name + player email for notification
  const [{ data: teamDetails }, { data: playerProfile }] = await Promise.all([

    db.from('teams').select('name, calendar_token').eq('id', req.team_id).single(),
    db.from('profiles').select('full_name, email').eq('id', req.user_id).single(),
  ])

  const teamName = teamDetails?.name ?? team?.league_id ? 'your team' : 'the team'
  const platformDomain = process.env.NEXT_PUBLIC_PLATFORM_DOMAIN ?? 'fielddayapp.ca'
  const teamUrl = `https://${org.slug}.${platformDomain}/teams/${req.team_id}`

  // "Subscribe to your team's schedule" calendar CTA
  let approvedCalendarCta = ''
  const approvedCalHost = `${org.slug}.${platformDomain}`
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const approvedCalToken = await ensureCalendarToken(db as any, 'teams', req.team_id, (teamDetails as any)?.calendar_token)
  if (approvedCalToken) {
    const { webcalUrl, googleUrl } = calendarSubscribeUrls(approvedCalHost, `/api/teams/${req.team_id}/calendar.ics?token=${approvedCalToken}`)
    approvedCalendarCta = buildCalendarCtaHtml({ webcalUrl, googleUrl, heading: 'Add your team schedule to your calendar' })
  }

  // In-app notification
  await createNotifications({
    organization_id: org.id,
    user_id: req.user_id,
    type: 'join_approved',
    title: 'Join request approved!',
    body: `Your request to join ${teamName} has been approved. Welcome to the team!`,
    data: { team_id: req.team_id },
  })

  // Email
  if (playerProfile?.email) {
    await sendEmail({
      to: playerProfile.email,
      subject: `You've been approved to join ${teamName}`,
      html: buildJoinApprovedEmail({ teamName, orgName: org.name, teamUrl, calendarCtaHtml: approvedCalendarCta }),
    })
  }

  if (team?.league_id) revalidatePath(`/admin/events/${team.league_id}/teams`)
  revalidatePath(`/teams/${req.team_id}`)
  revalidatePath('/dashboard')
  return { error: null }
}

// ─── Reject a join request ────────────────────────────────────────────────────

export async function rejectJoinRequest(requestId: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  // Use service role — RLS only allows users to read their own requests
  const { data: req } = await db
    .from('team_join_requests')
    .select('team_id, user_id, organization_id')
    .eq('id', requestId)
    .eq('organization_id', org.id)
    .single()

  if (!req) return { error: 'Request not found' }

  // Deciding who joins a team is the team manager's call (or an admin's) —
  // previously any signed-in user could reject anyone's request.
  const { error: authError } = await requireCaptainOrCoach(req.team_id)
  if (authError) return { error: authError }

  // Fetch league_id for revalidation
  const { data: team } = await db
    .from('teams')
    .select('league_id')
    .eq('id', req.team_id)
    .single()

  await db
    .from('team_join_requests')
    .update({ status: 'rejected', reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq('id', requestId)

  // Fetch team name + player email for notification
  const [{ data: teamDetails }, { data: playerProfile }] = await Promise.all([
    db.from('teams').select('name').eq('id', req.team_id).single(),
    db.from('profiles').select('full_name, email').eq('id', req.user_id).single(),
  ])

  const teamName = teamDetails?.name ?? 'the team'

  // In-app notification
  await createNotifications({
    organization_id: org.id,
    user_id: req.user_id,
    type: 'join_rejected',
    title: 'Join request not approved',
    body: `Your request to join ${teamName} was not approved. Contact the captain for more info.`,
    data: { team_id: req.team_id },
  })

  // Email
  if (playerProfile?.email) {
    await sendEmail({
      to: playerProfile.email,
      subject: `Your request to join ${teamName}`,
      html: buildJoinDeclinedEmail({ teamName, orgName: org.name }),
    })
  }

  if (team?.league_id) revalidatePath(`/admin/events/${team.league_id}/teams`)
  revalidatePath(`/teams/${req.team_id}`)
  revalidatePath('/dashboard')
  return { error: null }
}

// ─── Captain: invite player by email ─────────────────────────────────────────

const invitePlayerSchema = z.object({
  teamId: z.string().uuid(),
  email: z.string().email(),
})

const sendTeamMessageSchema = z.object({
  teamId:     z.string().uuid(),
  subject:    z.string().min(1).max(120),
  body:       z.string().min(1).max(2000),
  channel:    z.enum(['email', 'sms', 'both']).default('email'),
  ccSelf:     z.boolean().default(false),
  ccAdmins:   z.boolean().default(false),
})

/**
 * Captain sends a message to all active team members.
 * Creates in-app notifications and optionally sends email and/or SMS.
 */
export async function sendTeamMessage(input: z.infer<typeof sendTeamMessageSchema>) {
  const parsed = sendTeamMessageSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  // Verify sender is a captain (or org_admin)
  const { data: callerMembership } = await supabase
    .from('team_members')
    .select('role')
    .eq('team_id', parsed.data.teamId)
    .eq('user_id', user.id)
    .eq('organization_id', org.id)
    .single()

  const db = createServiceRoleClient()
  const { data: orgMembership } = await db
    .from('org_members')
    .select('role')
    .eq('organization_id', org.id)
    .eq('user_id', user.id).eq('status', 'active')
    .single()

  const isCaptain = callerMembership?.role === 'captain'
  const isAdmin = !!orgMembership && await isEventAdmin(org, { team: parsed.data.teamId })
  if (!isCaptain && !isAdmin) return { error: 'Only captains can message their team' }

  // Get team + org names
  const [{ data: team }, { data: orgBranding }] = await Promise.all([
    supabase.from('teams').select('name').eq('id', parsed.data.teamId).eq('organization_id', org.id).single(),
    db.from('org_branding').select('org_name').eq('organization_id', org.id).single(),
  ])

  // ── Build recipient user ID set ──────────────────────────────────────────
  const userIds = new Set<string>()


  const { data: members } = await supabase
    .from('team_members')
    .select('user_id')
    .eq('team_id', parsed.data.teamId)
    .eq('organization_id', org.id)
    .eq('status', 'active')

  for (const m of members ?? []) if (m.user_id && m.user_id !== user.id) userIds.add(m.user_id)

  if (parsed.data.ccSelf) userIds.add(user.id)

  if (parsed.data.ccAdmins) {

    const { data: admins } = await db
      .from('org_members')
      .select('user_id')
      .eq('organization_id', org.id)
      .in('role', ['org_admin', 'league_admin'])
      .eq('status', 'active')
    for (const a of admins ?? []) if (a.user_id) userIds.add(a.user_id)
  }

  if (userIds.size === 0) return { error: null }

  const teamName = team?.name ?? 'Your team'
  const notifTitle = `📢 ${teamName}: ${parsed.data.subject}`

  // ── In-app notifications ─────────────────────────────────────────────────
  const notifications = [...userIds].map((uid) => ({
    organization_id: org.id,
    user_id: uid,
    type: 'team_message',
    title: notifTitle,
    body: parsed.data.body,
    read: false,
  }))
  const { error: notifError } = await createNotifications(notifications)
  if (notifError) return { error: notifError.message }

  // ── Fetch profiles for email / SMS ───────────────────────────────────────
  const sendEmailChannel = parsed.data.channel === 'email' || parsed.data.channel === 'both'
  const sendSmsChannel   = parsed.data.channel === 'sms'   || parsed.data.channel === 'both'

  if (sendEmailChannel || sendSmsChannel) {

    const { data: profiles } = await db
      .from('profiles')
      .select('id, email, phone, sms_opted_in')
      .in('id', [...userIds])

    if (sendEmailChannel) {
      const emails = (profiles ?? []).map((p: { email?: string }) => p.email).filter(Boolean) as string[]
      if (emails.length > 0) {
        const { FROM_EMAIL: FROM, EMAIL_HEADERS } = await import('@/lib/resend')
        const { sendEmailsBatched } = await import('@/lib/email-send')
        const orgLabel = (orgBranding as { org_name?: string } | null)?.org_name ?? org.name ?? 'Fieldday'
        const html = `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">
          <p style="font-size:12px;color:#888;margin-bottom:4px">${escapeHtml(orgLabel)} · ${escapeHtml(teamName)}</p>
          <h2 style="font-size:20px;font-weight:bold;margin-top:0">${escapeHtml(parsed.data.subject)}</h2>
          <div style="white-space:pre-wrap;line-height:1.6;color:#333">${escapeHtml(parsed.data.body)}</div>
        </div>`
        // One email per teammate (a shared To line showed everyone's address),
        // paced under Resend's rate limit.
        await sendEmailsBatched(
          emails.map((to) => ({ to, subject: parsed.data.subject, html })),
          { from: FROM, headers: EMAIL_HEADERS },
        )
      }
    }

    if (sendSmsChannel) {
      const { sendSms: twilioSend, toE164 } = await import('@/lib/twilio')
      const orgLabel = (orgBranding as { org_name?: string } | null)?.org_name ?? org.name ?? 'Fieldday'
      const smsBody = `${orgLabel} · ${teamName}\n\n${parsed.data.subject}\n\n${parsed.data.body}\n\nReply STOP to unsubscribe.`
      const smsProfiles = (profiles ?? []).filter(
        (p): p is typeof p & { phone: string } => !!p.phone && !!p.sms_opted_in
      )
      await Promise.allSettled(
        smsProfiles.map((p) => twilioSend(toE164(p.phone), smsBody))
      )
    }
  }

  return { error: null }
}

export async function invitePlayerToTeam(input: z.infer<typeof invitePlayerSchema>) {
  const parsed = invitePlayerSchema.safeParse(input)
  if (!parsed.success) return { data: null, error: 'Invalid input' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)

  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { data: null, error: 'Not authenticated' }

  // Verify requester is captain
  const { data: member } = await supabase
    .from('team_members')
    .select('role')
    .eq('team_id', parsed.data.teamId)
    .eq('user_id', user.id)
    .single()

  if (!member || member.role !== 'captain') return { data: null, error: 'Only captains can invite players' }

  // Check if user already exists in org
  const { data: existingProfile } = await supabase
    .from('profiles')
    .select('id')
    .eq('email', parsed.data.email)
    .single()

  const { error } = await supabase.from('team_members').insert({
    organization_id: org.id,
    team_id: parsed.data.teamId,
    user_id: existingProfile?.id ?? null,
    invited_email: parsed.data.email,
    role: 'player',
    status: existingProfile ? 'active' : 'invited',
  })

  if (error) return { data: null, error: error.message }

  revalidatePath(`/teams/${parsed.data.teamId}`)
  return { data: null, error: null }
}

// ─── Admin: update team details ───────────────────────────────────────────────

const updateTeamSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  color: teamColor.nullable().optional(),
  logo_url: z.string().max(600).nullable().optional(),
})

export async function updateTeam(
  teamId: string,
  leagueId: string,
  updates: { name?: string; color?: string | null; logo_url?: string | null }
) {
  const { error: authError, org } = await requireCaptainOrCoach(teamId)
  if (authError) return { error: authError }

  // The object used to go into .update() as sent, so a captain could set any
  // column (league_id, team_code, status…). Parse it — zod drops unknown keys —
  // and write only the keys that were sent.
  const parsed = updateTeamSchema.safeParse(updates)
  if (!parsed.success) return { error: 'Enter a team name and pick a colour from the palette.' }

  const db = createServiceRoleClient()
  const { data: current } = await db.from('teams').select('logo_url').eq('id', teamId).eq('organization_id', org.id).maybeSingle()
  if (!current) return { error: 'Team not found' }

  // A logo is this team's own upload (uploadTeamLogo), the one it already has, or none.
  const ownLogoPrefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/team-logos/${org.id}/${teamId}/`
  const logo = parsed.data.logo_url
  if (logo != null && logo !== current.logo_url && !logo.startsWith(ownLogoPrefix)) {
    return { error: 'Upload the logo here rather than linking to one.' }
  }

  const write: { name?: string; color?: string | null; logo_url?: string | null } = {}
  if (parsed.data.name !== undefined) write.name = parsed.data.name
  if (parsed.data.color !== undefined) write.color = parsed.data.color
  if (parsed.data.logo_url !== undefined) write.logo_url = parsed.data.logo_url
  if (Object.keys(write).length === 0) return { error: null }

  const { error } = await db
    .from('teams')
    .update(write)
    .eq('id', teamId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${leagueId}/teams`)
  revalidatePath(`/teams/${teamId}`)
  return { error: null }
}

// ─── Admin: upload team logo ──────────────────────────────────────────────────

export async function uploadTeamLogo(teamId: string, formData: FormData) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  // Admins only (the only caller is the admin edit-team form) — this had no
  // check at all, so anyone could replace or delete any team's logo.
  const auth = await assertEventAdmin(org, { team: teamId })
  if (auth.error) return { url: null, error: auth.error }
  const db = createServiceRoleClient()
  const { data: ownTeam } = await db.from('teams').select('id').eq('id', teamId).eq('organization_id', org.id).maybeSingle()
  if (!ownTeam) return { url: null, error: 'Team not found' }

  const file = formData.get('file') as File | null
  if (!file || file.size === 0) return { url: null, error: 'No file provided' }
  if (file.size > 5 * 1024 * 1024) return { url: null, error: 'File must be under 5 MB' }

  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'].includes(file.type)) {
    return { url: null, error: 'File must be JPEG, PNG, GIF, WebP, or SVG' }
  }

  const bytes = await file.arrayBuffer()
  let converted: Awaited<ReturnType<typeof convertToWebP>> = null
  try {
    converted = await convertToWebP(bytes, file.type, { maxWidth: 800, maxHeight: 800 })
  } catch (err) {
    console.error('[uploadTeamLogo] convertToWebP failed, falling back to original:', err)
  }
  // An SVG can carry script — only ever store it rasterised.
  if (!converted && file.type === 'image/svg+xml') {
    return { url: null, error: 'Could not process that SVG — please upload a PNG or JPEG.' }
  }
  const uploadBytes = converted?.buffer ?? Buffer.from(bytes)
  const uploadType = converted?.contentType ?? file.type
  // Extension from the vetted MIME type, never the client's filename.
  const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
  const ext = converted ? 'webp' : (EXT[file.type] ?? 'png')
  const path = `${org.id}/${teamId}/logo.${ext}`

  // Delete any existing team logo files before uploading (extension may differ)
  const { data: existing } = await db.storage.from('team-logos').list(`${org.id}/${teamId}`)
  if (existing && existing.length > 0) {
    const toRemove = existing.map((f) => `${org.id}/${teamId}/${f.name}`)
    await db.storage.from('team-logos').remove(toRemove)
  }

  const { error: uploadError } = await db.storage
    .from('team-logos')
    .upload(path, uploadBytes, { contentType: uploadType, upsert: true })

  if (uploadError) return { url: null, error: uploadError.message }

  const { data: { publicUrl } } = db.storage.from('team-logos').getPublicUrl(path)
  return { url: `${publicUrl}?t=${Date.now()}`, error: null }
}

// ─── Captain / coach: manage roster ──────────────────────────────────────────

const TEAM_ROLES = ['captain', 'coach', 'player', 'sub'] as const
type TeamRole = (typeof TEAM_ROLES)[number]

async function requireCaptainOrCoach(teamId: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' as const, user: null as never, org: null as never, db: null as never }

  const db = createServiceRoleClient()

  // Allow team captain/coach OR org/league admin
  const [{ data: teamMember }, { data: orgMember }] = await Promise.all([
    db.from('team_members').select('role').eq('team_id', teamId).eq('user_id', user.id)
      .eq('organization_id', org.id).eq('status', 'active').single(),
    db.from('org_members').select('role').eq('organization_id', org.id).eq('user_id', user.id).eq('status', 'active').single(),
  ])

  const isTeamManager = teamMember && ['captain', 'coach'].includes(teamMember.role)
  const isOrgAdmin = !!orgMember && await isEventAdmin(org, { team: teamId })
  if (!isTeamManager && !isOrgAdmin) {
    return { error: 'Not authorized' as const, user: null as never, org: null as never, db: null as never }
  }
  return { error: null as null, user, org, db }
}

export async function captainSetMemberRole(memberId: string, teamId: string, role: TeamRole) {
  if (!TEAM_ROLES.includes(role)) return { error: 'Unknown role' }
  const { error, org, db } = await requireCaptainOrCoach(teamId)
  if (error) return { error }


  const { error: e } = await db
    .from('team_members')
    .update({ role })
    .eq('id', memberId)
    .eq('team_id', teamId)
    .eq('organization_id', org.id)

  if (e) return { error: e.message }

  revalidatePath(`/teams/${teamId}`)
  return { error: null }
}

export async function captainRemoveTeamMember(memberId: string, teamId: string) {
  const { error, org, db } = await requireCaptainOrCoach(teamId)
  if (error) return { error }

  const { error: e } = await db
    .from('team_members')
    .delete()
    .eq('id', memberId)
    .eq('team_id', teamId)
    .eq('organization_id', org.id)

  if (e) return { error: e.message }

  revalidatePath(`/teams/${teamId}`)
  return { error: null }
}

const captainAddSchema = z.object({
  teamId: z.string().uuid(),
  email: z.string().email(),
  role: z.enum(['captain', 'coach', 'player', 'sub']).default('player'),
})

export async function captainAddPlayerByEmail(input: z.infer<typeof captainAddSchema>) {
  const parsed = captainAddSchema.safeParse(input)
  if (!parsed.success) return { error: 'Invalid input', invite: null }

  // Delegate to the invite flow — player must accept before being added
  const { sendTeamInvite } = await import('@/actions/invitations')
  const result = await sendTeamInvite({
    teamId: parsed.data.teamId,
    email: parsed.data.email,
    role: parsed.data.role,
  })

  return { error: result.error, invite: result.invite ?? null }
}

// ─── Send roster reminder to an active team member ───────────────────────────

export async function sendRosterReminder(
  teamId: string,
  memberId: string,
  message?: string,
) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  // Verify caller is captain/coach or org admin
  const [{ data: teamMember }, { data: orgMember }] = await Promise.all([
    db.from('team_members').select('role')
      .eq('team_id', teamId)
      .eq('user_id', user.id)
      .eq('organization_id', org.id)
      .eq('status', 'active')
      .single(),
    db.from('org_members').select('role')
      .eq('organization_id', org.id)
      .eq('user_id', user.id).eq('status', 'active')
      .single(),
  ])

  const isTeamManager = teamMember && ['captain', 'coach'].includes(teamMember.role)
  const isOrgAdmin = !!orgMember && await isEventAdmin(org, { team: teamId })
  if (!isTeamManager && !isOrgAdmin) return { error: 'Not authorized' }

  // Get the target member
  const { data: targetMember } = await db.from('team_members')
    .select('user_id')
    .eq('id', memberId)
    .eq('team_id', teamId)
    .eq('organization_id', org.id)
    .single()

  if (!targetMember?.user_id) return { error: 'Member not found' }

  // Get profiles and team info
  const [{ data: targetProfile }, { data: senderProfile }, { data: team }] = await Promise.all([
    db.from('profiles').select('full_name, email').eq('id', targetMember.user_id).single(),
    db.from('profiles').select('full_name').eq('id', user.id).single(),
    db.from('teams').select('name').eq('id', teamId).single(),
  ])

  if (!targetProfile?.email) return { error: 'Member has no email address' }

  const host = headersList.get('host') ?? ''
  const proto = headersList.get('x-forwarded-proto') ?? 'http'
  const teamUrl = `${proto}://${host}/teams/${teamId}`

  const senderName = senderProfile?.full_name ?? 'Your team manager'
  const recipientName = targetProfile.full_name ?? targetProfile.email
  const teamName = team?.name ?? 'your team'

  // In-app notification
  await createNotifications({
    organization_id: org.id,
    user_id: targetMember.user_id,
    type: 'admin_message',
    title: `Reminder from ${senderName}`,
    body: message || `Please complete your registration and waiver for ${teamName}.`,
    data: { team_id: teamId },
  })

  // Email
  await sendEmail({
    to: targetProfile.email,
    subject: `Reminder: Action needed for ${teamName}`,
    html: buildRosterReminderEmail({
      recipientName,
      teamName,
      orgName: org.name,
      senderName,
      message,
      teamUrl,
    }),
  })

  return { error: null }
}
