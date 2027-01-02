import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { OrgNav } from '@/components/layout/org-nav'
import { Footer } from '@/components/layout/footer'
import { DashboardClient } from '@/components/dashboard/dashboard-client'
import { sortStandings, isVolleyballSport, computePts, accumulateGameResult, emptyTeamStat, hasStandingPosition, type TeamStatTotals, type PtsMethod, type VolleyballMode, countsForStandings } from '@/lib/standings'
import { fetchPlayerPlayoffGameRows } from '@/lib/playoff-games'
import { rsvpTargetId } from '@/lib/rsvp-target'
import { getPlayerMedals } from '@/lib/medal-queries'
import { getPlayerCareer } from '@/lib/career'
import { loadAttendanceStreak } from '@/lib/attendance-streak-load'
import { weekOf } from '@/lib/attendance-streak'
import { isBirthdayOn, localDateIn } from '@/lib/birthday'
import type { BioCardData } from '@/components/bios/player-bio-card'
import { cardGaps } from '@/lib/player-card-gaps'
import type {
  DashboardTeam,
  PendingAction,
  RecentResult,
  NextItem,
  NextGameItem,
  NextSessionItem,
  CallOffItem,
  SeasonStart,
} from '@/components/dashboard/dashboard-client'
import { jerseyTodos } from '@/lib/jersey-team-status'
import { seasonStartLine } from '@/lib/season-start'
import { nextSessionPerEvent } from '@/lib/next-sessions'
import { redirectToLogin } from '@/lib/auth'
import { getOrgBrandingCached } from '@/lib/org-cache'
import { getMyScorekeeperEvents } from '@/lib/scorekeeper-events'
import { canAccess } from '@/lib/features'
import type { Metadata } from 'next'
import { formatDollars } from '@/lib/money'
import { kudosOpen } from '@/lib/kudos'

export const metadata: Metadata = { title: 'Home' }

export default async function DashboardPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return redirectToLogin()

  const now = new Date().toISOString()
  const pastBound = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString()
  // Sessions: look up to 14 days in the past (to include recent ones)

  // Identity (trophy case + card) needs only the user — start it now so it runs
  // alongside everything below, await it where it's rendered. The .catch only
  // marks it handled (an early exit can't leave an unhandled rejection);
  // awaiting it still throws.
  const identityPromise = Promise.all([
    getPlayerMedals(db, org.id, user.id),
    db.from('player_bios')
      .select('hero_photo_url, jersey_number, position, hometown, years_playing, tagline, hidden_by_admin, show_on_displays')
      .eq('organization_id', org.id).eq('user_id', user.id).maybeSingle(),
    getPlayerCareer(db, org.id, user.id),
    // Milestones already celebrated (any device). null = couldn't read: the
    // strip falls back to what this device remembers.
    db.from('player_milestones_seen').select('milestone_id')
      .eq('organization_id', org.id).eq('user_id', user.id)
      .then(({ data, error }) => (error ? null : (data ?? []).map((r) => r.milestone_id as string))),
  ])
  identityPromise.catch(() => {})
  const scorekeepingPromise = getMyScorekeeperEvents(org.id, user.id)
  scorekeepingPromise.catch(() => {})
  // Attendance streak: needs the org timezone, which comes from branding (cached).
  const streakPromise = getOrgBrandingCached(org.id)
    .then((b) => loadAttendanceStreak(db, org.id, user.id, b?.timezone ?? 'America/Toronto'))
  streakPromise.catch(() => {})

  // ── Base queries (always run) ─────────────────────────────────────────────
  const [
    { data: profileRow },
    branding,
    { data: memberships },
    { data: sessionRegRows },
    { data: dropInRegRows },
    { data: seasonPassRegs },
  ] = await Promise.all([
    db.from('profiles').select('full_name, avatar_url, birthday_month, birthday_day').eq('id', user.id).single(),

    getOrgBrandingCached(org.id),
    // Active team memberships

    db.from('team_members').select(`
      id, role,
      team:teams!team_members_team_id_fkey(
        id, name, color, logo_url,
        league:leagues!teams_league_id_fkey(id, name, slug, status, sport, season_start_date, standings_pts_method, volleyball_standings_mode)
      )
    `)
      .eq('organization_id', org.id)
      .eq('user_id', user.id)
      .eq('status', 'active'),

    // Session path 1: explicit session registrations

    db.from('session_registrations').select(`
      id, session_id, status,
      session:event_sessions!session_registrations_session_id_fkey(
        id, scheduled_at, status, duration_minutes, location_override,
        league:leagues!event_sessions_league_id_fkey(id, name, slug, event_type, sport, logo_url)
      )
    `)
      .eq('user_id', user.id)
      .eq('organization_id', org.id)
      .eq('status', 'registered'),

    // Session path 2: drop-in registrations with a session_id

    db.from('registrations').select(`
      id, session_id,
      session:event_sessions!registrations_session_id_fkey(
        id, scheduled_at, status, duration_minutes, location_override,
        league:leagues!event_sessions_league_id_fkey(id, name, slug, event_type, sport, logo_url)
      )
    `)
      .eq('user_id', user.id)
      .eq('organization_id', org.id)
      .not('session_id', 'is', null)
      // Active only. Pending means the sign-up was never finished (an
      // abandoned card checkout, or a flow closed before Done). E-transfer
      // sign-ups are activated on Done, so they are active and still show.
      // Same rule as the event page.
      .eq('status', 'active'),

    // Session path 3: season-pass registrations (league-level, not session-level)

    db.from('registrations').select('league_id, league:leagues!registrations_league_id_fkey(id, name, slug, status, season_start_date)')
      .eq('user_id', user.id)
      .eq('organization_id', org.id)
      .is('session_id', null)
      .eq('status', 'active')
      .or('registration_type.eq.season,registration_type.is.null'),
  ])

  const timezone = (branding as { timezone?: string } | null)?.timezone ?? 'America/Toronto'
  const birthdayToday = isBirthdayOn(profileRow?.birthday_month, profileRow?.birthday_day, localDateIn(timezone))
  const firstName = profileRow?.full_name?.split(' ')[0] ?? 'there'
  const logoUrl = (branding as { logo_url?: string } | null)?.logo_url ?? null

  // ── Season-pass: each event's next open session ──────────────────────────
  // A season pass covers every session of its event, so only the next one per
  // event matters here. One query per event rather than one shared list: the
  // old shared list was capped at 30 rows across ALL of a player's events, so
  // an event that runs often could push another event's next session off it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const seasonLeagueIds = [...new Set(((seasonPassRegs ?? []) as any[]).map((r) => r.league_id as string).filter(Boolean))]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const seasonSessionRows: any[] = (await Promise.all(
    seasonLeagueIds.map((leagueId) =>
      db.from('event_sessions').select(`
        id, scheduled_at, status, duration_minutes, location_override,
        league:leagues!event_sessions_league_id_fkey(id, name, slug, event_type, sport, logo_url)
      `)
        .eq('league_id', leagueId)
        .eq('organization_id', org.id)
        .eq('status', 'open')
        .gt('scheduled_at', now)
        .order('scheduled_at', { ascending: true })
        .limit(1)
        .then(({ data }) => data ?? [])
    )
  )).flat()

  // ── Collect + deduplicate all sessions ───────────────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function extractSession(row: any): any | null {
    const s = Array.isArray(row.session) ? row.session[0] : row.session
    if (!s?.scheduled_at) return null
    const league = Array.isArray(s.league) ? s.league[0] : s.league
    if (!league) return null
    return { ...s, league }
  }


  // One session per event, soonest first — see lib/next-sessions. Drops
  // cancelled sessions, past ones, and duplicates across the three sources.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const upcomingSessions: any[] = nextSessionPerEvent(
    [
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...((sessionRegRows ?? []) as any[]).map(extractSession),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...((dropInRegRows ?? []) as any[]).map(extractSession),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...seasonSessionRows.map((r: any) => ({ ...r, league: Array.isArray(r.league) ? r.league[0] : r.league })),
    ],
    now,
  )

  // ── Resolve active team memberships ──────────────────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeTeams = ((memberships ?? []) as any[])
    .map((m) => {
      const team = Array.isArray(m.team) ? m.team[0] : m.team
      const league = team ? (Array.isArray(team.league) ? team.league[0] : team.league) : null
      return { membershipId: m.id, role: m.role as string, team, league }
    })
    .filter((m) => m.team && m.league && ['active', 'registration_open'].includes(m.league.status ?? ''))

  // ── Seasons about to start ────────────────────────────────────────────────
  // Before the schedule is posted there's no game to show, which is when a
  // player most wants to know it's coming. From teams and from registrations
  // (a player may not have a team yet); dropped once a game or session exists.
  const seasonStartsExcept = (scheduled: Set<string>): SeasonStart[] => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(now))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const regLeagues = ((seasonPassRegs ?? []) as any[]).map((r) => (Array.isArray(r.league) ? r.league[0] : r.league))
    const byId = new Map<string, SeasonStart & { date: string }>()
    for (const l of [...activeTeams.map((m) => m.league), ...regLeagues]) {
      if (!l || scheduled.has(l.id) || !['active', 'registration_open'].includes(l.status ?? '')) continue
      const line = seasonStartLine(l.season_start_date, today)
      if (line) byId.set(l.id, { name: l.name, slug: l.slug, line, date: l.season_start_date })
    }
    return [...byId.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).map(({ name, slug, line }) => ({ name, slug, line }))
  }
  const sessionLeagueIds = upcomingSessions.map((x) => x.league?.id as string)
  const jerseyTodosPromise = jerseyTodos({ db, orgId: org.id, userId: user.id, timezone }, activeTeams.map((m) => ({
    teamId: m.team.id, teamName: m.team.name, leagueId: m.league.id, isManager: m.role === 'captain' || m.role === 'coach',
  })))

  // ── Identity: trophy case + card — rendered in BOTH paths. A player with
  // nothing scheduled still has a career; the off-season dashboard keeps it.
  const [myMedals, { data: myBioRow }, myCareer, milestonesSeen] = await identityPromise
  const scorekeeping = (await scorekeepingPromise)
    .filter((e) => e.leagueStatus !== 'completed')
    .map((e) => e.leagueName)
  const shelfCounts = myMedals.reduce(
    (acc, m) => { acc[m.placement] = (acc[m.placement] ?? 0) + 1; return acc },
    {} as Record<string, number>
  )
  const myShelf = (['gold', 'silver', 'bronze', 'tier_champion'] as const)
    .map((k) => ({ k, n: shelfCounts[k] ?? 0 }))
    .filter(({ n }) => n > 0)
    .map(({ k, n }) => ({ gold: '🥇', silver: '🥈', bronze: '🥉', tier_champion: '🏆' }[k].repeat(Math.min(n, 3)) + (n > 3 ? `×${n}` : '')))
    .join(' ') || null
  const myCardBio: BioCardData = {
    name: profileRow?.full_name ?? 'Player',
    photoUrl: myBioRow?.hero_photo_url ?? (profileRow as { avatar_url?: string | null } | null)?.avatar_url ?? null,
    position: myBioRow?.position ?? null,
    jerseyNumber: myBioRow?.jersey_number ?? null,
    hometown: myBioRow?.hometown ?? null,
    yearsPlaying: myBioRow?.years_playing ?? null,
    tagline: myBioRow?.tagline ?? null,
    medalShelf: myShelf,
  }
  // What the card still needs (number, position, photo). An admin-hidden bio
  // isn't nudged: the player can't put it back on show.
  const hasCardBio = !!myBioRow
  // A finished card that's switched off gets a one-tap "show it?" prompt
  // (people fill in the card and miss the switch). Admin-hidden: never.
  const askToShowCard = !!myBioRow && !myBioRow.hidden_by_admin && !(myBioRow as { show_on_displays?: boolean }).show_on_displays
  const myCardGaps = myBioRow?.hidden_by_admin ? [] : cardGaps(myCardBio)

  // ── If no active teams and no sessions, render the off-season dashboard ───
  if (activeTeams.length === 0 && upcomingSessions.length === 0) {
    return (
      <div className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--brand-bg)' }}>
        <OrgNav org={org} logoUrl={logoUrl} />
        <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        <DashboardClient
          firstName={firstName}
          orgName={org.name}
          medals={myMedals}
          myCardBio={myCardBio}
          myCareer={myCareer}
          milestonesSeen={milestonesSeen}
          myCardHref={`/players/${user.id}/card`}
          hasCardBio={hasCardBio}
          askToShowCard={askToShowCard}
          myCardGaps={myCardGaps}
          timezone={timezone}
          scorekeeping={scorekeeping}
          streak={await streakPromise}
          birthdayToday={birthdayToday}
          nextItem={null}
          seasonStarts={seasonStartsExcept(new Set(sessionLeagueIds))}
          sameDayGames={[]}
          teams={[]}
          pendingActions={[]}
          logoUrl={logoUrl}
          showShop={await canAccess(org.id, 'merchandise_shop')}
        />
        </main>
        <Footer org={org} />
      </div>
    )
  }

  // ── Game queries (only if user has active teams) ──────────────────────────
  const teamIds = activeTeams.map((m) => m.team.id as string)
  const leagueIds = [...new Set(activeTeams.map((m) => m.league.id as string))]
  const teamIdList = teamIds.join(',')
  const teamIdSet = new Set(teamIds)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let upcomingGames: any[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let callOffRows: any[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let recentGamesRaw: any[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let allLeagueResults: any[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let leagueTeams: any[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pendingRegs: any[] = []
  let waiverSig: { id: string } | null = null
  let orgHasActiveWaiver = false
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pendingOfflinePayments: any[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pendingTeamPayments: any[] = []
  const managerTeamIds = activeTeams
    .filter((m) => m.role === 'captain' || m.role === 'coach')
    .map((m) => m.team.id as string)

  if (activeTeams.length > 0) {
    const [
      { data: ug },
      { data: rg },
      { data: alr },
      { data: lt },
      playoffRows,
      { data: pr },
      { data: ws },
      { data: aw },
      { data: pp },
      { data: tpp },
    ] = await Promise.all([
      // Upcoming games for any of user's teams. From 2h ago, so tonight's game
      // stays the hero while it's being played (it vanished at start time);
      // cancelled/postponed included so a call-off is announced, not silently
      // replaced by next week's game.

      db.from('games').select(`
        id, scheduled_at, court, week_number, status, cancellation_reason, home_team_id, away_team_id, league_id, is_exhibition,
        home_team:teams!games_home_team_id_fkey(id, name, color, logo_url),
        away_team:teams!games_away_team_id_fkey(id, name, color, logo_url),
        league:leagues!games_league_id_fkey(name, slug),
        game_results(status)
      `)
        .eq('organization_id', org.id)
        .in('status', ['scheduled', 'cancelled', 'postponed'])
        .gte('scheduled_at', new Date(Date.parse(now) - 2 * 60 * 60 * 1000).toISOString())
        .or(`home_team_id.in.(${teamIdList}),away_team_id.in.(${teamIdList})`)
        .order('scheduled_at', { ascending: true })
        .limit(30),

      // Recent past games with scores

      db.from('games').select(`
        id, scheduled_at, status, home_team_id, away_team_id, is_exhibition,
        home_team:teams!games_home_team_id_fkey(id, name),
        away_team:teams!games_away_team_id_fkey(id, name),
        game_results(home_score, away_score, status)
      `)
        .eq('organization_id', org.id)
        .gte('scheduled_at', pastBound)
        .lt('scheduled_at', now)
        .or(`home_team_id.in.(${teamIdList}),away_team_id.in.(${teamIdList})`)
        .order('scheduled_at', { ascending: false })
        .limit(20),

      // All confirmed results in these leagues (for standings computation)
      // pool_id included so we can exclude pool games from regular-season standings
      // sets + forfeit fields included so accumulateGameResult can mirror the standings tab

      db.from('games').select(`
        id, home_team_id, away_team_id, league_id, status, pool_id, is_exhibition,
        game_results(home_score, away_score, status, sets, is_forfeit, forfeit_team_id)
      `)
        .eq('organization_id', org.id)
        .eq('status', 'completed')
        .in('league_id', leagueIds),

      // Active teams in these leagues (for standings + denominator)
      // status='active' matches the standings page filter — inactive/dropped teams are excluded
      leagueIds.length > 0
        ? db.from('teams').select('id, league_id').in('league_id', leagueIds).eq('status', 'active')
        : Promise.resolve({ data: [] }),

      // The player's upcoming published playoff matches (read-only bracket
      // games) — merged with regular games for Next / same-day below.
      fetchPlayerPlayoffGameRows(db, org.id, leagueIds, teamIds),

      // Pending registrations for active leagues (action needed)

      db.from('registrations').select(`
        id, status,
        league:leagues!registrations_league_id_fkey(name, slug)
      `)
        .eq('organization_id', org.id)
        .eq('user_id', user.id)
        .eq('status', 'pending')
        .in('league_id', leagueIds),

      // Org-level waiver signature
      db.from('waiver_signatures').select('id')
        .eq('organization_id', org.id)
        .eq('user_id', user.id)
        .limit(1)
        .maybeSingle(),

      // Check whether org has an active waiver configured
      db.from('waivers').select('id')
        .eq('organization_id', org.id)
        .eq('is_active', true)
        .limit(1)
        .maybeSingle(),

      // Pending offline payments (cash / etransfer / cheque) for this player

      db.from('payments').select(`
        id, payment_method, amount_cents, currency,
        league:leagues!payments_league_id_fkey(name, slug, payment_instructions),
        registration:registrations!payments_registration_id_fkey(status, free_agent)
      `)
        .eq('organization_id', org.id)
        .eq('user_id', user.id)
        .eq('status', 'pending')
        .in('payment_method', ['cash', 'etransfer', 'cheque', 'other']),

      // TEAM payments for teams this user manages. Team payment rows carry no
      // user_id (the team owes, not a person), so they can't come from the query
      // above — find them via the captain/coach memberships. Paid rows are
      // fetched too: a stale pending row must NOT banner once the team has paid
      // (the duplicate-row era left some behind).
      managerTeamIds.length > 0
        ? db.from('payments').select(`
            id, team_id, league_id, status, payment_method, amount_cents, currency,
            league:leagues!payments_league_id_fkey(name, slug, payment_instructions)
          `)
            .eq('organization_id', org.id)
            .eq('payment_type', 'team')
            .in('team_id', managerTeamIds)
            .in('status', ['pending', 'paid', 'manual'])
        : Promise.resolve({ data: [] }),
    ])

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ugRows = (ug ?? []) as any[]
    const soonMs = Date.parse(now) + 36 * 60 * 60 * 1000
    callOffRows = ugRows.filter((g) =>
      (g.status === 'cancelled' || g.status === 'postponed') && Date.parse(g.scheduled_at) <= soonMs)
    upcomingGames = ugRows.filter((g) => {
      if (g.status !== 'scheduled') return false
      if (g.scheduled_at >= now) return true
      // Started: still the hero until it has a confirmed result.
      const res = Array.isArray(g.game_results) ? g.game_results[0] : g.game_results
      return res?.status !== 'confirmed'
    })
    recentGamesRaw  = rg  ?? []
    allLeagueResults = alr ?? []
    leagueTeams     = lt  ?? []

    const upcomingPlayoff = playoffRows.filter((p) => p.status !== 'completed' && p.scheduled_at >= now)
    if (upcomingPlayoff.length > 0) {
      upcomingGames = [...upcomingGames, ...upcomingPlayoff].sort((a, b) =>
        a.scheduled_at < b.scheduled_at ? -1 : a.scheduled_at > b.scheduled_at ? 1 : 0,
      )
    }
    pendingRegs     = pr  ?? []
    waiverSig          = ws
    orgHasActiveWaiver = !!aw
    pendingOfflinePayments = pp ?? []
    pendingTeamPayments = tpp ?? []
  }

  // ── RSVPs for the next game and the rest of its day ───────────────────────
  // One query: every RSVP on those games (the player's own + their team's
  // counts). Only these games show an RSVP control, so nothing else is read.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const firstGame = upcomingGames[0] as any | null
  const dayKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(iso))
  // upcomingGames is sorted ascending, so these are all later the same day.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sameDayRaw: any[] = firstGame
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? (upcomingGames as any[]).filter((g) => g.id !== firstGame.id && dayKey(g.scheduled_at) === dayKey(firstGame.scheduled_at))
    : []
  const myRsvpMap = new Map<string, 'in' | 'out'>()
  const rsvpCounts = new Map<string, { in: number; out: number }>()
  if (firstGame) {
    const myTeamByGame = new Map<string, string>()
    for (const g of [firstGame, ...sameDayRaw]) {
      myTeamByGame.set(g.id, teamIdSet.has(g.home_team_id) ? g.home_team_id : g.away_team_id)
    }
    // Playoff matches keep their RSVPs in bracket_match_id (migration 212).
    const shown = [firstGame, ...sameDayRaw]
    const gameIds = shown.filter((g) => !g.isPlayoff).map((g) => g.id as string)
    const matchIds = shown.filter((g) => g.isPlayoff).map((g) => g.id as string)
    const [{ data: gameRsvps }, { data: matchRsvps }] = await Promise.all([
      gameIds.length > 0
        ? db.from('game_rsvps').select('game_id, bracket_match_id, team_id, user_id, status').in('game_id', gameIds)
        : Promise.resolve({ data: [] }),
      matchIds.length > 0
        ? db.from('game_rsvps').select('game_id, bracket_match_id, team_id, user_id, status').in('bracket_match_id', matchIds)
        : Promise.resolve({ data: [] }),
    ])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of [...(gameRsvps ?? []), ...(matchRsvps ?? [])] as any[]) {
      const id = rsvpTargetId(r)
      if (!id) continue
      if (r.user_id === user.id) myRsvpMap.set(id, r.status)
      if (r.team_id !== myTeamByGame.get(id)) continue  // only the player's team
      const c = rsvpCounts.get(id) ?? { in: 0, out: 0 }
      if (r.status === 'in') c.in++
      else if (r.status === 'out') c.out++
      rsvpCounts.set(id, c)
    }
  }

  // ── Standings computation ─────────────────────────────────────────────────
  // Build per-league active team set + standings config — mirrors standings page.
  // The rank/points must honor the event's standings_pts_method + volleyball
  // mode, so we compute via the shared lib/standings helpers.
  const activeTeamIdsByLeague = new Map<string, Set<string>>()
  const leagueConfig = new Map<string, { sport: string | null; mode: VolleyballMode; method: PtsMethod }>()
  for (const m of activeTeams) {
    const lid = m.league.id as string
    const sport = (m.league.sport ?? null) as string | null
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mode = (((m.league as any).volleyball_standings_mode ?? 'match_based') as VolleyballMode)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const method = (((m.league as any).standings_pts_method ?? 'wins') as PtsMethod)
    leagueConfig.set(lid, { sport, mode, method })
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const t of leagueTeams as any[]) {
    const lid = t.league_id as string
    if (!activeTeamIdsByLeague.has(lid)) activeTeamIdsByLeague.set(lid, new Set())
    activeTeamIdsByLeague.get(lid)!.add(t.id as string)
  }

  const leagueRecordMap = new Map<string, Map<string, TeamStatTotals>>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const g of allLeagueResults as any[]) {
    if (g.status !== 'completed') continue
    if (!countsForStandings(g)) continue // exhibition
    // Include pool-play games too so the dashboard reflects OVERALL standings
    // (regular + pool combined), matching the event's Overall Standings tab.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = Array.isArray(g.game_results) ? g.game_results[0] : g.game_results as any
    if (!result || result.status !== 'confirmed') continue
    const lid = g.league_id as string
    if (!lid) continue
    const ht = g.home_team_id as string
    const at = g.away_team_id as string
    if (!ht || !at) continue
    // Skip games involving inactive/dropped teams
    const activeIds = activeTeamIdsByLeague.get(lid)
    if (!activeIds || !activeIds.has(ht) || !activeIds.has(at)) continue
    if (!leagueRecordMap.has(lid)) leagueRecordMap.set(lid, new Map())
    accumulateGameResult(leagueRecordMap.get(lid)!, {
      homeTeamId: ht, awayTeamId: at,
      homeScore: result.home_score, awayScore: result.away_score,
      sets: result.sets, isForfeit: result.is_forfeit, forfeitTeamId: result.forfeit_team_id,
    }, isVolleyballSport(leagueConfig.get(lid)?.sport ?? null))
  }

  const teamsPerLeague = new Map<string, number>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const t of leagueTeams as any[]) {
    const lid = t.league_id as string
    teamsPerLeague.set(lid, (teamsPerLeague.get(lid) ?? 0) + 1)
  }

  function getStanding(leagueId: string, teamId: string): number | null {
    const leagueMap = leagueRecordMap.get(leagueId)
    const cfg = leagueConfig.get(leagueId)
    if (!leagueMap || !cfg) return null
    // No counted result yet → no position (see hasStandingPosition).
    if (!hasStandingPosition(leagueMap.get(teamId))) return null
    // Rank via the shared helper so the order honors the event's configured
    // standings mode + PTS method, exactly like the standings tab.
    const sorted = sortStandings(
      [...leagueMap.entries()].map(([tid, rec]) => ({ id: tid, name: '', ...rec })),
      cfg.sport,
      cfg.mode,
      cfg.method,
    )
    const idx = sorted.findIndex((t) => t.id === teamId)
    return idx >= 0 ? idx + 1 : null
  }

  // ── Build next item (game or session, whichever is soonest) ──────────────
  // Build a NextGameItem from a raw game row (closures over team/RSVP context).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function buildGameItem(g: any, rsvpInCount: number, rsvpOutCount: number): NextGameItem {
    const isHome = teamIdSet.has(g.home_team_id)
    const myTeamId = isHome ? g.home_team_id : g.away_team_id
    const myTeamData = activeTeams.find((m) => m.team.id === myTeamId)
    const opponentRaw = isHome
      ? (Array.isArray(g.away_team) ? g.away_team[0] : g.away_team)
      : (Array.isArray(g.home_team) ? g.home_team[0] : g.home_team)
    const leagueInfo = Array.isArray(g.league) ? g.league[0] : g.league
    return {
      kind: 'game',
      teamId: myTeamId as string,
      teamName: (myTeamData?.team.name ?? '') as string,
      teamColor: (myTeamData?.team.color ?? null) as string | null,
      teamLogoUrl: (myTeamData?.team.logo_url ?? null) as string | null,
      id: g.id as string,
      scheduledAt: g.scheduled_at as string,
      court: (g.court ?? null) as string | null,
      weekNumber: (g.week_number ?? null) as number | null,
      opponentName: (opponentRaw?.name ?? 'TBD') as string,
      // Null for an unseeded playoff slot — the dashboard renders the name
      // as plain text rather than a dead link in that case.
      opponentId: ((isHome ? g.away_team_id : g.home_team_id) ?? null) as string | null,
      opponentColor: (opponentRaw?.color ?? null) as string | null,
      opponentLogoUrl: (opponentRaw?.logo_url ?? null) as string | null,
      isHome,
      leagueName: (leagueInfo?.name ?? '') as string,
      rsvpIn: rsvpInCount,
      rsvpOut: rsvpOutCount,
      myRsvp: myRsvpMap.get(g.id as string) ?? null,
      isPlayoff: !!g.isPlayoff,
      playoffLabel: g.isPlayoff ? [g.playoffTier, g.playoffRound].filter(Boolean).join(' · ') : null,
      isExhibition: !!g.is_exhibition,
    }
  }

  const countsFor = (id: string) => rsvpCounts.get(id) ?? { in: 0, out: 0 }
  const nextGameItem: NextGameItem | null = firstGame
    ? buildGameItem(firstGame, countsFor(firstGame.id).in, countsFor(firstGame.id).out)
    : null

  // ── Other games on the same calendar day (org tz) as the next game ────────
  const sameDayGames: NextGameItem[] = sameDayRaw.map((g) => buildGameItem(g, countsFor(g.id).in, countsFor(g.id).out))

  // Every event's next session, for the Next Session section. Sessions no
  // longer compete with games for a single hero: a player on a team league
  // who also plays drop-ins would otherwise rarely see their sessions, since
  // the game is usually sooner.
  const nextSessionItems: NextSessionItem[] = upcomingSessions.map((s) => ({
    kind: 'session',
    id: s.id as string,
    leagueId: (s.league?.id ?? '') as string,
    scheduledAt: s.scheduled_at as string,
    leagueName: (s.league?.name ?? '') as string,
    leagueSlug: (s.league?.slug ?? '') as string,
    leagueSport: (s.league?.sport ?? null) as string | null,
    leagueLogoUrl: (s.league?.logo_url ?? null) as string | null,
    eventType: (s.league?.event_type ?? 'session') as string,
    duration: (s.duration_minutes ?? null) as number | null,
    location: (s.location_override ?? null) as string | null,
  }))

  // ── "Give kudos" prompt: the latest game of the player's that's still open
  // for kudos (kickoff → 3 days), until they've given at least one for it.
  let kudosPrompt: { gameId: string; when: string; opponent: string } | null = null
  {
    const nowMs = Date.parse(now)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (recentGamesRaw as any[]).find((x) =>
      x.home_team_id && x.away_team_id && kudosOpen(x.scheduled_at, x.status ?? null, nowMs))
    if (g) {
      const { data: given } = await db.from('kudos').select('id')
        .eq('organization_id', org.id).eq('game_id', g.id).eq('from_user_id', user.id).limit(1)
      if (!given || given.length === 0) {
        const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
        const gameDay = day(new Date(g.scheduled_at))
        const when = gameDay === day(new Date(nowMs)) ? "tonight's game"
          : gameDay === day(new Date(nowMs - 24 * 60 * 60 * 1000)) ? "last night's game"
          : `${new Intl.DateTimeFormat('en-CA', { timeZone: timezone, weekday: 'long' }).format(new Date(g.scheduled_at))}'s game`
        const mineHome = teamIdSet.has(g.home_team_id)
        const opp = mineHome ? g.away_team : g.home_team
        kudosPrompt = { gameId: g.id, when, opponent: (Array.isArray(opp) ? opp[0] : opp)?.name ?? 'the other team' }
      }
    }
  }

  // The game hero shows games only now.
  // The streak line asks "you in for Friday?" only for a game later THIS week.
  const streakNextDay = nextGameItem && weekOf(nextGameItem.scheduledAt, timezone) === weekOf(now, timezone)
    ? (new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nextGameItem.scheduledAt))
        === new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
        ? 'tonight'
        : new Intl.DateTimeFormat('en-CA', { timeZone: timezone, weekday: 'long' }).format(new Date(nextGameItem.scheduledAt)))
    : null
  const nextItem: NextItem = nextGameItem

  // Cancelled / postponed games in the next ~36h — announced above the hero.
  const callOffs: CallOffItem[] = callOffRows.map((g) => {
    const home = Array.isArray(g.home_team) ? g.home_team[0] : g.home_team
    const away = Array.isArray(g.away_team) ? g.away_team[0] : g.away_team
    const league = Array.isArray(g.league) ? g.league[0] : g.league
    const mineIsHome = teamIdSet.has(g.home_team_id)
    return {
      id: g.id as string,
      scheduledAt: g.scheduled_at as string,
      status: g.status as 'cancelled' | 'postponed',
      reason: (g.cancellation_reason ?? null) as string | null,
      opponentName: ((mineIsHome ? away?.name : home?.name) ?? 'TBD') as string,
      leagueName: (league?.name ?? '') as string,
    }
  })

  // ── Assemble per-team data (stats + recent results only) ──────────────────
  const dashboardTeams: DashboardTeam[] = activeTeams.map((m) => {
    const teamId = m.team.id as string
    const leagueId = m.league.id as string
    const leagueRec = leagueRecordMap.get(leagueId)
    const myRec = leagueRec?.get(teamId) ?? emptyTeamStat()
    const standing = getStanding(leagueId, teamId)
    const totalTeams = teamsPerLeague.get(leagueId) ?? null
    const cfg = leagueConfig.get(leagueId)

    // Points box, adapted to the event's standings mode (mirrors team stats page):
    // volleyball set-based → Set Wins; match-based volleyball → configured PTS
    // method; other sports → classic 3-1-0 points.
    let pointsLabel = 'Points'
    let pointsValue = myRec.wins * 3 + myRec.ties
    let pointsHint = `${myRec.wins}W · ${myRec.ties}T · ${myRec.losses}L`
    if (cfg && isVolleyballSport(cfg.sport) && cfg.mode === 'set_based') {
      pointsLabel = 'Set Wins'
      pointsValue = myRec.setWins
      pointsHint = `${myRec.setLosses} set losses`
    } else if (cfg && isVolleyballSport(cfg.sport)) {
      const hints: Record<PtsMethod, string> = {
        wins: '1 per win',
        set_wins: 'sets won',
        set_differential: 'SW − SL',
        points_for: 'points scored',
      }
      pointsValue = computePts({ id: teamId, name: '', ...myRec }, cfg.method)
      pointsHint = hints[cfg.method]
    }

    // Recent results (last 3 completed games for this team)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recentResults: RecentResult[] = (recentGamesRaw as any[])
      .filter((g) => g.home_team_id === teamId || g.away_team_id === teamId)
      .slice(0, 3)
      .map((g) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result = Array.isArray(g.game_results) ? g.game_results[0] : g.game_results as any
        if (!result || result.status !== 'confirmed') return null
        const isHome = g.home_team_id === teamId
        const hs = result.home_score ?? 0
        const as_ = result.away_score ?? 0
        const myScore = isHome ? hs : as_
        const theirScore = isHome ? as_ : hs
        const outcome: 'W' | 'L' | 'T' = myScore > theirScore ? 'W' : myScore < theirScore ? 'L' : 'T'
        const opponentRaw = isHome
          ? (Array.isArray(g.away_team) ? g.away_team[0] : g.away_team)
          : (Array.isArray(g.home_team) ? g.home_team[0] : g.home_team)
        return {
          gameId: g.id as string,
          scheduledAt: g.scheduled_at as string,
          opponentName: (opponentRaw?.name ?? 'Unknown') as string,
          homeScore: hs,
          awayScore: as_,
          isHome,
          outcome,
          isExhibition: !!g.is_exhibition,
        } satisfies RecentResult
      })
      .filter(Boolean) as RecentResult[]

    return {
      teamId,
      teamName: m.team.name as string,
      teamColor: (m.team.color ?? null) as string | null,
      teamLogoUrl: (m.team.logo_url ?? null) as string | null,
      role: m.role,
      leagueId,
      leagueName: m.league.name as string,
      leagueSlug: m.league.slug as string,
      leagueSport: (m.league.sport ?? null) as string | null,
      record: {
        wins: myRec.wins,
        losses: myRec.losses,
        ties: myRec.ties,
        played: myRec.matchesPlayed,
        points: pointsValue,
        pointsLabel,
        pointsHint,
        standing,
        totalTeams,
      },
      recentResults,
    }
  })

  // ── Pending actions ───────────────────────────────────────────────────────
  const pendingActions: PendingAction[] = []

  // Unsigned waiver — only show if the org has an active waiver AND the player hasn't signed it
  if (!waiverSig && orgHasActiveWaiver && activeTeams.length > 0) {
    const firstLeague = activeTeams[0].league
    if (firstLeague?.slug) {
      pendingActions.push({
        type: 'waiver',
        label: 'Waiver signature required',
        sublabel: `Sign the waiver to complete your registration for ${firstLeague.name}.`,
        href: `/events/${firstLeague.slug}/sign-waiver`,
      })
    }
  }

  // Pending (unpaid/incomplete) registrations
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const reg of pendingRegs as any[]) {
    const league = Array.isArray(reg.league) ? reg.league[0] : reg.league
    if (!league?.slug) continue
    pendingActions.push({
      type: 'pending_registration',
      label: 'Registration incomplete',
      sublabel: `Complete your registration for ${league.name}.`,
      href: `/events/${league.slug}`,
    })
  }

  // Pending offline payments (cash / etransfer / cheque)
  // Deduplicate by league slug so one banner per league, not per payment row.
  const seenPaymentSlugs = new Set<string>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const pmt of pendingOfflinePayments as any[]) {
    const league = Array.isArray(pmt.league) ? pmt.league[0] : pmt.league
    // Only a payment backed by a live registration is still owed. Withdrawn
    // registrations (Leave) and deleted ones (admin remove detaches the row,
    // leaving registration null) both mean nobody owes this any more.
    const pmtReg = Array.isArray(pmt.registration) ? pmt.registration[0] : pmt.registration
    if (!pmtReg || !['pending', 'active', 'waitlisted'].includes(pmtReg.status)) continue
    if (!league?.slug || seenPaymentSlugs.has(league.slug)) continue
    seenPaymentSlugs.add(league.slug)
    const methodLabel = pmt.payment_method === 'etransfer' ? 'e-transfer'
      : pmt.payment_method === 'cheque' ? 'cheque'
      : 'cash'
    const amountFormatted = pmt.amount_cents > 0
      ? ` (${formatDollars(pmt.amount_cents)} ${(pmt.currency ?? 'cad').toUpperCase()})`
      : ''
    pendingActions.push({
      type: 'pending_payment',
      label: 'Payment outstanding',
      // A free agent an organizer marked hasn't picked how to pay yet.
      ...(pmtReg.free_agent && pmt.payment_method === 'other'
        ? { sublabel: `Your free agent fee${amountFormatted} for ${league.name}. Tap to pay.`, href: `/register/${league.slug}` }
        : { sublabel: `Your ${methodLabel} payment${amountFormatted} for ${league.name} hasn't been received yet.`, href: `/events/${league.slug}` }),
      instructions: league.payment_instructions?.trim() || null,
    })
  }

  // Pending team payments (captain/coach chose an offline method for the team
  // fee). A team with ANY paid row owes nothing — skip its pending leftovers.
  const paidTeamKeys = new Set(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (pendingTeamPayments as any[])
      .filter((pmt) => pmt.status === 'paid' || pmt.status === 'manual')
      .map((pmt) => `${pmt.team_id}:${pmt.league_id}`)
  )
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const pmt of pendingTeamPayments as any[]) {
    if (pmt.status !== 'pending') continue
    if (!['cash', 'etransfer', 'cheque'].includes(pmt.payment_method)) continue
    if (paidTeamKeys.has(`${pmt.team_id}:${pmt.league_id}`)) continue
    const league = Array.isArray(pmt.league) ? pmt.league[0] : pmt.league
    if (!league?.slug || seenPaymentSlugs.has(league.slug)) continue
    seenPaymentSlugs.add(league.slug)
    const methodLabel = pmt.payment_method === 'etransfer' ? 'e-transfer'
      : pmt.payment_method === 'cheque' ? 'cheque'
      : 'cash'
    const amountFormatted = pmt.amount_cents > 0
      ? ` (${formatDollars(pmt.amount_cents)} ${(pmt.currency ?? 'cad').toUpperCase()})`
      : ''
    pendingActions.push({
      type: 'pending_payment',
      label: 'Team payment outstanding',
      sublabel: `Your team's ${methodLabel} payment${amountFormatted} for ${league.name} hasn't been received yet.`,
      href: `/events/${league.slug}`,
      instructions: league.payment_instructions?.trim() || null,
    })
  }

  for (const j of await jerseyTodosPromise) {
    pendingActions.push({ type: 'jersey', label: `Team jerseys · ${j.teamName}`, sublabel: j.text, href: `/teams/${j.teamId}/jerseys` })
  }

  // Where to send it: the event's instructions, else the org's (the same
  // fallback the payment step and success page use). With neither, the
  // banner tells them to contact the organizer.
  const paymentBanners = pendingActions.filter((a) => a.type === 'pending_payment')
  if (paymentBanners.some((a) => !a.instructions)) {
    const { data: orgPay } = await db
      .from('org_payment_settings')
      .select('registration_manual_instructions')
      .eq('organization_id', org.id)
      .maybeSingle()
    const orgInstructions = orgPay?.registration_manual_instructions?.trim() || null
    for (const a of paymentBanners) {
      if (!a.instructions) a.instructions = orgInstructions
      if (!a.instructions) a.contactEmail = branding?.contact_email ?? null
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <OrgNav org={org} logoUrl={logoUrl} />
      <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
      <div className="flex-1">
        <DashboardClient
          firstName={firstName}
          orgName={org.name}
          medals={myMedals}
          myCardBio={myCardBio}
          myCareer={myCareer}
          milestonesSeen={milestonesSeen}
          myCardHref={`/players/${user.id}/card`}
          hasCardBio={hasCardBio}
          askToShowCard={askToShowCard}
          myCardGaps={myCardGaps}
          timezone={timezone}
          scorekeeping={scorekeeping}
          nextItem={nextItem}
          seasonStarts={seasonStartsExcept(new Set([...sessionLeagueIds, ...upcomingGames.map((g) => g.league_id as string)]))}
          streak={await streakPromise}
          streakNextDay={streakNextDay}
          birthdayToday={birthdayToday}
          kudosPrompt={kudosPrompt}
          callOffs={callOffs}
          nextSessions={nextSessionItems}
          sameDayGames={sameDayGames}
          teams={dashboardTeams}
          pendingActions={pendingActions}
          logoUrl={logoUrl}
          showShop={await canAccess(org.id, 'merchandise_shop')}
        />
      </div>
      </main>
      <Footer org={org} />
    </div>
  )
}
