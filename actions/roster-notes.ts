'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { sendTeamInvite } from '@/actions/invitations'
import { likePattern, maskEmail, pickPastPlayers, type PastPlayer } from '@/lib/past-players'
import { z } from 'zod'
import { isEventAdmin } from '@/lib/event-access'

export type RosterNote = {
  id: string
  name: string
  /**
   * The address invites go to. For an entry linked to a player's account
   * (picked from the type-ahead) a captain gets it masked ("s•••@gmail.com");
   * admins see it in full. Invites always read the real one server-side.
   */
  email: string | null
  note: string | null
  invite_role: 'player' | 'sub' | 'captain' | 'coach'
  created_at: string
  /** Picked from players who registered before (migration 213). */
  linked?: boolean
  /** That player's account, when linked. */
  userId?: string | null
}

type Db = ReturnType<typeof createServiceRoleClient>
type NoteRow = { id: string; name: string; email: string | null; note: string | null; invite_role: RosterNote['invite_role']; created_at: string; user_id: string | null }
const NOTE_COLUMNS = 'id, name, email, note, invite_role, created_at, user_id'

function toNote(row: NoteRow, isAdmin: boolean): RosterNote {
  const linked = !!row.user_id
  return {
    id: row.id, name: row.name, note: row.note, invite_role: row.invite_role, created_at: row.created_at,
    email: linked && !isAdmin ? maskEmail(row.email) : row.email,
    linked,
    userId: row.user_id,
  }
}

// ─── Auth helper ─────────────────────────────────────────────────────────────

async function assertCanManage(teamId: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated', org: null, user: null, isAdmin: false }

  const db = createServiceRoleClient()

  // The team must be this org's (an admin of one org can't touch another's).
  const [{ data: team }, { data: orgMember }, { data: membership }] = await Promise.all([
    db.from('teams').select('id').eq('id', teamId).eq('organization_id', org.id).maybeSingle(),
    db.from('org_members')
      .select('role')
      .eq('organization_id', org.id)
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle(),
    db.from('team_members')
      .select('role')
      .eq('team_id', teamId)
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle(),
  ])
  if (!team) return { error: 'Team not found', org: null, user: null, isAdmin: false }

  // Is org admin / league admin?
  if (orgMember && await isEventAdmin(org, { team: teamId })) {
    return { error: null, org, user, isAdmin: true }
  }

  // Is captain / coach of this team?
  if (membership && ['captain', 'coach'].includes(membership.role)) {
    return { error: null, org, user, isAdmin: false }
  }

  return { error: 'Not authorised', org: null, user: null, isAdmin: false }
}

/** The account email of a player who has registered for one of this org's events, or null. */
async function pastPlayerEmail(db: Db, orgId: string, userId: string): Promise<{ email: string | null } | null> {
  const [{ data: reg }, { data: profile }] = await Promise.all([
    db.from('registrations').select('id').eq('organization_id', orgId).eq('user_id', userId).limit(1),
    db.from('profiles').select('email').eq('id', userId).maybeSingle(),
  ])
  if (!reg || reg.length === 0 || !profile) return null
  return { email: profile.email ?? null }
}

// ─── Fetch ────────────────────────────────────────────────────────────────────

export async function getRosterNotes(teamId: string): Promise<RosterNote[]> {
  const { error, org, isAdmin } = await assertCanManage(teamId)
  if (error || !org) return []

  const db = createServiceRoleClient()
  const { data } = await db
    .from('roster_notes')
    .select(NOTE_COLUMNS)
    .eq('team_id', teamId)
    .eq('organization_id', org.id)
    .order('created_at', { ascending: true })

  return ((data ?? []) as NoteRow[]).map((r) => toNote(r, isAdmin))
}

// ─── Type-ahead ───────────────────────────────────────────────────────────────

/**
 * Players who registered for any of this org's events, by name — for the
 * roster plan's type-ahead. Names and their latest event only; never an email.
 * Leaves out the team's current players and anyone already on the plan.
 */
export async function searchPastPlayers(teamId: string, query: string): Promise<{ players: PastPlayer[]; error: string | null }> {
  const q = (query ?? '').trim()
  if (q.length < 2 || q.length > 80) return { players: [], error: null }

  const { error, org } = await assertCanManage(teamId)
  if (error || !org) return { players: [], error: error ?? 'Not authorised' }

  const db = createServiceRoleClient()
  const [{ data: rows }, { data: members }, { data: planned }] = await Promise.all([
    db.from('registrations')
      .select('user_id, created_at, profiles!registrations_user_id_fkey!inner(full_name), leagues!registrations_league_id_fkey(name)')
      .eq('organization_id', org.id)
      .not('user_id', 'is', null)
      .ilike('profiles.full_name', likePattern(q))
      .order('created_at', { ascending: false })
      .limit(300),
    db.from('team_members').select('user_id').eq('team_id', teamId).in('status', ['active', 'pending']),
    db.from('roster_notes').select('user_id').eq('team_id', teamId).eq('organization_id', org.id).not('user_id', 'is', null),
  ])

  const exclude = new Set<string>()
  for (const m of members ?? []) if (m.user_id) exclude.add(m.user_id)
  for (const n of planned ?? []) if (n.user_id) exclude.add(n.user_id)

  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
  const players = pickPastPlayers((rows ?? []).map((r) => ({
    user_id: r.user_id,
    created_at: r.created_at ?? '',
    name: one(r.profiles as { full_name: string | null } | { full_name: string | null }[] | null)?.full_name ?? null,
    eventName: one(r.leagues as { name: string } | { name: string }[] | null)?.name ?? null,
  })), exclude, 8, q)
  return { players, error: null }
}

// ─── Add ──────────────────────────────────────────────────────────────────────

const addSchema = z.object({
  teamId: z.string().uuid(),
  name: z.string().min(1).max(120),
  email: z.string().email().optional().or(z.literal('')),
  note: z.string().max(500).optional(),
  invite_role: z.enum(['player', 'sub', 'captain', 'coach']).default('player'),
  /** A player picked from the type-ahead: their account email is used. */
  userId: z.string().uuid().optional(),
})

export async function addRosterNote(input: {
  teamId: string
  name: string
  email?: string
  note?: string
  invite_role?: 'player' | 'sub' | 'captain' | 'coach'
  userId?: string
}): Promise<{ error: string | null; data: RosterNote | null }> {
  const parsed = addSchema.safeParse(input)
  if (!parsed.success) return { error: 'Invalid input', data: null }

  const { error, org, user, isAdmin } = await assertCanManage(parsed.data.teamId)
  if (error || !org || !user) return { error: error ?? 'Not authorised', data: null }

  // Enforce cap of 50 notes per team
  const db = createServiceRoleClient()
  const { count } = await db
    .from('roster_notes')
    .select('*', { count: 'exact', head: true })
    .eq('team_id', parsed.data.teamId)
    .eq('organization_id', org.id)

  if ((count ?? 0) >= 50) return { error: 'Maximum of 50 planning entries per team', data: null }

  let email = parsed.data.email?.trim() || null
  let userId: string | null = null
  if (parsed.data.userId) {
    const past = await pastPlayerEmail(db, org.id, parsed.data.userId)
    if (!past) return { error: 'That player hasn’t registered here before', data: null }
    userId = parsed.data.userId
    email = past.email
  }

  const { data, error: insertError } = await db
    .from('roster_notes')
    .insert({
      organization_id: org.id,
      team_id: parsed.data.teamId,
      name: parsed.data.name.trim(),
      email,
      note: parsed.data.note?.trim() || null,
      invite_role: parsed.data.invite_role,
      created_by: user.id,
      user_id: userId,
    })
    .select(NOTE_COLUMNS)
    .single()

  if (insertError || !data) return { error: insertError?.message ?? 'Could not save', data: null }

  revalidatePath(`/teams/${parsed.data.teamId}`)
  return { error: null, data: toNote(data as NoteRow, isAdmin) }
}

// ─── Update ───────────────────────────────────────────────────────────────────

const updateSchema = z.object({
  id: z.string().uuid(),
  teamId: z.string().uuid(),
  name: z.string().min(1).max(120),
  email: z.string().email().optional().or(z.literal('')),
  note: z.string().max(500).optional(),
  invite_role: z.enum(['player', 'sub', 'captain', 'coach']).optional(),
  /**
   * A uuid links the entry to that past player (their email is used); null
   * unlinks it (the typed email is used). Left out: a linked entry keeps its
   * link and email, whatever `email` says (a captain only ever has the masked one).
   */
  userId: z.string().uuid().nullable().optional(),
})

export async function updateRosterNote(input: {
  id: string
  teamId: string
  name: string
  email?: string
  note?: string
  invite_role?: 'player' | 'sub' | 'captain' | 'coach'
  userId?: string | null
}): Promise<{ error: string | null; data?: RosterNote }> {
  const parsed = updateSchema.safeParse(input)
  if (!parsed.success) return { error: 'Invalid input' }

  const { error, org, isAdmin } = await assertCanManage(parsed.data.teamId)
  if (error || !org) return { error: error ?? 'Not authorised' }

  const db = createServiceRoleClient()
  const { data: existing } = await db.from('roster_notes')
    .select('user_id')
    .eq('id', parsed.data.id).eq('team_id', parsed.data.teamId).eq('organization_id', org.id)
    .maybeSingle()
  if (!existing) return { error: 'Entry not found' }

  const patch: { name: string; note: string | null; invite_role?: RosterNote['invite_role']; email?: string | null; user_id?: string | null } = {
    name: parsed.data.name.trim(),
    note: parsed.data.note?.trim() || null,
    ...(parsed.data.invite_role ? { invite_role: parsed.data.invite_role } : {}),
  }
  if (parsed.data.userId) {
    if (parsed.data.userId !== existing.user_id) {
      const past = await pastPlayerEmail(db, org.id, parsed.data.userId)
      if (!past) return { error: 'That player hasn’t registered here before' }
      patch.user_id = parsed.data.userId
      patch.email = past.email
    }
  } else if (parsed.data.userId === null || !existing.user_id) {
    patch.user_id = null
    patch.email = parsed.data.email?.trim() || null
  }

  const { data, error: updateError } = await db
    .from('roster_notes')
    .update(patch)
    .eq('id', parsed.data.id)
    .eq('team_id', parsed.data.teamId)
    .eq('organization_id', org.id)
    .select(NOTE_COLUMNS)
    .single()

  if (updateError || !data) return { error: updateError?.message ?? 'Could not save' }

  revalidatePath(`/teams/${parsed.data.teamId}`)
  return { error: null, data: toNote(data as NoteRow, isAdmin) }
}

// ─── Invite ───────────────────────────────────────────────────────────────────

/**
 * Send a team invite to a planning entry. The address is read here, never
 * from the browser: a captain only holds a linked player's masked email.
 */
export async function inviteRosterNote(input: {
  noteId: string
  teamId: string
  role: 'player' | 'sub' | 'captain' | 'coach'
}): Promise<{ error: string | null }> {
  const parsed = z.object({
    noteId: z.string().uuid(),
    teamId: z.string().uuid(),
    role: z.enum(['player', 'sub', 'captain', 'coach']),
  }).safeParse(input)
  if (!parsed.success) return { error: 'Invalid input' }

  const { error, org, isAdmin } = await assertCanManage(parsed.data.teamId)
  if (error || !org) return { error: error ?? 'Not authorised' }

  const db = createServiceRoleClient()
  const { data: note } = await db.from('roster_notes')
    .select('email, user_id')
    .eq('id', parsed.data.noteId).eq('team_id', parsed.data.teamId).eq('organization_id', org.id)
    .maybeSingle()
  if (!note) return { error: 'Entry not found' }
  if (!note.email) return { error: 'Add an email first' }

  const result = await sendTeamInvite({ teamId: parsed.data.teamId, email: note.email, role: parsed.data.role })
  // Some refusals name the address ("x@y.com is already on this team").
  const masked = !isAdmin && note.user_id ? maskEmail(note.email) ?? '' : null
  const message = result.error && masked ? result.error.split(note.email).join(masked) : result.error
  return { error: message ?? null }
}

// ─── Delete ───────────────────────────────────────────────────────────────────

export async function deleteRosterNote(noteId: string, teamId: string): Promise<{ error: string | null }> {
  if (!noteId || !teamId) return { error: 'Invalid input' }

  const { error, org } = await assertCanManage(teamId)
  if (error || !org) return { error: error ?? 'Not authorised' }

  const db = createServiceRoleClient()
  const { error: deleteError } = await db
    .from('roster_notes')
    .delete()
    .eq('id', noteId)
    .eq('team_id', teamId)
    .eq('organization_id', org.id)

  if (deleteError) return { error: deleteError.message }

  revalidatePath(`/teams/${teamId}`)
  return { error: null }
}
