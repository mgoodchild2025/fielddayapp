import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { OrgNav } from '@/components/layout/org-nav'
import { Footer } from '@/components/layout/footer'
import { GameRsvpButton } from '@/components/schedule/game-rsvp-button'
import { GameAttendancePanel } from '@/components/schedule/game-attendance-panel'
import { CaptainCheckinButton } from '@/components/checkin/captain-checkin-button'
import { CaptainScoreEntry } from '@/components/scores/captain-score-entry'
import { formatGameTime } from '@/lib/format-time'
import { ExhibitionBadge } from '@/components/schedule/game-kind-badge'
import { redirectToLogin } from '@/lib/auth'
import { BackLink } from '@/components/ui/back-link'
import { ResultCardShare } from '@/components/games/result-card-share'
import { RivalryCard } from '@/components/games/rivalry-card'
import { KudosPanel, type KudosPlayer } from '@/components/games/kudos-panel'
import { kudosOpen, type KudosNightGame } from '@/lib/kudos'
import { orgNight } from '@/lib/game-result'
import { displayName } from '@/lib/team-cards'
import { loadRivalry } from '@/lib/rivalry-load'
import { isRivalry } from '@/lib/rivalry'
import { MapLink } from '@/components/ui/map-link'
import { MapPin } from 'lucide-react'
import { LiveScoreBadgeWhenLive } from '@/components/scoreboard/live-score-badge-when-live'
import { mayGoLiveSoon } from '@/lib/live-window'
import type { Metadata } from 'next'

export async function generateMetadata({ params }: { params: Promise<{ gameId: string }> }): Promise<Metadata> {
  const { gameId } = await params
  const org = await getCurrentOrg(await headers())
  const { data } = await createServiceRoleClient()
    .from('games')
    .select('home_team:teams!games_home_team_id_fkey(name), away_team:teams!games_away_team_id_fkey(name)')
    .eq('organization_id', org.id).eq('id', gameId).maybeSingle()
  const one = (t: unknown) => (Array.isArray(t) ? t[0] : t) as { name?: string } | null
  const home = one(data?.home_team)?.name, away = one(data?.away_team)?.name
  return { title: home && away ? `${home} vs ${away}` : 'Game' }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function TeamLogo({
  name,
  logoUrl,
  color,
  size = 'lg',
}: {
  name: string
  logoUrl?: string | null
  color?: string | null
  size?: 'md' | 'lg'
}) {
  const dim = size === 'lg' ? 'w-16 h-16' : 'w-12 h-12'
  const textSize = size === 'lg' ? 'text-xl' : 'text-base'
  const initials = name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()

  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt=""
        className={`${dim} rounded-full object-cover border border-gray-100 shadow-sm`}
      />
    )
  }

  return (
    <div
      className={`${dim} rounded-full flex items-center justify-center border border-gray-200 shadow-sm ${textSize} font-bold text-white`}
      style={{ backgroundColor: color ?? '#9ca3af' }}
    >
      {initials}
    </div>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default async function GameMatchupPage({
  params,
}: {
  params: Promise<{ gameId: string }>
}) {
  const { gameId } = await params
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return redirectToLogin()

  // ── Parallel fetch: branding, game, user's team memberships ──────────────
  const [{ data: branding }, { data: rawGame }, { data: myTeamRows }] = await Promise.all([

    db.from('org_branding').select('logo_url, timezone').eq('organization_id', org.id).single(),

    db
      .from('games')
      .select(`
        id, scheduled_at, court, week_number, status, league_id, is_exhibition, cancellation_reason,
        home_team:teams!games_home_team_id_fkey(id, name, color, logo_url),
        away_team:teams!games_away_team_id_fkey(id, name, color, logo_url),
        league:leagues!games_league_id_fkey(id, name, slug, event_type, sport, venue_name, venue_address),
        game_results(home_score, away_score, sets, status, submitted_by, is_forfeit)
      `)
      .eq('id', gameId)
      .eq('organization_id', org.id)
      .single(),

    db
      .from('team_members')
      .select('team_id, role')
      .eq('user_id', user.id)
      .eq('organization_id', org.id)
      .eq('status', 'active'),
  ])

  if (!rawGame) notFound()

  const timezone = branding?.timezone ?? 'America/Toronto'

  // Normalise Supabase array-or-object FK fields
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const homeTeam = Array.isArray(rawGame.home_team) ? rawGame.home_team[0] : rawGame.home_team as any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const awayTeam = Array.isArray(rawGame.away_team) ? rawGame.away_team[0] : rawGame.away_team as any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const league   = Array.isArray(rawGame.league)    ? rawGame.league[0]    : rawGame.league as any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result   = Array.isArray(rawGame.game_results) ? rawGame.game_results[0] : rawGame.game_results as any

  const homeTeamId = homeTeam?.id ?? null
  const awayTeamId = awayTeam?.id ?? null

  const { date: gameDate, time: gameTime } = formatGameTime(rawGame.scheduled_at, timezone)
  const isCancelled  = rawGame.status === 'cancelled'
  const isPostponed  = rawGame.status === 'postponed'
  const isCompleted  = result?.status === 'confirmed'
  const nowIso = new Date().toISOString()
  const isUpcoming = rawGame.scheduled_at >= nowIso
  // Show check-in within 3 hours before or 2 hours after the game start
  const gameStartMs = new Date(rawGame.scheduled_at).getTime()
  const nowMs = Date.now()
  const isCheckInWindow = nowMs >= gameStartMs - 3 * 60 * 60 * 1000 && nowMs <= gameStartMs + 2 * 60 * 60 * 1000

  // ── RSVP + attendance data (upcoming games only) ─────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const myTeamIdSet = new Set((myTeamRows ?? []).map((r: any) => r.team_id as string))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const myCaptainTeamIds = new Set((myTeamRows ?? []).filter((r: any) => r.role === 'captain').map((r: any) => r.team_id as string))

  const isHomeMyTeam = homeTeamId ? myTeamIdSet.has(homeTeamId) : false
  const isAwayMyTeam = awayTeamId ? myTeamIdSet.has(awayTeamId) : false
  const myTeamId = isHomeMyTeam ? homeTeamId : isAwayMyTeam ? awayTeamId : null

  const captainTeamIdForGame = homeTeamId && myCaptainTeamIds.has(homeTeamId)
    ? homeTeamId
    : awayTeamId && myCaptainTeamIds.has(awayTeamId)
      ? awayTeamId
      : null

  // Did someone on MY team submit the pending score? Then it's not "the
  // opponent's" to confirm — a co-captain saw Confirm on their own score.
  let submitterOnMyTeam = false
  if (result?.submitted_by && captainTeamIdForGame && result.submitted_by !== user.id) {
    const { data: mate } = await db
      .from('team_members')
      .select('id')
      .eq('team_id', captainTeamIdForGame)
      .eq('user_id', result.submitted_by)
      .limit(1)
    submitterOnMyTeam = !!mate && mate.length > 0
  }

  let rsvpStatus: 'in' | 'out' | null = null
  let attendanceCounts: { in: number; out: number; total: number } | null = null
  let captainGameSubsList: import('@/actions/game-subs').GameSub[] = []

  if (isUpcoming && (myTeamId || captainTeamIdForGame)) {
    const [{ data: rsvpData }, { data: captainships }, { data: subRows }] = await Promise.all([

      myTeamId ? db.from('game_rsvps').select('status').eq('game_id', gameId).eq('user_id', user.id).maybeSingle() : Promise.resolve({ data: null }),

      captainTeamIdForGame ? db.from('team_members').select('team_id').in('team_id', [captainTeamIdForGame]).eq('status', 'active') : Promise.resolve({ data: null }),
      // Game subs for captain's attendance panel

      captainTeamIdForGame ? db.from('game_subs').select(`
        id, game_id, team_id, user_id, invited_email, status, message, expires_at, created_at,
        inviter:profiles!game_subs_invited_by_fkey(full_name)
      `).eq('game_id', gameId).eq('team_id', captainTeamIdForGame).in('status', ['invited', 'confirmed']) : Promise.resolve({ data: null }),
    ])

    rsvpStatus = (rsvpData?.status as 'in' | 'out' | null) ?? null

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    captainGameSubsList = (subRows ?? []).map((row: any) => {
      const inviter = Array.isArray(row.inviter) ? row.inviter[0] : row.inviter
      return {
        id: row.id,
        gameId: row.game_id,
        teamId: row.team_id,
        userId: row.user_id ?? null,
        invitedEmail: row.invited_email,
        status: row.status,
        inviterName: inviter?.full_name ?? null,
        message: row.message ?? null,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
      }
    })

    if (captainTeamIdForGame && captainships) {
      const total = (captainships as { team_id: string }[]).length

      const { data: teamRsvps } = await db
        .from('game_rsvps')
        .select('status')
        .eq('game_id', gameId)
        .eq('team_id', captainTeamIdForGame)

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const inCount  = (teamRsvps ?? []).filter((r: any) => r.status === 'in').length
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const outCount = (teamRsvps ?? []).filter((r: any) => r.status === 'out').length
      attendanceCounts = { in: inCount, out: outCount, total }
    }
  }

  // ── Rivalry: all-time record by team NAME across seasons, from the viewer's
  // side when they're on one of the teams. Started now, awaited at render.
  const rivalA = myTeamId && myTeamId === awayTeamId ? awayTeam : homeTeam
  const rivalB = rivalA === homeTeam ? awayTeam : homeTeam
  const rivalryPromise = rivalA?.name && rivalB?.name
    ? loadRivalry(db, org.id, rivalA.name, rivalB.name, timezone).catch(() => null)
    : Promise.resolve(null)

  // ── Kudos: players in this game shout each other out (from kickoff for 3 days).
  const kudosIsOpen = kudosOpen(rawGame.scheduled_at, rawGame.status, nowMs)
  const kudosPromise = myTeamId && homeTeamId && awayTeamId
    ? Promise.all([
        kudosIsOpen
          ? db.from('team_members')
              .select('team_id, user_id, profile:profiles!team_members_user_id_fkey(full_name)')
              .in('team_id', [homeTeamId, awayTeamId]).eq('status', 'active').not('user_id', 'is', null)
          : Promise.resolve({ data: [] as { team_id: string; user_id: string | null; profile: unknown }[] }),
        db.from('kudos').select('from_user_id, to_user_id, kind').eq('game_id', gameId).eq('organization_id', org.id)
          .or(`from_user_id.eq.${user.id},to_user_id.eq.${user.id}`),
      ]).catch(() => null)
    : Promise.resolve(null)
  // The team's other games tonight (already started), so the Kudos card can
  // switch between them — tournament nights are several games.
  const nightGamesPromise = kudosIsOpen && myTeamId && rawGame.scheduled_at
    ? (async () => {
        const at = Date.parse(rawGame.scheduled_at!)
        const { data: rows } = await db.from('games')
          .select('id, scheduled_at, status, home_team_id, away_team_id, home:teams!games_home_team_id_fkey(name), away:teams!games_away_team_id_fkey(name)')
          .eq('organization_id', org.id)
          .or(`home_team_id.eq.${myTeamId},away_team_id.eq.${myTeamId}`)
          .gte('scheduled_at', new Date(at - 16 * 3600_000).toISOString())
          .lte('scheduled_at', new Date(at + 16 * 3600_000).toISOString())
          .not('status', 'in', '(cancelled,postponed)')
        const night = orgNight(rawGame.scheduled_at!, timezone)
        const games = (rows ?? []).filter((g) => g.scheduled_at && g.home_team_id && g.away_team_id
          && orgNight(g.scheduled_at, timezone) === night && kudosOpen(g.scheduled_at, g.status, nowMs))
        if (games.length < 2) return []
        const { data: mine } = await db.from('kudos').select('game_id')
          .eq('organization_id', org.id).eq('from_user_id', user.id).in('game_id', games.map((g) => g.id))
        const done = new Set((mine ?? []).map((k) => k.game_id))
        return games.map((g): KudosNightGame => {
          const raw = (g.home_team_id === myTeamId ? g.away : g.home) as unknown
          const opp = (Array.isArray(raw) ? raw[0] : raw) as { name?: string } | null
          return { gameId: g.id, opponent: opp?.name ?? 'Opponent', at: g.scheduled_at!, done: done.has(g.id) }
        }).sort((a, b) => a.at.localeCompare(b.at))
      })().catch(() => [] as KudosNightGame[])
    : Promise.resolve([] as KudosNightGame[])

  // ── Head-to-head data (same league, both teams must exist) ───────────────
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let h2hGames: any[] = []
  if (homeTeamId && awayTeamId && rawGame.league_id) {

    const { data: h2hRows } = await db
      .from('games')
      .select(`
        id, scheduled_at, court, status, week_number, is_exhibition,
        home_team:teams!games_home_team_id_fkey(id, name),
        away_team:teams!games_away_team_id_fkey(id, name),
        game_results(home_score, away_score, sets, status)
      `)
      .eq('league_id', rawGame.league_id)
      .eq('organization_id', org.id)
      .or(`and(home_team_id.eq.${homeTeamId},away_team_id.eq.${awayTeamId}),and(home_team_id.eq.${awayTeamId},away_team_id.eq.${homeTeamId})`)
      .order('scheduled_at', { ascending: false })
    h2hGames = h2hRows ?? []
  }

  // Compute W/L/D from homeTeam's perspective
  let homeWins = 0, awayWins = 0, draws = 0
  for (const g of h2hGames) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = Array.isArray(g.game_results) ? g.game_results[0] : g.game_results as any
    if (!r || r.status !== 'confirmed') continue
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gHome = Array.isArray(g.home_team) ? g.home_team[0] : g.home_team as any
    const gameHomeIsOurHome = gHome?.id === homeTeamId
    const hs = r.home_score ?? 0
    const as_ = r.away_score ?? 0
    if (hs === as_) {
      draws++
    } else if (hs > as_) {
      if (gameHomeIsOurHome) homeWins++; else awayWins++
    } else {
      if (gameHomeIsOurHome) awayWins++; else homeWins++
    }
  }

  const hasH2hHistory = homeWins + awayWins + draws > 0
  const rivalryRaw = await rivalryPromise
  const kudosData = await kudosPromise
  let kudosView: { teams: { name: string; mine: boolean; players: KudosPlayer[] }[]; given: Record<string, string>; received: { kind: string; from: string }[] } | null = null
  if (kudosData) {
    const [{ data: roster }, { data: kudosRows }] = kudosData
    const playersOf = (teamId: string): KudosPlayer[] => (roster ?? [])
      .filter((m) => m.team_id === teamId && m.user_id && m.user_id !== user.id)
      .map((m) => ({ userId: m.user_id!, name: displayName((Array.isArray(m.profile) ? m.profile[0] : m.profile as { full_name?: string | null } | null)?.full_name, 'short') }))
      .sort((a, b) => a.name.localeCompare(b.name))
    const otherId = myTeamId === homeTeamId ? awayTeamId! : homeTeamId!
    // Who gave the viewer each kudos — names from profiles (the roster above
    // is only loaded while giving is open; received kudos show for good).
    const receivedRows = (kudosRows ?? []).filter((k) => k.to_user_id === user.id)
    const giverIds = [...new Set(receivedRows.map((k) => k.from_user_id))]
    const { data: givers } = giverIds.length > 0
      ? await db.from('profiles').select('id, full_name').in('id', giverIds)
      : { data: [] as { id: string; full_name: string | null }[] }
    const giverName = new Map((givers ?? []).map((p) => [p.id, displayName(p.full_name, 'short')]))
    kudosView = {
      teams: [
        { name: (myTeamId === homeTeamId ? homeTeam : awayTeam)?.name ?? 'Your team', mine: true, players: playersOf(myTeamId!) },
        { name: (myTeamId === homeTeamId ? awayTeam : homeTeam)?.name ?? 'Opponents', mine: false, players: playersOf(otherId) },
      ],
      given: Object.fromEntries((kudosRows ?? []).filter((k) => k.from_user_id === user.id).map((k) => [k.to_user_id, k.kind])),
      received: receivedRows.map((k) => ({ kind: k.kind, from: giverName.get(k.from_user_id) ?? 'A player' })),
    }
  }
  const rivalry = rivalryRaw && isRivalry(rivalryRaw) ? rivalryRaw : null

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <OrgNav org={org} logoUrl={branding?.logo_url ?? null} />
      <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        {/* The matchup card is visual; the page's heading is for screen readers and the rotor. */}
        <h1 className="sr-only">{homeTeam?.name ?? 'TBD'} vs {awayTeam?.name ?? 'TBD'}</h1>

      <div className="max-w-2xl mx-auto w-full px-4 sm:px-6 py-6 sm:py-10 flex-1">

        {/* Back link */}
        {myTeamId || !league?.slug
          ? <BackLink fallbackHref="/schedule" fallbackLabel="My Games" />
          : <BackLink fallbackHref={`/events/${league.slug}?tab=schedule`} fallbackLabel={league.name} />}

        {/* ── Hero card ── */}
        <div className="mt-4 bg-white border rounded-xl p-5 sm:p-6">

          {/* Team logos + VS */}
          <div className="flex items-center justify-between gap-4">
            {/* Home team */}
            <div className="flex flex-col items-center gap-2 flex-1 text-center">
              {homeTeam?.id ? (
                <Link href={`/teams/${homeTeam.id}/stats`} className="flex flex-col items-center gap-2 hover:opacity-80 transition-opacity">
                  <TeamLogo
                    name={homeTeam.name ?? 'TBD'}
                    logoUrl={homeTeam.logo_url}
                    color={homeTeam.color}
                  />
                  <span className={`text-sm font-semibold leading-tight ${isHomeMyTeam ? '' : 'text-gray-700'}`}
                    style={isHomeMyTeam ? { color: 'var(--brand-primary-ink, var(--brand-primary))' } : {}}>
                    {homeTeam.name ?? 'TBD'}
                  </span>
                </Link>
              ) : (
                <>
                  <TeamLogo name="TBD" logoUrl={undefined} color={undefined} />
                  <span className="text-sm font-semibold leading-tight text-gray-700">TBD</span>
                </>
              )}
            </div>

            {/* Score or VS */}
            <div className="flex flex-col items-center gap-1 shrink-0">
              {isCompleted ? (
                <div className="flex items-center gap-3">
                  <span className="text-3xl font-bold tabular-nums">{result.home_score}</span>
                  <span className="text-gray-300 text-2xl">–</span>
                  <span className="text-3xl font-bold tabular-nums">{result.away_score}</span>
                </div>
              ) : (
                <span className="text-xl font-medium text-gray-500">VS</span>
              )}
              {/* The page players reach from the Games tab mid-game: show the
                  scorer's live board (same rule as the event page — only
                  while nothing is saved, and only near game time). */}
              {!result && !isCancelled && !isPostponed && league?.id && mayGoLiveSoon(rawGame.scheduled_at) && (
                <LiveScoreBadgeWhenLive leagueId={league.id} gameId={rawGame.id} scheduledAt={rawGame.scheduled_at} />
              )}
              {/* Status badge */}
              {isCancelled && (
                <span className="text-xs font-semibold text-red-600 bg-red-50 border border-red-100 rounded-full px-2 py-0.5">
                  Cancelled
                </span>
              )}
              {isPostponed && (
                <span className="text-xs font-semibold text-amber-600 bg-amber-50 border border-amber-100 rounded-full px-2 py-0.5">
                  Postponed
                </span>
              )}
              {isCompleted && (
                <span className="text-xs font-semibold text-green-700 bg-green-50 border border-green-100 rounded-full px-2 py-0.5">
                  Final
                </span>
              )}
              <ExhibitionBadge isExhibition={rawGame.is_exhibition} />
            </div>

            {/* Away team */}
            <div className="flex flex-col items-center gap-2 flex-1 text-center">
              {awayTeam?.id ? (
                <Link href={`/teams/${awayTeam.id}/stats`} className="flex flex-col items-center gap-2 hover:opacity-80 transition-opacity">
                  <TeamLogo
                    name={awayTeam.name ?? 'TBD'}
                    logoUrl={awayTeam.logo_url}
                    color={awayTeam.color}
                  />
                  <span className={`text-sm font-semibold leading-tight ${isAwayMyTeam ? '' : 'text-gray-700'}`}
                    style={isAwayMyTeam ? { color: 'var(--brand-primary-ink, var(--brand-primary))' } : {}}>
                    {awayTeam.name ?? 'TBD'}
                  </span>
                </Link>
              ) : (
                <>
                  <TeamLogo name="TBD" logoUrl={undefined} color={undefined} />
                  <span className="text-sm font-semibold leading-tight text-gray-700">TBD</span>
                </>
              )}
            </div>
          </div>

          {/* Set by set (volleyball etc.): the big numbers above are sets won.
              Home on the left, like the teams; each set's winner in bold. */}
          {isCompleted && Array.isArray(result.sets) && result.sets.length > 0 && (
            <div className="mt-4 flex flex-wrap justify-center gap-2" aria-label="Set scores">
              {(result.sets as { home: number; away: number }[]).map((set, i) => (
                <div key={i} className="min-w-[4.5rem] rounded-lg bg-gray-50 border border-gray-100 px-3 py-1.5 text-center">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">Set {i + 1}</p>
                  <p className="text-base tabular-nums text-gray-700">
                    <span className={set.home > set.away ? 'font-bold text-gray-900' : ''}>{set.home}</span>
                    <span className="text-gray-400" aria-hidden="true">–</span>
                    <span className="sr-only"> to </span>
                    <span className={set.away > set.home ? 'font-bold text-gray-900' : ''}>{set.away}</span>
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* The player's shareable result card (their team's side). Not for
              forfeits: a no-show isn't a moment worth sharing. */}
          {isCompleted && myTeamId && !result?.is_forfeit && (
            <ResultCardShare
              src={`/games/${gameId}/result-card`}
              fileName={`${(league?.name ?? 'result').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-result.png`}
              title={`${homeTeam?.name ?? ''} ${result.home_score}–${result.away_score} ${awayTeam?.name ?? ''}`}
            />
          )}

          {/* Why it's off — players asked "cancelled why?" with nowhere to look. */}
          {(isCancelled || isPostponed) && (rawGame as { cancellation_reason?: string | null }).cancellation_reason && (
            <p className={`mt-3 text-center text-sm ${isCancelled ? 'text-red-700' : 'text-amber-800'}`}>
              {(rawGame as { cancellation_reason?: string | null }).cancellation_reason}
            </p>
          )}

          {/* Game meta */}
          <div className="mt-4 pt-4 border-t border-gray-100 text-center space-y-1">
            <p className="text-sm text-gray-600">
              {gameDate} · {gameTime}
              {rawGame.court ? ` · ${rawGame.court}` : ''}
            </p>
            {/* Where — with directions on game day (the page had no address). */}
            {(league?.venue_name || league?.venue_address) && (
              <p className="text-sm text-gray-600">
                {league.venue_address ? (
                  <MapLink
                    address={league.venue_address}
                    title={`Directions to ${league.venue_name ?? league.venue_address}`}
                    className="inline-flex items-center gap-1 min-h-10 font-medium text-brand-ink underline-offset-2 hover:underline"
                  >
                    <MapPin className="w-4 h-4 shrink-0" aria-hidden />
                    {league.venue_name ?? league.venue_address}
                  </MapLink>
                ) : league.venue_name}
              </p>
            )}
            <p className="text-xs text-gray-500">
              {league?.name ?? ''}
              {rawGame.week_number != null && league?.event_type !== 'tournament'
                ? ` · Week ${rawGame.week_number}`
                : ''}
            </p>
          </div>

          {/* RSVP + attendance — upcoming, non-cancelled games where player has a role */}
          {isUpcoming && !isCancelled && !isPostponed && (attendanceCounts || myTeamId) && (
            <div className="mt-4 pt-4 border-t border-gray-100">
              <div className="flex items-center gap-3 flex-wrap">
                {attendanceCounts && captainTeamIdForGame && (
                  <GameAttendancePanel
                    gameId={rawGame.id}
                    teamId={captainTeamIdForGame}
                    initialCounts={attendanceCounts}
                    isCaptain={true}
                    gameSubs={captainGameSubsList}
                  />
                )}
                {myTeamId && (
                  <GameRsvpButton
                    gameId={rawGame.id}
                    teamId={myTeamId}
                    initialStatus={rsvpStatus}
                  />
                )}
              </div>
            </div>
          )}

          {/* Captain check-in — the whole game-day window (3h before → 2h after
              start), not just until kickoff: late arrivals still get checked in. */}
          {captainTeamIdForGame && league?.id && isCheckInWindow && !isCancelled && !isPostponed && (
            <div className="mt-4 pt-4 border-t border-gray-100">
              <CaptainCheckinButton
                teamId={captainTeamIdForGame}
                leagueId={league.id}
                timezone={timezone}
                teamName={
                  captainTeamIdForGame === homeTeamId
                    ? homeTeam?.name
                    : awayTeam?.name
                }
              />
            </div>
          )}

          {/* Score — once the game has started, either captain submits it and
              the other confirms (same control as the event page's schedule).
              Players reach this page from the Games tab, so it has to be here. */}
          {!isUpcoming && captainTeamIdForGame && homeTeam && awayTeam && !isCompleted && !isCancelled && !isPostponed && (
            <div className="mt-4 pt-4 border-t border-gray-100">
              <CaptainScoreEntry
                gameId={rawGame.id}
                sport={league?.sport ?? undefined}
                homeTeamName={homeTeam.name ?? 'Home'}
                awayTeamName={awayTeam.name ?? 'Away'}
                isCaptainOfHome={captainTeamIdForGame === homeTeamId}
                isCaptainOfAway={captainTeamIdForGame === awayTeamId}
                existingResult={result ? {
                  homeScore: result.home_score,
                  awayScore: result.away_score,
                  status: result.status,
                  submittedByOpponent: result.submitted_by != null && result.submitted_by !== user.id && !submitterOnMyTeam,
                  sets: result.sets ?? null,
                } : null}
              />
            </div>
          )}
        </div>

        {kudosView && (
          <KudosPanel gameId={gameId} nightGames={await nightGamesPromise} open={kudosIsOpen && !isCancelled && !isPostponed} teams={kudosView.teams} given={kudosView.given} received={kudosView.received} />
        )}

        {rivalry && rivalA && rivalB && (
          <RivalryCard rivalry={rivalry} aName={rivalA.name} bName={rivalB.name} mine={!!myTeamId} timeZone={timezone} />
        )}

        {/* ── Head-to-head section ── */}
        {h2hGames.length > 0 && (
          <section className="mt-6">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3">
              Head to Head · {league?.name}
            </h2>

            {/* W/L summary — only if there are completed games */}
            {hasH2hHistory && (
              <div className="bg-white border rounded-xl p-4 mb-3 flex items-center justify-center gap-6 sm:gap-10">
                <div className="text-center">
                  <p className="text-2xl font-bold">{homeWins}</p>
                  <p className="text-xs text-gray-500 mt-0.5 leading-tight">{homeTeam?.name}</p>
                </div>
                {draws > 0 && (
                  <div className="text-center">
                    <p className="text-2xl font-bold text-gray-500">{draws}</p>
                    <p className="text-xs text-gray-500 mt-0.5">Draws</p>
                  </div>
                )}
                <div className="text-center">
                  <p className="text-2xl font-bold">{awayWins}</p>
                  <p className="text-xs text-gray-500 mt-0.5 leading-tight">{awayTeam?.name}</p>
                </div>
              </div>
            )}

            {/* Meetings list */}
            <div className="space-y-2">
              {h2hGames.map((g) => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const gHome = Array.isArray(g.home_team) ? g.home_team[0] : g.home_team as any
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const gAway = Array.isArray(g.away_team) ? g.away_team[0] : g.away_team as any
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const gResult = Array.isArray(g.game_results) ? g.game_results[0] : g.game_results as any
                const { date: gDate, time: gTime } = formatGameTime(g.scheduled_at, timezone)
                const isThis = g.id === gameId
                const gIsCancelled = g.status === 'cancelled' || g.status === 'postponed'
                const gDone = gResult?.status === 'confirmed'

                return (
                  <Link
                    key={g.id}
                    href={`/games/${g.id}`}
                    className={`block bg-white rounded-lg px-4 py-3 transition-shadow hover:shadow-sm ${
                      gIsCancelled ? 'opacity-60' : ''
                    }`}
                    style={isThis
                      ? { border: '2px solid var(--brand-primary)' }
                      : { border: '1px solid #e5e7eb' }}
                  >
                    <div className="flex items-center justify-between gap-3">
                      {/* Teams + score */}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-800 truncate">
                          {gHome?.name ?? 'TBD'}
                          {gDone ? ` ${gResult.home_score} – ${gResult.away_score} ` : ' vs '}
                          {gAway?.name ?? 'TBD'}
                        </p>
                        {gDone && Array.isArray(gResult.sets) && gResult.sets.length > 0 && (
                          <p className="text-xs text-gray-600 tabular-nums mt-0.5">
                            {(gResult.sets as { home: number; away: number }[]).map((st) => `${st.home}–${st.away}`).join(', ')}
                          </p>
                        )}
                        <p className="text-xs text-gray-500 mt-0.5">
                          {gDate} · {gTime}
                          {g.court ? ` · ${g.court}` : ''}
                          {g.is_exhibition && <ExhibitionBadge isExhibition className="ml-1.5 align-middle" />}
                        </p>
                      </div>

                      {/* Status / badge */}
                      <div className="shrink-0">
                        {isThis ? (
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">
                            This game
                          </span>
                        ) : gIsCancelled ? (
                          <span className="text-xs font-semibold text-red-600 bg-red-50 rounded-full px-2 py-0.5">
                            {g.status === 'postponed' ? 'Postponed' : 'Cancelled'}
                          </span>
                        ) : gDone ? (
                          <span className="text-xs font-semibold text-green-700 bg-green-50 rounded-full px-2 py-0.5">
                            Final
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-blue-600 bg-blue-50 rounded-full px-2 py-0.5">
                            Upcoming
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

      </div>

      </main>
      <Footer org={org} />
    </div>
  )
}
