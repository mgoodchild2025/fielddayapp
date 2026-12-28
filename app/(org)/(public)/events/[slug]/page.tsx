import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { countDropInRegsBySession } from '@/lib/session-counts'
import { getSeasonPassQuote, type SeasonPassQuote } from '@/lib/season-pass'
import { taxSuffix } from '@/lib/tax'
import { getOrgBrandingCached, getOrgTaxRatesCached } from '@/lib/org-cache'
import { EventPodium, type PodiumMedal } from '@/components/medals/event-podium'
import { CardNudge } from '@/components/bios/card-nudge'
import { displayShowsBios } from '@/lib/player-card-gaps'
import { PendingPaymentNotice } from '@/components/payments/pending-payment-notice'
import { OrgNav } from '@/components/layout/org-nav'
import { Footer } from '@/components/layout/footer'
import { JoinTeamByCode } from '@/components/teams/join-team-by-code'
import { SessionJoinButton } from '@/components/sessions/session-join-button'
import { EventCalendarSubscribeButton } from '@/components/events/event-calendar-subscribe-button'
import { getEventSponsors } from '@/actions/event-sponsors'
import { EventSponsorStrip } from '@/components/sponsors/event-sponsor-strip'
import { CaptainScoreEntry } from '@/components/scores/captain-score-entry'
import { LiveScoreBadgeWhenLive } from '@/components/scoreboard/live-score-badge-when-live'
// Badges mount only near game time: each mounted badge joins the event's
// Realtime channel, so a season of past/future rows shouldn't open a socket.
import { mayGoLiveSoon } from '@/lib/live-window'
import { GameKindBadge, ExhibitionBadge } from '@/components/schedule/game-kind-badge'
import { ScheduleFilterBar } from '@/components/events/schedule-filter-bar'
import { SchedulePhaseSummary } from '@/components/schedule/schedule-phase-summary'
import type { SchedulePhase } from '@/lib/phases'
import { fetchLeaguePlayoffGames } from '@/lib/playoff-games'
import { GameRsvpButton } from '@/components/schedule/game-rsvp-button'
import { GameAttendancePanel } from '@/components/schedule/game-attendance-panel'
import { EventRulesModal } from '@/components/events/event-rules-modal'
import { BracketView } from '@/components/bracket/bracket-view'
import type { BracketData, BracketMatchData } from '@/components/bracket/bracket-view'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { MapLink } from '@/components/ui/map-link'
import { BackLink } from '@/components/ui/back-link'
import { formatGameTime, formatDateOnly } from '@/lib/format-time'
import { EmptyState } from '@/components/ui/empty-state'
import {
  VOLLEYBALL_SPORTS,
  accumulateGameResult, emptyTeamStat, computeStreaks,
  type TeamStat as BaseTeamStat, type TeamStatTotals,
  type PtsMethod, type VolleyballMode, countsForStandings } from '@/lib/standings'
import { ChevronRight, CalendarDays, BarChart3, FileText } from 'lucide-react'
import { TeamAvatar } from '@/components/ui/team-avatar'
import { PlayerAvatar } from '@/components/ui/player-avatar'
import { EventAvatar } from '@/components/ui/event-avatar'
import { NotifyMeForm } from '@/components/events/notify-me-form'
import { freeAgentFeeCents, isPayingFreeAgent, owesOwnFee } from '@/lib/free-agent'
import { StickyRegisterBar } from '@/components/events/sticky-register-bar'
import { EventTabNav, EventTabPills } from '@/components/events/event-tabs'
import { StandingsTable } from '@/components/events/standings-table'
import { CaptainStatsEntry } from '@/components/stats/captain-stats-entry'
import { StatsLeaderboard } from '@/components/stats/stats-leaderboard'
import type { LeaderboardPlayer } from '@/components/stats/stats-leaderboard'
import { getStatDefinitions, getLeagueStatTotals } from '@/actions/stats'
import type { StatDef } from '@/actions/stats'
import { RichTextContent } from '@/components/ui/rich-text-content'
import { PdfViewerButton } from '@/components/ui/pdf-viewer-button'
import { getCurrentLiveStream } from '@/actions/live'
import { getApprovedEventMedia } from '@/actions/event-media'
import { getCuratedSocialPosts } from '@/actions/event-social'
import { EventMediaUpload } from '@/components/media/event-media-upload'
import { EventMediaGallery } from '@/components/media/event-media-gallery'
import { SocialEmbeds } from '@/components/media/social-embeds'
import { isCloudinaryConfigured, cloudinaryApiKey, CLOUD_NAME } from '@/lib/cloudinary'
import { getEnrollmentForRegistration } from '@/lib/payment-plans'
import { PlayerInstallmentSchedule } from '@/components/payments/player-installment-schedule'
import { getLeagueConfirmedResults } from '@/lib/league-results'
import { rsvpTargetId } from '@/lib/rsvp-target'
import type { Metadata } from 'next'
import { formatDollars } from '@/lib/money'
import { safeHttpUrl } from '@/lib/safe-url'
import { isEventAdmin } from '@/lib/event-access'

// The tab title and a shared link's preview name the event, not just the org.
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const org = await getCurrentOrg(await headers())
  const { data } = await createServiceRoleClient()
    .from('leagues').select('name').eq('organization_id', org.id).eq('slug', slug).is('deleted_at', null).maybeSingle()
  return { title: data?.name ?? 'Event' }
}

// ── Standings helpers ─────────────────────────────────────────────────────────

// Standings rows on this page additionally carry division/pool grouping.
interface TeamStat extends BaseTeamStat {
  division_id: string | null
  pool_id: string | null
}


// Raw game statuses read as code ("scheduled", "in_progress") — say them like people do.
function gameStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case 'completed': return 'Final'
    case 'scheduled': return 'Scheduled'
    case 'in_progress': return 'In progress'
    case 'cancelled': return 'Cancelled'
    case 'postponed': return 'Postponed'
    default: return status ? status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ') : ''
  }
}

// ── Schedule helpers ──────────────────────────────────────────────────────────

type SetScore = { home: number; away: number }

type GameRow = {
  id: string
  scheduled_at: string
  court: string | null
  status: string
  cancellation_reason?: string | null
  is_exhibition?: boolean | null
  week_number: number | null
  pool_id?: string | null
  poolName?: string | null
  isPlayoff?: boolean
  /** Bracket/tier name (e.g. "Gold") for playoff rows. */
  playoffTier?: string | null
  /** Round label (e.g. "Semifinal") for playoff rows. */
  playoffRound?: string | null
  home_team_id: string | null
  away_team_id: string | null
  home_team_label: string | null
  away_team_label: string | null
  home_team: { id: string; name: string } | { id: string; name: string }[] | null
  away_team: { id: string; name: string } | { id: string; name: string }[] | null
  game_results: {
    home_score: number | null
    away_score: number | null
    status: string
    submitted_by: string | null
    sets?: SetScore[] | null
    is_forfeit?: boolean | null
    forfeit_team_id?: string | null
  } | {
    home_score: number | null
    away_score: number | null
    status: string
    submitted_by: string | null
    sets?: SetScore[] | null
    is_forfeit?: boolean | null
    forfeit_team_id?: string | null
  }[] | null
}

function DateGroup({
  date, games, timezone, isPast, captainTeamIds, userId, sport, myTeamIds, myRsvps, captainAttendance, showWeek, showKind, leagueId,
}: {
  leagueId: string
  date: string
  games: GameRow[]
  timezone: string
  isPast: boolean
  captainTeamIds: Set<string>
  userId: string | null
  sport: string | null
  myTeamIds?: Set<string>
  myRsvps?: Map<string, 'in' | 'out'>
  captainAttendance?: Map<string, { in: number; out: number; total: number }>
  showWeek?: boolean
  /** Show a Regular Season / Pool kind badge (event has pool games). */
  showKind?: boolean
}) {
  return (
    <div>
      <p className={`text-sm font-semibold mb-2 ${isPast ? 'text-gray-500' : 'text-gray-100'}`}>{date}</p>
      <div className="space-y-2">
        {games.map((game) => {
          const homeTeam = Array.isArray(game.home_team) ? game.home_team[0] : game.home_team
          const awayTeam = Array.isArray(game.away_team) ? game.away_team[0] : game.away_team
          const result = Array.isArray(game.game_results) ? game.game_results[0] : game.game_results
          const { time: gameTime } = formatGameTime(game.scheduled_at, timezone)
          const homeTeamId = homeTeam?.id ?? game.home_team_id ?? ''
          const awayTeamId = awayTeam?.id ?? game.away_team_id ?? ''
          const isCaptainOfHome = captainTeamIds.has(homeTeamId)
          const isCaptainOfAway = captainTeamIds.has(awayTeamId)
          const isCaptain = isCaptainOfHome || isCaptainOfAway
          const submittedByOpponent = result?.submitted_by != null && result.submitted_by !== userId

          // RSVP: determine which team (if any) this player belongs to for this game
          const myTeamIdForGame = myTeamIds?.has(homeTeamId) ? homeTeamId
            : myTeamIds?.has(awayTeamId) ? awayTeamId
            : null
          const rsvpStatus = myRsvps?.get(game.id) ?? null
          const showRsvp = !!userId && !!myTeamIdForGame && !isPast
            && game.status !== 'cancelled' && game.status !== 'postponed'

          // Captain attendance panel
          const captainTeamIdForGame: string | null = captainTeamIds.has(homeTeamId) ? homeTeamId
            : captainTeamIds.has(awayTeamId) ? awayTeamId
            : null
          const attendance = captainTeamIdForGame ? (captainAttendance?.get(game.id) ?? null) : null

          const hasScore = result && result.home_score !== null && result.away_score !== null
          const homeWon = hasScore && result!.home_score! > result!.away_score!
          const awayWon = hasScore && result!.away_score! > result!.home_score!
          const isTie   = hasScore && !homeWon && !awayWon
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const isForfeit = !!(result as any)?.is_forfeit

          return (
            <div key={game.id} className={`bg-white rounded-lg border p-4 ${isPast ? 'opacity-80' : ''}`}>

              {/* ── Mobile layout: stacked teams ── */}
              <div className="md:hidden">
                {/* Meta row: time · court · week */}
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-gray-500 mb-2.5 tabular-nums">
                  <span className="font-medium text-gray-500">{gameTime}</span>
                  {game.court && <><span>·</span><span>Court {game.court}</span></>}
                  {game.week_number && showWeek && <><span>·</span><span>Wk {game.week_number}</span></>}
                  {showKind && <GameKindBadge poolName={game.poolName} isPlayoff={game.isPlayoff} className="not-italic" />}
                  <ExhibitionBadge isExhibition={game.is_exhibition} className="not-italic" />
                  {game.isPlayoff && (game.playoffTier || game.playoffRound) && (
                    <span className="text-gray-500">{[game.playoffTier, game.playoffRound].filter(Boolean).join(' · ')}</span>
                  )}
                  {isForfeit && <span className="ml-auto text-xs font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 not-italic">Forfeit</span>}
                </div>
                {/* Teams + scores */}
                <div className="space-y-1">
                  {([
                    { name: homeTeam?.name ?? game.home_team_label ?? 'TBD', score: result?.home_score ?? null, won: homeWon },
                    { name: awayTeam?.name ?? game.away_team_label ?? 'TBD', score: result?.away_score ?? null, won: awayWon },
                  ] as const).map((team, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2">
                      <span
                        className={`text-sm truncate ${team.won ? 'font-bold' : hasScore ? 'font-normal text-gray-500' : 'font-semibold'}`}
                        style={team.won ? { color: 'var(--brand-primary-ink, var(--brand-primary))' } : undefined}
                      >
                        {team.name}
                      </span>
                      {hasScore && (
                        <span
                          className={`text-sm tabular-nums shrink-0 font-semibold ${isTie ? 'text-gray-700' : !team.won ? 'text-gray-500 font-normal' : ''}`}
                          style={(!isTie && team.won) ? { color: 'var(--brand-primary-ink, var(--brand-primary))' } : undefined}
                        >
                          {team.score}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                {/* Result footer */}
                {hasScore ? (
                  <div className="mt-2 flex items-center gap-2 flex-wrap">
                    <span className={`text-xs font-medium ${result!.status === 'confirmed' ? 'text-green-700' : 'text-amber-700'}`}>
                      {result!.status === 'confirmed' ? '✓ confirmed' : 'pending confirmation'}
                    </span>
                    {result?.sets && result.sets.length > 0 && (
                      <span className="text-xs text-gray-500 tabular-nums">
                        ({result.sets.map((s: SetScore) => `${s.home}–${s.away}`).join(', ')})
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                    {game.status !== 'cancelled' && game.status !== 'postponed' && mayGoLiveSoon(game.scheduled_at) && (
                      <LiveScoreBadgeWhenLive leagueId={leagueId} gameId={game.id} scheduledAt={game.scheduled_at} />
                    )}
                    {game.status === 'cancelled' ? (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-700">Cancelled</span>
                    ) : game.status === 'postponed' ? (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">Postponed</span>
                    ) : (game.status !== 'scheduled' || isPast) ? (
                      // An upcoming game needs no "Scheduled" badge on every row.
                      <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                        game.status === 'completed' ? 'bg-gray-100 text-gray-500' : 'bg-blue-50 text-blue-600'
                      }`}>
                        {gameStatusLabel(game.status)}
                      </span>
                    ) : null}
                    {game.cancellation_reason && (game.status === 'cancelled' || game.status === 'postponed') && (
                      <span className="text-[11px] text-gray-500 italic">{game.cancellation_reason}</span>
                    )}
                  </div>
                )}
              </div>

              {/* ── Desktop layout: single row ── */}
              <div className={`hidden md:flex items-center gap-3 ${game.status === 'cancelled' || game.status === 'postponed' ? 'opacity-70' : ''}`}>
                <div className="w-14 shrink-0 text-xs text-gray-500 tabular-nums">{gameTime}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className={`text-sm ${game.status === 'cancelled' || game.status === 'postponed' ? 'line-through text-gray-500' : ''}`}>
                      {/* Home team name */}
                      <span
                        className={`font-semibold ${hasScore && !homeWon ? (isPast ? 'text-gray-500 font-normal' : 'text-gray-500 font-normal') : isPast ? 'text-gray-500' : ''}`}
                        style={(homeWon && !(game.status === 'cancelled' || game.status === 'postponed')) ? { color: 'var(--brand-primary-ink, var(--brand-primary))' } : undefined}
                      >
                        {homeTeam?.name ?? game.home_team_label ?? 'TBD'}
                      </span>
                      <span className="mx-2 font-normal text-gray-500">vs</span>
                      {/* Away team name */}
                      <span
                        className={`font-semibold ${hasScore && !awayWon ? (isPast ? 'text-gray-500 font-normal' : 'text-gray-500 font-normal') : isPast ? 'text-gray-500' : ''}`}
                        style={(awayWon && !(game.status === 'cancelled' || game.status === 'postponed')) ? { color: 'var(--brand-primary-ink, var(--brand-primary))' } : undefined}
                      >
                        {awayTeam?.name ?? game.away_team_label ?? 'TBD'}
                      </span>
                    </p>
                    {game.status === 'cancelled' && <span className="text-xs font-semibold px-1.5 py-0.5 rounded-full bg-red-100 text-red-700">Cancelled</span>}
                    {game.status === 'postponed' && <span className="text-xs font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">Postponed</span>}
                    <ExhibitionBadge isExhibition={game.is_exhibition} />
                    {isForfeit && <span className="text-xs font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">Forfeit</span>}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 text-xs text-gray-500">
                    {game.court && <span>Court {game.court}</span>}
                    {game.week_number && showWeek && <><span>·</span><span>Wk {game.week_number}</span></>}
                    {showKind && <GameKindBadge poolName={game.poolName} isPlayoff={game.isPlayoff} />}
                    {game.isPlayoff && (game.playoffTier || game.playoffRound) && (
                      <span>{[game.playoffTier, game.playoffRound].filter(Boolean).join(' · ')}</span>
                    )}
                    {game.cancellation_reason && (game.status === 'cancelled' || game.status === 'postponed') && (
                      <span className="italic">{game.cancellation_reason}</span>
                    )}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {hasScore ? (
                    <div>
                      <p className="tabular-nums text-sm font-semibold">
                        <span
                          className={`${isTie ? 'text-gray-700' : !homeWon ? 'text-gray-500 font-normal' : 'font-bold'}`}
                          style={(!isTie && homeWon) ? { color: 'var(--brand-primary-ink, var(--brand-primary))' } : undefined}
                        >
                          {result!.home_score}
                        </span>
                        <span className="mx-1 text-gray-500 font-normal">–</span>
                        <span
                          className={`${isTie ? 'text-gray-700' : !awayWon ? 'text-gray-500 font-normal' : 'font-bold'}`}
                          style={(!isTie && awayWon) ? { color: 'var(--brand-primary-ink, var(--brand-primary))' } : undefined}
                        >
                          {result!.away_score}
                        </span>
                      </p>
                      {result?.sets && result.sets.length > 0 && (
                        <p className="text-xs text-gray-500 tabular-nums mt-0.5">
                          {result.sets.map((s: SetScore) => `${s.home}–${s.away}`).join(', ')}
                        </p>
                      )}
                      <p className={`text-xs mt-0.5 ${result!.status === 'confirmed' ? 'text-green-700' : 'text-amber-700'}`}>
                        {result!.status === 'confirmed' ? '✓ confirmed' : 'pending'}
                      </p>
                    </div>
                  ) : game.status !== 'cancelled' && game.status !== 'postponed' ? (
                    <span className="inline-flex items-center gap-1.5">
                      {mayGoLiveSoon(game.scheduled_at) && <LiveScoreBadgeWhenLive leagueId={leagueId} gameId={game.id} scheduledAt={game.scheduled_at} />}
                      {(game.status !== 'scheduled' || isPast) && (
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                          game.status === 'completed' ? 'bg-gray-100 text-gray-500' : 'bg-blue-50 text-blue-600'
                        }`}>
                          {gameStatusLabel(game.status)}
                        </span>
                      )}
                    </span>
                  ) : null}
                </div>
              </div>

              {attendance && captainTeamIdForGame && (
                <GameAttendancePanel
                  gameId={game.id}
                  teamId={captainTeamIdForGame}
                  initialCounts={attendance}
                />
              )}

              {showRsvp && (
                <GameRsvpButton
                  gameId={game.id}
                  teamId={myTeamIdForGame!}
                  initialStatus={rsvpStatus}
                />
              )}

              {/* Live scoreboard for the game — captains can score courtside and
                  submit the result straight from the board. */}
              {!game.isPlayoff && isCaptain && homeTeam && awayTeam && result?.status !== 'confirmed' && game.status !== 'cancelled' && game.status !== 'postponed' && (
                <a
                  href={`/scoreboard?game=${game.id}`}
                  className="press inline-flex items-center min-h-10 text-xs font-semibold px-3 rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50"
                >
                  🔢 Open scoreboard
                </a>
              )}

              {!game.isPlayoff && isPast && isCaptain && result?.status !== 'confirmed' && game.status !== 'cancelled' && game.status !== 'postponed' && (
                <CaptainScoreEntry
                  gameId={game.id}
                  sport={sport ?? undefined}
                  homeTeamName={homeTeam?.name ?? game.home_team_label ?? 'Home'}
                  awayTeamName={awayTeam?.name ?? game.away_team_label ?? 'Away'}
                  isCaptainOfHome={isCaptainOfHome}
                  isCaptainOfAway={isCaptainOfAway}
                  existingResult={result ? {
                    homeScore: result.home_score,
                    awayScore: result.away_score,
                    status: result.status,
                    submittedByOpponent,
                    sets: result.sets ?? null,
                  } : null}
                />
              )}
              {/* Stats entry — available once score is confirmed */}
              {isPast && isCaptain && result?.status === 'confirmed' && (
                <CaptainStatsEntry
                  gameId={game.id}
                  captainTeamId={isCaptainOfHome ? (homeTeam?.id ?? game.home_team_id ?? '') : (awayTeam?.id ?? game.away_team_id ?? '')}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ tab?: string; invite?: string; mode?: string; standingsView?: string; join?: string; scheduleView?: string; scheduleTeam?: string }>
}) {
  const { slug } = await params
  const { tab: rawTab, invite: inviteToken, mode: urlMode, standingsView, join: joinParam, scheduleView, scheduleTeam } = await searchParams
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)

  const supabase = await createServerClient()
  const db = createServiceRoleClient()
  const { data: { user } } = await supabase.auth.getUser()


  const [{ data: league }, branding] = await Promise.all([
    // Note: draft events are NOT filtered out here so advertised "coming soon"
    // events can render a teaser. The gate below decides visibility.
    db.from('leagues').select('*').eq('organization_id', org.id).eq('slug', slug).is('deleted_at', null).maybeSingle(),
    getOrgBrandingCached(org.id),
  ])

  // An advertised draft event whose registration hasn't opened yet shows a public
  // "coming soon" teaser. Everything else stays hidden when draft/archived.
  const isComingSoon = !!league
    && league.status === 'draft'
    && league.advertised === true
    && (!league.registration_opens_at || new Date(league.registration_opens_at) > new Date())

  if (!league || (['draft', 'archived'].includes(league.status) && !isComingSoon)) notFound()

  // ── Coming-soon teaser (early return — none of the schedule/standings/
  //    registration logic below runs, so no draft data leaks) ──────────────────
  if (isComingSoon) {
    const tz = branding?.timezone ?? 'America/Toronto'
    const opensLabel = league.registration_opens_at
      ? new Date(league.registration_opens_at).toLocaleString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz })
      : null
    const startLabel = league.season_start_date
      ? formatDateOnly(league.season_start_date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
      : null
    return (
      <div className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--brand-bg)' }}>
        <OrgNav org={org} logoUrl={branding?.logo_url ?? null} />
        <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        <div className="max-w-2xl mx-auto w-full px-4 sm:px-6 py-12 flex-1">
          <div className="bg-white border rounded-2xl shadow-sm overflow-hidden">
            <div className="px-6 py-8 text-center" style={{ backgroundColor: 'var(--brand-secondary)', color: 'white' }}>
              <span className="inline-block text-xs font-semibold uppercase tracking-wide bg-white/20 rounded-full px-3 py-1 mb-4">Coming Soon</span>
              <div className="flex justify-center mb-3">
                <EventAvatar logoUrl={(league as any).logo_url ?? null} name={league.name} sport={league.sport ?? null} size="lg" />
              </div>
              <h1 className="text-3xl font-bold uppercase" style={{ fontFamily: 'var(--brand-heading-font)' }}>{league.name}</h1>
              {startLabel && <p className="mt-2 text-white/80 text-sm">Starts {startLabel}</p>}
            </div>
            <div className="px-6 py-6 space-y-5 text-center">
              {league.teaser_text && <p className="text-gray-600 whitespace-pre-wrap">{league.teaser_text}</p>}
              {opensLabel && (
                <p className="text-sm font-medium text-gray-900">Registration opens <span style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>{opensLabel}</span></p>
              )}
              <div className="rounded-xl bg-gray-50 border px-4 py-5">
                <p className="text-sm font-semibold text-gray-900 mb-3">Want first dibs? Get notified the moment registration opens.</p>
                <NotifyMeForm leagueId={league.id} source="coming_soon" />
              </div>
            </div>
          </div>
        </div>
        </main>
        <Footer org={org} />
      </div>
    )
  }

  const timezone = branding?.timezone ?? 'America/Toronto'
  const isPickupEvent = league.event_type === 'pickup'
  const isSessionBased = league.event_type === 'drop_in'  // pickup is always season, not session-based
  const isTeamBased = league.event_type === 'league' || league.event_type === 'tournament'
  const isSeasonPickup = isPickupEvent || (league.event_type === 'drop_in' && league.registration_mode === 'season')
  // 'both' mode (drop-in): the season pass and per-session sign-up are offered
  // side by side. isSeasonPickup stays false there, so every per-session gate
  // below behaves exactly like session mode — only the season-side gates use
  // these wider flags.
  const offersSeasonPass = isPickupEvent || (league.event_type === 'drop_in' && ['season', 'both'].includes(league.registration_mode ?? ''))
  const offersBoth = league.event_type === 'drop_in' && league.registration_mode === 'both'
  const isPrivatePickup = (isPickupEvent || isSessionBased) && league.pickup_join_policy === 'private'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dropInPriceCents: number | null = (league as any).drop_in_price_cents ?? null
  const hasDropIn = dropInPriceCents !== null

  // ── Early starts ──────────────────────────────────────────────────────────
  // Reads that need only the league, org and viewer but are used far below.
  // Starting them here lets them run alongside the batches instead of after
  // them; each is awaited where it's used. Query builders are lazy — early()
  // is what sends them. Its .catch only marks the promise handled (an early
  // exit can't leave an unhandled rejection); awaiting it still throws.
  const early = <T,>(p: PromiseLike<T>): Promise<T> => {
    const started = Promise.resolve(p)
    started.catch(() => {})
    return started
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const paymentMode: string = (league as any).payment_mode ?? 'per_player'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const maxTeams: number | null = (league as any).max_teams ?? null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const maxParticipants: number | null = (league as any).max_participants ?? null

  const capacityCountsP = early(Promise.all([
    (isTeamBased && paymentMode === 'per_team')
      ? db.from('teams').select('*', { count: 'exact', head: true })
          .eq('league_id', league.id).eq('organization_id', org.id).eq('status', 'active')
      : Promise.resolve({ count: null }),
    (paymentMode !== 'per_team' && (maxParticipants !== null || isTeamBased))
      ? db.from('registrations').select('*', { count: 'exact', head: true })
          .eq('league_id', league.id).eq('organization_id', org.id).in('status', ['pending', 'active'])
      : Promise.resolve({ count: null }),
  ]))

  // The event's teams and the viewer's registration, then the viewer's links
  // to those teams (needs only the team ids).
  const teamsAndRegP = early(Promise.all([
    isTeamBased
      ? db
          .from('teams')
          .select('id, name, color, logo_url, team_members(id, status)')
          .eq('league_id', league.id)
          .eq('organization_id', org.id)
          .eq('status', 'active')
          .order('name')
      : Promise.resolve({ data: null }),
    (user && isTeamBased)
      ? db.from('registrations').select('id, status, free_agent').eq('league_id', league.id).eq('organization_id', org.id).eq('user_id', user.id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]))
  // Player-card TV prompt: does any enabled screen for this event rotate
  // player cards, and is the viewer's card already on? Only while the event runs.
  const displayCardsP = early(user && ['registration_open', 'active'].includes(league.status ?? '')
    ? Promise.all([
        db.from('event_display_configs').select('config').eq('league_id', league.id).eq('organization_id', org.id).eq('enabled', true),
        db.from('player_bios').select('show_on_displays, hidden_by_admin').eq('organization_id', org.id).eq('user_id', user.id).maybeSingle(),
      ])
    : Promise.resolve(null))
  const myTeamLinksP = early(teamsAndRegP.then(([{ data: teams }]) => Promise.all([
    (user && teams)
      ? db.from('team_members').select('team_id').eq('user_id', user.id).in('team_id', teams.map((t: { id: string }) => t.id))
      : Promise.resolve({ data: null }),
    (user && teams)
      ? db.from('team_join_requests').select('team_id, status').eq('user_id', user.id).eq('status', 'pending').in('team_id', teams.map((t: { id: string }) => t.id))
      : Promise.resolve({ data: null }),
  ])))

  // Org admin status (visibility bypass)
  const orgMemberP = early<{ data: { role: string } | null }>(user
    ? db.from('org_members').select('role').eq('organization_id', org.id).eq('user_id', user.id).eq('status', 'active').maybeSingle()
    : Promise.resolve({ data: null }))

  // Event-specific organizers from league_organizers, falling back to the
  // first org admin.
  const organizersP = early((async () => {
    const { data: organizerRows } = await db
      .from('league_organizers')
      .select('user_id, show_contact_info')
      .eq('league_id', league.id)
      .eq('organization_id', org.id)
      .eq('status', 'active')
      .order('created_at', { ascending: true })

    const organizerEntries: { user_id: string; show_contact_info: boolean }[] = (organizerRows ?? [])
      .filter((r): r is typeof r & { user_id: string } => !!r.user_id)
      .map((r) => ({
        user_id: r.user_id,
        show_contact_info: r.show_contact_info ?? true,
      }))

    const organizerUserIds: string[] = organizerEntries.map(e => e.user_id)

    let eventOrganizers: { full_name: string | null; avatar_url: string | null; email: string | null; phone: string | null; show_contact_info: boolean }[] = []

    if (organizerUserIds.length > 0) {
      const { data: profiles } = await db
        .from('profiles')
        .select('id, full_name, avatar_url, email, phone')
        .in('id', organizerUserIds)
      // Preserve the order from league_organizers
      const profileMap = Object.fromEntries(
        (profiles ?? []).map((p: { id: string; full_name: string | null; avatar_url: string | null; email: string | null; phone: string | null }) => [p.id, p])
      )
      eventOrganizers = organizerEntries
        .map(e => {
          const p = profileMap[e.user_id]
          if (!p) return null
          return { ...p, show_contact_info: e.show_contact_info }
        })
        .filter(Boolean) as typeof eventOrganizers
    }

    if (eventOrganizers.length === 0) {
      // Backwards compat: fall back to the first org admin
      const { data: orgAdminRow } = await db
        .from('org_members')
        .select('profiles!org_members_user_id_fkey(full_name, avatar_url, email, phone)')
        .eq('organization_id', org.id)
        .eq('role', 'org_admin')
        .eq('status', 'active')
        .limit(1)
        .single()
      const fallback = orgAdminRow
        ? (Array.isArray(orgAdminRow.profiles) ? orgAdminRow.profiles[0] : orgAdminRow.profiles)
        : null
      // Fallback organizers show contact info by default
      if (fallback) eventOrganizers = [{ ...fallback, show_contact_info: true }]
    }
    return eventOrganizers
  })())

  const taxRatesP = early(getOrgTaxRatesCached(org.id))
  // This event's live stream (event-specific only; org-wide is shown by the nav)
  const liveStreamP = early(getCurrentLiveStream(org.id, league.id))

  // ── Overview batch 1 ──────────────────────────────────────────────────────
  // Five independent reads that only need league / org / user, previously run
  // one after another. Each await here is a network hop to Supabase, and this
  // stretch runs on every view of the page regardless of which tab is open.
  const [
    eventSponsors,
    hasSeasonInvite,
    hasDropInInvite,
    { data: publishedBracketMeta },
    { data: leagueDocuments },
  ] = await Promise.all([
    getEventSponsors(league.id, org.id),

    // A valid season invite for this private event.
    (isPrivatePickup && user)
      ? db
          .from('pickup_invites')
          .select('id')
          .eq('league_id', league.id)
          .eq('email', user.email!.toLowerCase())
          .eq('invite_type', 'season')
          .in('status', ['pending', 'accepted'])
          .maybeSingle()
          .then(({ data }) => !!data)
      : Promise.resolve(false),

    // A pending drop-in invite, matched by the token in the URL or by email.
    (hasDropIn && user)
      ? (() => {
          const query = db
            .from('pickup_invites')
            .select('id')
            .eq('league_id', league.id)
            .eq('invite_type', 'drop_in')
            .eq('status', 'pending')
          const q = inviteToken
            ? query.eq('token', inviteToken).maybeSingle()
            : query.eq('email', user.email!.toLowerCase()).maybeSingle()
          return q.then(({ data }) => !!data)
        })()
      : Promise.resolve(false),

    // Published bracket — only need to know whether one exists.
    isTeamBased
      ? db
          .from('brackets')
          .select('id')
          .eq('league_id', league.id)
          .eq('organization_id', org.id)
          .not('published_at', 'is', null)
          .limit(1)
          .single()
      : Promise.resolve({ data: null }),

    // Documents, fetched early so we know whether to show the tab.
    db
      .from('league_documents')
      .select('id, title, file_url, sort_order')
      .eq('league_id', league.id)
      .eq('organization_id', org.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ])

  // Lazy-generate the event's calendar subscription token (pickup/session events only).
  // One-time write; subsequent views reuse it. Surfaced to registered players below.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let calendarToken: string | null = (league as any).calendar_token ?? null
  if ((isPickupEvent || isSessionBased) && !calendarToken) {

    const { data: updatedLeague } = await db
      .from('leagues')
      .update({ calendar_token: crypto.randomUUID() })
      .eq('id', league.id)
      .select('calendar_token')
      .single()
    calendarToken = updatedLeague?.calendar_token ?? null
  }
  const calendarHost = headersList.get('host') ?? ''

  // A drop-in invite is present in the URL (may be for an unauthenticated visitor)
  const dropInInviteInUrl = urlMode === 'drop_in' && !!inviteToken
  // The return-to URL to use in login redirects from this page
  const returnPath = `/events/${slug}${inviteToken ? `?invite=${inviteToken}${urlMode ? `&mode=${urlMode}` : ''}` : ''}`

  const hasBracket = !!publishedBracketMeta
  const isInSeasonOrCompleted = league.status === 'active' || league.status === 'completed'

  const hasDocuments = (leagueDocuments ?? []).length > 0

  // Tab visibility settings (default to 'public' if columns not yet in types)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scheduleVisibility: string = (league as any).schedule_visibility ?? 'public'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const standingsVisibility: string = (league as any).standings_visibility ?? 'public'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bracketVisibility: string = (league as any).bracket_visibility ?? 'public'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const documentsVisibility: string = (league as any).documents_visibility ?? 'public'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const schedulePublished: boolean = (league as any).schedule_published ?? false

  // All possible tabs (visibility filtering happens after participant status is known, below)
  const allTeamTabs = [
    { id: 'overview', label: 'Overview', visibility: 'public' as const },
    ...(schedulePublished ? [{ id: 'schedule', label: 'Schedule', visibility: scheduleVisibility }] : []),
    { id: 'standings', label: 'Standings', visibility: standingsVisibility },
    ...(hasBracket ? [{ id: 'bracket', label: 'Playoffs', visibility: bracketVisibility }] : []),
    { id: 'media', label: 'Media', visibility: 'public' as const },
  ]

  // Tabs for in-season/completed events — team-based gets Schedule+Standings+Bracket+Rules,
  // non-team-based (pickup/drop-in) gets Overview + Rules if available
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const statsPublic: boolean = (league as any).stats_public ?? false
  // Stats tab visibility mirrors the stats_public flag — public if enabled, else members-only
  const statsVisibility = statsPublic ? 'public' as const : 'members' as const

  const inSeasonTabs = isTeamBased
    ? [
        ...(schedulePublished ? [{ id: 'schedule',  label: 'Schedule',  visibility: 'public' as const }] : []),
        { id: 'standings', label: 'Standings', visibility: 'public' as const },
        ...(hasBracket          ? [{ id: 'bracket', label: 'Playoffs', visibility: 'public' as const }] : []),
        { id: 'stats', label: 'Stats', visibility: statsVisibility },
        ...((league as any).format_content || (league as any).format_pdf_url ? [{ id: 'format', label: 'Format', visibility: 'public' as const }] : []),
        { id: 'overview', label: 'Event Info', visibility: 'public' as const },
        { id: 'media', label: 'Media', visibility: 'public' as const },
      ]
    : [
        { id: 'overview', label: 'Info',  visibility: 'public' as const },
        ...((league as any).format_content || (league as any).format_pdf_url ? [{ id: 'format', label: 'Format', visibility: 'public' as const }] : []),
        ...(league.rules_content || (league as any).rules_pdf_url ? [{ id: 'rules', label: 'Rules', visibility: 'public' as const }] : []),
        { id: 'media', label: 'Media', visibility: 'public' as const },
      ]

  // Placeholder — refined after participant status is resolved below
  const rawTabRequest = rawTab ?? (isInSeasonOrCompleted ? 'schedule' : 'overview')

  // ── Overview data ─────────────────────────────────────────────────────────

  // Sessions (pickup/drop-in)

  // ── Overview batch 2 ──────────────────────────────────────────────────────
  // Sessions, the full-pass count and the medal rows are independent of each
  // other; only the two follow-up reads below need their results.
  const [{ data: sessions }, { count: fullPassCount }, { data: podiumRows }] = await Promise.all([
    isSessionBased
      ? db
          .from('event_sessions')
          .select('id, scheduled_at, duration_minutes, capacity, location_override, notes, status, session_registrations(count)')
          .eq('league_id', league.id)
          .eq('organization_id', org.id)
          // Count only live sign-ups — leaveSession cancels rows rather than
          // deleting them, and an unfiltered embed counts the cancelled ones too.
          .eq('session_registrations.status', 'registered')
          .gte('scheduled_at', new Date().toISOString())
          .order('scheduled_at', { ascending: true })
      : Promise.resolve({ data: null }),

    // Full-pass holders attend EVERY session, so they count toward each
    // session's occupancy — mirrors the admin Sessions page.
    isSessionBased
      ? db.from('registrations')
          .select('*', { count: 'exact', head: true })
          .eq('organization_id', org.id).eq('league_id', league.id).eq('status', 'active')
          .is('session_id', null)
          .or('registration_type.eq.season,registration_type.is.null')
      : Promise.resolve({ count: 0 }),

    // Final results: the event's awarded medals.
    db
      .from('medals')
      .select('id, placement, label, team_name, team_id, medal_recipients(display_name)')
      .eq('league_id', league.id)
      .eq('organization_id', org.id),
  ])

  // When an event runs multiple sessions, each session shows its own spots-left,
  // so the event-level "Players" capacity card would be redundant/confusing.
  const hasMultipleSessions = (sessions?.length ?? 0) > 1

  // Players who register via the registration + payment flow are rows in
  // `registrations` (session_id set), not session_registrations — count both so
  // each session's "spots left" is accurate.

  // Full-pass holders: active season-type registrations (no session_id) attend
  // EVERY session, so they count toward each session's occupancy — same as the
  // admin Sessions page. (Mirrors that page's seasonRegistrantCount.)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sessionRegistrationMode: string = (league as any).registration_mode ?? 'season'
  const fullPass = fullPassCount ?? 0

  // Logos come from the live team row when it still exists; the medal's own
  // name snapshot is the fallback (and drives the avatar's initial).
  const podiumTeamIds = [...new Set(((podiumRows ?? []) as { team_id: string | null }[])
    .map((m) => m.team_id).filter((id): id is string => !!id))]

  // Each of these needs one result from batch 2, and nothing from the other.
  const [dropInCountBySession, { data: podiumTeams }] = await Promise.all([
    isSessionBased
      ? countDropInRegsBySession(db, org.id, league.id, (sessions ?? []).map((s: { id: string }) => s.id))
      : Promise.resolve(new Map<string, number>()),
    podiumTeamIds.length > 0
      ? db.from('teams').select('id, logo_url, color').in('id', podiumTeamIds)
      : Promise.resolve({ data: [] as { id: string; logo_url: string | null; color: string | null }[] }),
  ])
  const podiumTeamMeta = new Map(
    (podiumTeams ?? []).map((t) => [t.id, { logoUrl: t.logo_url ?? null, color: t.color ?? null }])
  )
  const PODIUM_ORDER: Record<string, number> = { gold: 0, silver: 1, bronze: 2, tier_champion: 3 }
  const podiumMedals: PodiumMedal[] = ((podiumRows ?? []) as {
    id: string; placement: string; label: string; team_name: string; team_id: string | null
    medal_recipients: { display_name: string }[]
  }[])
    .sort((a, b) => (PODIUM_ORDER[a.placement] ?? 9) - (PODIUM_ORDER[b.placement] ?? 9))
    .map((m) => ({
      id: m.id,
      placement: m.placement as PodiumMedal['placement'],
      label: m.label,
      teamName: m.team_name,
      logoUrl: m.team_id ? (podiumTeamMeta.get(m.team_id)?.logoUrl ?? null) : null,
      color: m.team_id ? (podiumTeamMeta.get(m.team_id)?.color ?? null) : null,
      recipients: (m.medal_recipients ?? []).map((r) => r.display_name),
    }))

  // Season-pass quote (drop-in events): what the pass costs right now. Prorated
  // when the event has proration on; the same helper prices the actual charge.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const seasonPassQuote: SeasonPassQuote | null = (offersSeasonPass && league.event_type === 'drop_in' && ((league as any).price_cents ?? 0) > 0)
    ? await getSeasonPassQuote(db, org.id, league.id, {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        fullPriceCents: (league as any).price_cents as number,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        prorate: !!(league as any).season_pass_prorate,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        floorCents: ((league as any).drop_in_price_cents as number | null) ?? null,
      })
    : null


  // ── Overview batch 3 ──────────────────────────────────────────────────────
  // This visitor's own standing in the event: three independent reads keyed on
  // the same user and league.
  const [{ data: mySessionRegs }, { data: mySeasonRegistration }, { data: myDropInRegistrations }] =
    await Promise.all([
      (isSessionBased && !isSeasonPickup && !isPickupEvent && user)
        ? db
            .from('session_registrations')
            .select('session_id')
            .eq('league_id', league.id)
            .eq('user_id', user.id)
            .eq('status', 'registered')
        : Promise.resolve({ data: null }),

      (offersSeasonPass && user)
        ? db.from('registrations').select('id, status')
            .eq('league_id', league.id).eq('organization_id', org.id).eq('user_id', user.id)
            .eq('registration_type', 'season').maybeSingle()
        : Promise.resolve({ data: null }),

      // Per-session drop-ins: the player's paid registrations, one row per
      // session, so each session knows whether they are already through the
      // waiver and payment flow.
      //
      // ACTIVE only. A 'pending' row is an unfinished checkout — someone who
      // backed out of payment isn't in the session, and showing them "Joined"
      // stranded them (it also never held a spot: the occupancy count is
      // active-only too).
      (isSessionBased && !isSeasonPickup && user)
        ? db.from('registrations').select('id, session_id, status')
            .eq('league_id', league.id).eq('organization_id', org.id).eq('user_id', user.id)
            .eq('registration_type', 'drop_in')
            .eq('status', 'active')
        : Promise.resolve({ data: null }),
    ])

  const mySessionIds = new Set((mySessionRegs ?? []).map((r: { session_id: string }) => r.session_id))

  // Build a Set of session IDs the player has already registered (and paid) for.
  const myPaidSessionIds = new Set(
    (myDropInRegistrations ?? [])
      .map((r: { session_id: string | null }) => r.session_id)
      .filter(Boolean)
  )

  // An event-level registration is required before joining sessions when the event
  // has a waiver or a drop-in fee (so waiver/payment are collected at registration time).

  const sessionRegistrationRequired = isSessionBased && !isSeasonPickup && (
    !!(league as any).waiver_version_id ||
    !!(league as any).drop_in_price_cents
  )

  // ── Live capacity counts ──────────────────────────────────────────────────
  const [{ count: registeredTeamCount }, { count: registeredPlayerCount }] = await capacityCountsP

  // ── Per-session occupancy ───────────────────────────────────────────────────
  // One source for BOTH the session cards and the event-level banner. They
  // used to be computed separately against different denominators: the banner
  // compared every registration in the league (all sessions summed) against
  // max_participants, which on a session-based event is the PER-SESSION cap —
  // so three half-full sessions read as "Event Full".
  const sessionOccupancy = new Map<string, { registeredCount: number; capacity: number | null; isFull: boolean }>()
  if (isSessionBased) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const s of (sessions ?? []) as any[]) {
      const registeredCount = fullPass
        + (sessionRegistrationMode === 'season' ? 0 : (s.session_registrations?.[0]?.count ?? 0))
        + (dropInCountBySession.get(s.id) ?? 0)
      const capacity = s.capacity ?? (sessionRegistrationMode === 'season' ? maxParticipants : null)
      sessionOccupancy.set(s.id, {
        registeredCount,
        capacity,
        isFull: capacity !== null && registeredCount >= capacity,
      })
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const openSessions = ((sessions ?? []) as any[]).filter((s) => s.status !== 'cancelled')
  const allSessionsFull = openSessions.length > 0 && openSessions.every((s) => sessionOccupancy.get(s.id)?.isFull === true)

  // A session-based event is "full" only when every upcoming session is full;
  // otherwise per-player events close at max_participants.
  const isFull = isSessionBased
    ? allSessionsFull
    : (paymentMode !== 'per_team' &&
       maxParticipants !== null &&
       (registeredPlayerCount ?? 0) >= maxParticipants)

  // Per-team events: no new teams can be created, but players can still join existing teams
  const teamsAtCapacity =
    paymentMode === 'per_team' &&
    maxTeams !== null &&
    (registeredTeamCount ?? 0) >= maxTeams

  // Urgency: ≤30% of spots remaining
  // A one-day tournament stores the same start and end — show it once.
  const endDate = league.season_end_date && league.season_end_date.slice(0, 10) !== league.season_start_date?.slice(0, 10)
    ? league.season_end_date
    : null
  const teamSpotsLeft   = maxTeams        !== null ? maxTeams        - (registeredTeamCount  ?? 0) : null
  const playerSpotsLeft = (!isSessionBased && maxParticipants !== null) ? maxParticipants - (registeredPlayerCount ?? 0) : null
  const teamUrgent   = !teamsAtCapacity  && teamSpotsLeft   !== null && maxTeams        !== null && teamSpotsLeft   <= Math.ceil(maxTeams        * 0.30)
  const playerUrgent = !isFull           && playerSpotsLeft !== null && maxParticipants !== null && playerSpotsLeft <= Math.ceil(maxParticipants * 0.30)

  // Teams list (for open-registration team events)
  const canJoinTeam = isTeamBased && league.team_join_policy !== 'admin_only'

  const [{ data: teams }, { data: myRegistration }] = await teamsAndRegP
  const [{ data: myMemberships }, { data: myRequests }] = await myTeamLinksP

  const myTeamIds = new Set<string>(myMemberships?.map((m: { team_id: string }) => m.team_id) ?? [])
  const myRequestTeamIds = new Set<string>(myRequests?.map((r: { team_id: string }) => r.team_id) ?? [])

  // Fetch payment plan enrollment for the player's registration (if any)
  let myEnrollment: Awaited<ReturnType<typeof getEnrollmentForRegistration>> = null
  if (myRegistration?.id) {
    myEnrollment = await getEnrollmentForRegistration(myRegistration.id)
  }

  // Fetch any pending offline payment for this player on this league
  // Used to show a reminder notice beneath the "✓ You're registered" banner.

  let myPendingPayment: { payment_method: string; amount_cents: number; currency: string } | null = null
  // Per-team leagues: individuals never owe the league fee, so a personal
  // pending row is an artifact — only the team payment (below) counts. A free
  // agent is the exception: they pay their own.
  const iAmFreeAgent = isPayingFreeAgent(league, myRegistration)
  if (user && myRegistration?.id && !myEnrollment && owesOwnFee(league, myRegistration)) {

    const { data: pmtRow } = await db
      .from('payments')
      .select('payment_method, amount_cents, currency')
      .eq('organization_id', org.id)
      .eq('user_id', user.id)
      .eq('league_id', league.id)
      .eq('status', 'pending')
      .in('payment_method', ['cash', 'etransfer', 'cheque', 'other'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    // payment_method non-null in practice — the query filters IN ('cash', …)
    myPendingPayment = pmtRow ? { ...pmtRow, payment_method: pmtRow.payment_method ?? 'cash' } : null
  }
  // Also check for a per-team pending payment (captain scenario). A team with
  // ANY paid row owes nothing — stale pending duplicates must not banner
  // (same prefer-paid rule as the ledgers) — and check every team the user is
  // on in this league, not an arbitrary first membership.
  if (user && isTeamBased && paymentMode === 'per_team' && !myPendingPayment && myTeamIds.size > 0) {

    const { data: teamPmtRows } = await db
      .from('payments')
      .select('team_id, status, payment_method, amount_cents, currency')
      .eq('organization_id', org.id)
      .in('team_id', [...myTeamIds])
      .eq('league_id', league.id)
      .eq('payment_type', 'team')
    const paidTeams = new Set(
      (teamPmtRows ?? [])
        .filter((pmt) => pmt.status === 'paid' || pmt.status === 'manual')
        .map((pmt) => pmt.team_id)
    )
    const pendingRow = (teamPmtRows ?? []).find((pmt) =>
      pmt.status === 'pending' &&
      ['cash', 'etransfer', 'cheque'].includes(pmt.payment_method ?? '') &&
      !paidTeams.has(pmt.team_id)
    )
    myPendingPayment = pendingRow
      ? { payment_method: pendingRow.payment_method ?? 'cash', amount_cents: pendingRow.amount_cents, currency: pendingRow.currency }
      : null
  }

  // Also check org admin status for visibility bypass

  const { data: orgMember } = await orgMemberP
  const isOrgAdmin = ['org_admin', 'league_admin'].includes(orgMember?.role ?? '') && await isEventAdmin(org, { league: league.id })

  // ── Team join policy: can this user self-register? ────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const joinPolicy = (league as any).team_join_policy as string | null
  // For captain_invite leagues: check if the user already has a membership or pending invitation

  let hasTeamAccess = false
  if (user && !isOrgAdmin && joinPolicy === 'captain_invite' && teams) {
    const tIds = teams.map((t: { id: string }) => t.id)
    if (tIds.length > 0) {
      const [{ data: mem }, { data: inv }] = await Promise.all([
        db.from('team_members').select('id').eq('user_id', user.id).in('team_id', tIds).eq('status', 'active').limit(1).maybeSingle(),
        user.email

          ? db.from('team_invitations').select('id').in('team_id', tIds).eq('invited_email', user.email.toLowerCase()).eq('status', 'pending').limit(1).maybeSingle()
          : Promise.resolve({ data: null }),
      ])
      hasTeamAccess = !!(mem || inv)
    }
  }
  // Self-registration is blocked when:
  //   admin_only — no self-service at all (org admins bypass this)
  //   captain_invite — blocked unless the user has an invite or existing membership
  const selfRegBlocked = !isOrgAdmin && (
    joinPolicy === 'admin_only' ||
    (joinPolicy === 'captain_invite' && !hasTeamAccess && !!myTeamIds && myTeamIds.size === 0)
  )

  // A participant is anyone with a registration OR a team membership in this league
  const isParticipant = isOrgAdmin || !!myRegistration || myTeamIds.size > 0 || !!mySeasonRegistration || mySessionIds.size > 0

  const eventOrganizers = await organizersP

  // Players (not admins just looking) whose card isn't on the event's screens yet.
  const displayCards = await displayCardsP
  const isPlayerHere = !!myRegistration || myTeamIds.size > 0 || !!mySeasonRegistration || mySessionIds.size > 0
  const myDisplayBio = displayCards?.[1].data ?? null
  const showDisplayCardNudge = !!displayCards && isPlayerHere
    && (displayCards[0].data ?? []).some((r) => displayShowsBios(r.config))
    && !myDisplayBio?.show_on_displays && !myDisplayBio?.hidden_by_admin

  // Filter tabs by visibility — restricted tabs are hidden from non-participants
  const tabs = isInSeasonOrCompleted
    ? inSeasonTabs
    : isTeamBased
      ? allTeamTabs.filter((t) => t.visibility === 'public' || isParticipant)
      : [{ id: 'overview', label: 'Overview', visibility: 'public' as const }]

  const validTabIds = tabs.map((t) => t.id)
  // Only use 'schedule' as the default if it's actually a valid tab (not the case for pickup/drop-in)
  const defaultTab = (isInSeasonOrCompleted && validTabIds.includes('schedule')) ? 'schedule' : 'overview'
  const activeTab = validTabIds.includes(rawTabRequest) ? rawTabRequest : defaultTab

  const isOpen = league.status === 'registration_open' || league.status === 'active'
  const isRegOpen = league.status === 'registration_open'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const earlyBirdPriceCents: number | null = (league as any).early_bird_price_cents ?? null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const earlyBirdDeadline: string | null = (league as any).early_bird_deadline ?? null
  const earlyBirdActive = earlyBirdPriceCents != null && earlyBirdDeadline != null && new Date() < new Date(earlyBirdDeadline)
  // Drop-in / pickup events keep their fee in drop_in_price_cents (season price
  // is often 0), so fall back to it for the headline price.
  const baseRegPrice = league.price_cents > 0 ? league.price_cents : (dropInPriceCents ?? 0)
  const effectiveRegPrice = earlyBirdActive ? earlyBirdPriceCents! : baseRegPrice
  // Sales tax: name it wherever a price shows — never a surprise at checkout
  const regTaxSuffix = taxSuffix(await taxRatesP, 'registrations')
  const withTax = (label: string) => regTaxSuffix ? `${label} ${regTaxSuffix}` : label
  const priceUnit = paymentMode === 'per_team' ? ' / team' : ' / player'
  const price = effectiveRegPrice === 0 ? 'Free' : withTax(`${formatDollars(effectiveRegPrice)} ${league.currency?.toUpperCase()}${priceUnit}${earlyBirdActive ? ' (Early Bird)' : ''}`)
  const freeAgentFee = freeAgentFeeCents(league)
  const freeAgentPrice = freeAgentFee > 0 ? withTax(`${formatDollars(freeAgentFee)} ${league.currency?.toUpperCase()}`) : null
  const dropInPriceLabel = dropInPriceCents !== null
    ? (dropInPriceCents === 0 ? 'Free drop-in' : withTax(`${formatDollars(dropInPriceCents)} drop-in`))
    : null

  // Sticky register bar — shown on mobile overview tab when registration is open and user isn't registered
  const stickyBar: { href: string; label: string } | null =
    activeTab === 'overview'
      ? isTeamBased && !myRegistration && isOpen && !isFull && !selfRegBlocked
        ? teamsAtCapacity
          ? { href: `/register/${league.slug}`, label: 'Join a Team →' }
          : { href: `/register/${league.slug}`, label: 'Register Now' }
        : offersSeasonPass && !mySeasonRegistration && isRegOpen && !isFull && (!isPrivatePickup || hasSeasonInvite)
        ? { href: `/register/${league.slug}`, label: 'Register for the Season' }
        : null
      : null

  // ── Schedule tab data ─────────────────────────────────────────────────────

  let games: GameRow[] = []
  let schedulePhaseList: { week_number: number; phase: SchedulePhase }[] = []
  const captainTeamIds = new Set<string>()
  const myRsvps = new Map<string, 'in' | 'out'>()
  const captainAttendance = new Map<string, { in: number; out: number; total: number }>()

  if (activeTab === 'schedule' && isTeamBased) {

    // Games, pools, phases, the published playoff games and the viewer's
    // captaincies are independent — one round trip.
    const [{ data: gamesData }, { data: poolRows }, { data: weekPhaseRows }, playoffGames, { data: captainships }] = await Promise.all([

      db
        .from('games')
        .select(`
          id, scheduled_at, court, status, cancellation_reason, is_exhibition, week_number, pool_id,
          home_team_id, away_team_id,
          home_team_label, away_team_label,
          home_team:teams!games_home_team_id_fkey(id, name),
          away_team:teams!games_away_team_id_fkey(id, name),
          game_results(home_score, away_score, status, submitted_by, sets, is_forfeit, forfeit_team_id)
        `)
        .eq('organization_id', org.id)
        .eq('league_id', league.id)
        .order('scheduled_at', { ascending: true }),

      db.from('pools').select('id, name').eq('league_id', league.id).eq('organization_id', org.id),

      db.from('week_phases').select('week_number, phase').eq('league_id', league.id).eq('organization_id', org.id).order('week_number', { ascending: true }),

      fetchLeaguePlayoffGames(db, org.id, league.id),

      user
        ? db.from('team_members').select('team_id')
            .eq('organization_id', org.id).eq('user_id', user.id).eq('role', 'captain').eq('status', 'active')
        : Promise.resolve({ data: null }),
    ])
    for (const c of captainships ?? []) captainTeamIds.add(c.team_id)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const poolNameById = new Map<string, string>((poolRows ?? []).map((p: any) => [p.id as string, p.name as string]))
    schedulePhaseList = (weekPhaseRows ?? []) as { week_number: number; phase: SchedulePhase }[]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const regularGames = ((gamesData ?? []) as any[]).map((g: any) => ({
      ...g,
      poolName: g.pool_id ? (poolNameById.get(g.pool_id) ?? null) : null,
    })) as unknown as GameRow[]

    // Merge in published playoff bracket games as read-only schedule rows.
    const playoffRows: GameRow[] = playoffGames
      .filter((pg) => !!pg.scheduledAt)
      .map((pg) => ({
        id: pg.matchId,
        scheduled_at: pg.scheduledAt as string,
        court: pg.court,
        status: pg.status === 'completed' ? 'completed' : 'scheduled',
        cancellation_reason: null,
        week_number: null,
        pool_id: null,
        poolName: null,
        isPlayoff: true,
        playoffTier: pg.bracketName,
        playoffRound: pg.roundLabel,
        home_team_id: pg.team1Id,
        away_team_id: pg.team2Id,
        home_team_label: pg.team1Name,
        away_team_label: pg.team2Name,
        home_team: pg.team1Id ? { id: pg.team1Id, name: pg.team1Name } : null,
        away_team: pg.team2Id ? { id: pg.team2Id, name: pg.team2Name } : null,
        game_results: (pg.score1 != null && pg.score2 != null)
          ? { home_score: pg.score1, away_score: pg.score2, status: 'confirmed', submitted_by: null, sets: pg.sets }
          : null,
      }))

    games = [...regularGames, ...playoffRows].sort((a, b) =>
      a.scheduled_at < b.scheduled_at ? -1 : a.scheduled_at > b.scheduled_at ? 1 : 0,
    )

    if (user && games.length > 0) {
      const captainTeamIdArray = [...captainTeamIds]

      // The viewer's RSVPs, plus — for teams they captain — roster sizes and
      // team-wide RSVPs for the attendance counts. One round trip.
      // Playoff rows are bracket matches: their RSVPs live in bracket_match_id
      // (migration 212), so each RSVP read runs once per column.
      const regularIds = games.filter((g) => !g.isPlayoff).map((g) => g.id)
      const matchIds = games.filter((g) => g.isPlayoff).map((g) => g.id)
      const noRows = Promise.resolve({ data: null })
      const [{ data: myGameRsvps }, { data: myMatchRsvps }, { data: teamMemberRows }, { data: teamGameRsvps }, { data: teamMatchRsvps }] = await Promise.all([
        regularIds.length > 0
          ? db.from('game_rsvps').select('game_id, bracket_match_id, status').eq('user_id', user.id).in('game_id', regularIds)
          : noRows,
        matchIds.length > 0
          ? db.from('game_rsvps').select('game_id, bracket_match_id, status').eq('user_id', user.id).in('bracket_match_id', matchIds)
          : noRows,

        captainTeamIdArray.length > 0
          ? db.from('team_members').select('team_id').in('team_id', captainTeamIdArray).eq('status', 'active')
          : noRows,

        captainTeamIdArray.length > 0 && regularIds.length > 0
          ? db.from('game_rsvps').select('game_id, bracket_match_id, team_id, status').in('team_id', captainTeamIdArray).in('game_id', regularIds)
          : noRows,
        captainTeamIdArray.length > 0 && matchIds.length > 0
          ? db.from('game_rsvps').select('game_id, bracket_match_id, team_id, status').in('team_id', captainTeamIdArray).in('bracket_match_id', matchIds)
          : noRows,
      ])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const teamRsvpRows = [...(teamGameRsvps ?? []), ...(teamMatchRsvps ?? [])].map((r: any) => ({ ...r, game_id: rsvpTargetId(r) }))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of [...(myGameRsvps ?? []), ...(myMatchRsvps ?? [])] as any[]) {
        const id = rsvpTargetId(r)
        if (id) myRsvps.set(id, r.status as 'in' | 'out')
      }

      // ── Captain attendance counts ──────────────────────────────────────────
      if (captainTeamIds.size > 0) {
        // Build team size map: teamId → count
        const teamSizeMap = new Map<string, number>()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const row of (teamMemberRows ?? []) as any[]) {
          teamSizeMap.set(row.team_id, (teamSizeMap.get(row.team_id) ?? 0) + 1)
        }

        // Build per-game RSVP counts (all team members, not just the captain)
        const rsvpByGame = new Map<string, { in: number; out: number }>()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const r of (teamRsvpRows ?? []) as any[]) {
          if (!rsvpByGame.has(r.game_id)) rsvpByGame.set(r.game_id, { in: 0, out: 0 })
          const e = rsvpByGame.get(r.game_id)!
          if (r.status === 'in') e.in++
          else if (r.status === 'out') e.out++
        }

        // For each game, resolve the captain's team and attach counts
        for (const game of games) {
          const homeTeamObj = Array.isArray(game.home_team) ? game.home_team[0] : game.home_team
          const awayTeamObj = Array.isArray(game.away_team) ? game.away_team[0] : game.away_team
          const hId = homeTeamObj?.id ?? game.home_team_id ?? ''
          const aId = awayTeamObj?.id ?? game.away_team_id ?? ''
          const captainTeamId = captainTeamIds.has(hId) ? hId : captainTeamIds.has(aId) ? aId : null
          if (!captainTeamId) continue
          const total = teamSizeMap.get(captainTeamId) ?? 0
          const counts = rsvpByGame.get(game.id) ?? { in: 0, out: 0 }
          captainAttendance.set(game.id, { in: counts.in, out: counts.out, total })
        }
      }
    }
  }

  // ── Standings tab data ────────────────────────────────────────────────────

  let standingsTeams: TeamStat[] = []
  let divisions: { id: string; name: string; sort_order: number }[] = []
  let pools: { id: string; name: string; sort_order: number }[] = []
  let poolStandingsTeams: TeamStat[] = []
  // Cross-pool overall ranking (all games), matching the admin standings tab.
  let overallStandingsTeams: TeamStat[] = []
  let standingsPtsMethod: PtsMethod = 'wins'
  let standingsVolleyballMode: VolleyballMode = 'match_based'
  let hasRegularSeasonGames = false
  let hasPoolGames = false

  if (activeTab === 'standings' && isTeamBased) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leagueSport: string = (league as any).sport ?? ''
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leaguePtsMethod: PtsMethod = ((league as any).standings_pts_method ?? 'wins') as PtsMethod
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leagueVolleyballMode: VolleyballMode = ((league as any).volleyball_standings_mode ?? 'match_based') as VolleyballMode
    const isVolleyballLeague = VOLLEYBALL_SPORTS.has(leagueSport)


    const [{ data: teamsData }, { data: divsData }, { data: poolsData }, { data: resultsData }] = await Promise.all([
      db.from('teams').select('id, name, division_id, pool_id, logo_url, color').eq('league_id', league.id).eq('organization_id', org.id).eq('status', 'active'),
      db.from('divisions').select('id, name, sort_order').eq('league_id', league.id).eq('organization_id', org.id).order('sort_order'),
      db.from('pools').select('id, name, sort_order').eq('league_id', league.id).eq('organization_id', org.id).order('sort_order'),
      getLeagueConfirmedResults(db, org.id, league.id).then((data) => ({ data })),
    ])

    divisions = (divsData ?? []).map((d) => ({ ...d, sort_order: d.sort_order ?? 0 }))
    pools = (poolsData ?? []).map((p) => ({ ...p, sort_order: p.sort_order ?? 0 }))

    const record = new Map<string, TeamStatTotals>()
    const poolRecord = new Map<string, TeamStatTotals>()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const streakGames: any[] = []
    // combinedRecord = all games (regular + pool) → drives the overall cross-pool table
    const combinedRecord = new Map<string, TeamStatTotals>()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leagueTeamIds = new Set<string>((teamsData ?? []).map((t: any) => t.id as string))

    for (const r of resultsData ?? []) {
      const game = Array.isArray(r.game) ? r.game[0] : r.game
      if (!game || game.status !== 'completed' || game.league_id !== league.id) continue
      if (!countsForStandings(game)) continue // exhibition
      const { home_team_id: ht, away_team_id: at, pool_id: gamePool } = game
      if (!ht || !at || !leagueTeamIds.has(ht) || !leagueTeamIds.has(at)) continue

      const input = {
        homeTeamId: ht, awayTeamId: at,
        homeScore: r.home_score, awayScore: r.away_score,
        sets: r.sets as { home: number; away: number }[] | null,
        isForfeit: r.is_forfeit, forfeitTeamId: r.forfeit_team_id,
      }
      accumulateGameResult(gamePool ? poolRecord : record, input, isVolleyballLeague)
      accumulateGameResult(combinedRecord, input, isVolleyballLeague)
      streakGames.push({ ...input, scheduledAt: game.scheduled_at ?? '' })
    }
    // Trailing W/L/T runs across all games (pool + regular — one story per team)
    const streaks = computeStreaks(streakGames)

    hasRegularSeasonGames = record.size > 0
    hasPoolGames = poolRecord.size > 0

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    standingsTeams = (teamsData ?? []).map((t: any) => ({
      id: t.id, name: t.name,
      logoUrl: t.logo_url ?? null,
      color: t.color ?? null,
      division_id: t.division_id ?? null,
      pool_id: t.pool_id ?? null,
      ...(record.get(t.id) ?? emptyTeamStat()),
      streak: streaks.get(t.id) ?? null,
    }))
    poolStandingsTeams = (teamsData ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((t: any) => t.pool_id)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((t: any) => ({
        id: t.id, name: t.name,
        logoUrl: t.logo_url ?? null,
        color: t.color ?? null,
        division_id: t.division_id ?? null,
        pool_id: t.pool_id ?? null,
        ...(poolRecord.get(t.id) ?? emptyTeamStat()),
        streak: streaks.get(t.id) ?? null,
      }))
    overallStandingsTeams = (teamsData ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((t: any) => t.pool_id)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((t: any) => ({
        id: t.id, name: t.name,
        logoUrl: t.logo_url ?? null,
        color: t.color ?? null,
        division_id: t.division_id ?? null,
        pool_id: t.pool_id ?? null,
        ...(combinedRecord.get(t.id) ?? emptyTeamStat()),
        streak: streaks.get(t.id) ?? null,
      }))
    standingsPtsMethod = leaguePtsMethod
    standingsVolleyballMode = leagueVolleyballMode
  }

  // ── Bracket tab data ─────────────────────────────────────────────────────

  // ── Stats tab data ────────────────────────────────────────────────────────
  let statDefs: StatDef[] = []
  let leaderboardPlayers: LeaderboardPlayer[] = []

  if (activeTab === 'stats' && isTeamBased) {
    const sport: string = (league as any).sport ?? '' // eslint-disable-line @typescript-eslint/no-explicit-any
    const [defs, totals] = await Promise.all([
      getStatDefinitions(org.id, sport),
      getLeagueStatTotals(league.id, org.id),
    ])
    statDefs = defs

    if (Object.keys(totals).length > 0) {
      // Fetch profiles + team names for players that have stats
      const userIds = Object.keys(totals)
      const [{ data: profiles }, { data: teamMembersForStats }] = await Promise.all([
        db
          .from('profiles')
          .select('id, full_name, avatar_url')
          .in('id', userIds),
        db
          .from('team_members')
          .select('user_id, team_id, teams!team_members_team_id_fkey(name)')
          .eq('organization_id', org.id)
          .in('user_id', userIds)
          .in('team_id', (teams ?? []).map((t: { id: string }) => t.id)),
      ])

      const profileMap = new Map(
        (profiles ?? []).map(p => [p.id, { name: p.full_name ?? 'Unknown', avatarUrl: p.avatar_url ?? null }])
      )
      const teamNameMap = new Map(
        (teamMembersForStats ?? []).map(tm => {
          const t = Array.isArray(tm.teams) ? tm.teams[0] : tm.teams
          return [tm.user_id, t?.name ?? '']
        })
      )

      leaderboardPlayers = userIds.map(userId => ({
        userId,
        name: profileMap.get(userId)?.name ?? 'Unknown',
        avatarUrl: profileMap.get(userId)?.avatarUrl ?? null,
        teamName: teamNameMap.get(userId) ?? '',
        totals: totals[userId] ?? {},
      }))
    }
  }

  let allBracketData: BracketData[] = []

  if (activeTab === 'bracket' && hasBracket) {
    // Fetch ALL published brackets for this league (one per tier)

    const [{ data: rawBrackets }, { data: bracketTeams }] = await Promise.all([db
      .from('brackets')
      .select(`
        id, name, bracket_size, bracket_type, round_names, third_place_game, status, published_at,
        bracket_matches(
          id, round_number, match_number,
          team1_id, team2_id, team1_label, team2_label,
          team1_seed, team2_seed,
          is_bye, winner_team_id, score1, score2, sets, status,
          winner_to_match_id, medal_match, scheduled_at, court, notes
        )
      `)
      .eq('league_id', league.id)
      .eq('organization_id', org.id)
      .not('published_at', 'is', null)
      .order('created_at', { ascending: true }),
    // Every team in the event, any status — a bracket can name a team that
    // has since been deactivated.
    db
      .from('teams')
      .select('id, name, logo_url, color')
      .eq('league_id', league.id)
      .eq('organization_id', org.id),
    ])

    if (rawBrackets && rawBrackets.length > 0) {
      const teamNameMap = new Map((bracketTeams ?? []).map((t) => [t.id, t.name]))
      const teamMetaMap = new Map(
        (bracketTeams ?? []).map((t) => [t.id, { logoUrl: t.logo_url ?? null, color: t.color ?? null }])
      )

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      allBracketData = rawBrackets.map((rawBracket: any) => ({
        id: rawBracket.id,
        name: rawBracket.name,
        bracketSize: rawBracket.bracket_size,
        bracketType: (['double_elimination', 'all_play', 'custom'].includes(rawBracket.bracket_type ?? '') ? rawBracket.bracket_type : 'single_elimination') as 'single_elimination' | 'double_elimination' | 'all_play' | 'custom',
        roundNames: (rawBracket.round_names as Record<string, string> | null) ?? null,
        thirdPlaceGame: rawBracket.third_place_game,
        status: rawBracket.status,
        matches: (rawBracket.bracket_matches ?? []).map((m: {
          id: string; round_number: number; match_number: number;
          team1_id: string|null; team2_id: string|null;
          team1_label: string|null; team2_label: string|null;
          team1_seed: number|null; team2_seed: number|null;
          is_bye: boolean; winner_team_id: string|null; score1: number|null; score2: number|null;
          sets?: {s1:number;s2:number}[]|null;
          status: string; winner_to_match_id: string|null; medal_match?: string|null; scheduled_at: string|null; court: string|null; notes: string|null;
        }): BracketMatchData => ({
          id: m.id,
          roundNumber: m.round_number,
          matchNumber: m.match_number,
          team1Id: m.team1_id,
          team2Id: m.team2_id,
          team1Name: m.team1_id ? (teamNameMap.get(m.team1_id) ?? null) : null,
          team2Name: m.team2_id ? (teamNameMap.get(m.team2_id) ?? null) : null,
          team1LogoUrl: m.team1_id ? (teamMetaMap.get(m.team1_id)?.logoUrl ?? null) : null,
          team1Color: m.team1_id ? (teamMetaMap.get(m.team1_id)?.color ?? null) : null,
          team2LogoUrl: m.team2_id ? (teamMetaMap.get(m.team2_id)?.logoUrl ?? null) : null,
          team2Color: m.team2_id ? (teamMetaMap.get(m.team2_id)?.color ?? null) : null,
          team1Label: m.team1_label ?? null,
          team2Label: m.team2_label ?? null,
          team1Seed: m.team1_seed,
          team2Seed: m.team2_seed,
          isBye: m.is_bye,
          winnerTeamId: m.winner_team_id,
          score1: m.score1,
          score2: m.score2,
          sets: m.sets ?? null,
          status: m.status as BracketMatchData['status'],
          scheduledAt: m.scheduled_at,
          court: m.court,
          notes: m.notes,
          winnerToMatchId: m.winner_to_match_id,
          loserToMatchId: null,
          medalMatch: (m.medal_match as 'gold' | 'bronze' | null) ?? null,
          gameId: null,
        })),
      }))
    }
  }

  // ── Schedule grouping ─────────────────────────────────────────────────────

  const now = new Date()

  // Team filter options (every team that appears in the schedule), sorted by name.
  const scheduleTeamMap = new Map<string, string>()
  for (const g of games) {
    const home = Array.isArray(g.home_team) ? g.home_team[0] : g.home_team
    const away = Array.isArray(g.away_team) ? g.away_team[0] : g.away_team
    if (home?.id && home.name) scheduleTeamMap.set(home.id, home.name)
    if (away?.id && away.name) scheduleTeamMap.set(away.id, away.name)
  }
  const scheduleTeamOptions = Array.from(scheduleTeamMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))

  // Apply the team filter (if any) before grouping.
  const teamFilter = scheduleTeam && scheduleTeamMap.has(scheduleTeam) ? scheduleTeam : 'all'
  const scheduleGames = teamFilter === 'all'
    ? games
    : games.filter((g) => g.home_team_id === teamFilter || g.away_team_id === teamFilter)

  const byDate = new Map<string, GameRow[]>()
  for (const game of scheduleGames) {
    const { date } = formatGameTime(game.scheduled_at, timezone)
    if (!byDate.has(date)) byDate.set(date, [])
    byDate.get(date)!.push(game)
  }
  const dateGroups = Array.from(byDate.entries())
  const upcomingGroups = dateGroups.filter(([, g]) => new Date(g[0].scheduled_at) >= now)
  const pastGroups = dateGroups.filter(([, g]) => new Date(g[0].scheduled_at) < now)
  // Default to Upcoming, unless there are no upcoming games (season over) → Results.
  const activeScheduleView: 'upcoming' | 'results' =
    scheduleView === 'results' || (scheduleView !== 'upcoming' && upcomingGroups.length === 0 && pastGroups.length > 0)
      ? 'results'
      : 'upcoming'
  // Surface the kind badge (Regular Season / Pool / Playoff) when the schedule
  // actually mixes kinds.
  const scheduleHasPools = games.some((g) => !!g.poolName || !!g.isPlayoff)

  // ── Render ────────────────────────────────────────────────────────────────

  const eventLive = await liveStreamP
  const eventLiveStream = eventLive && eventLive.league_id ? eventLive : null

  // Media tab — approved uploads + curated social posts (fetched only on the tab)
  const [eventMedia, curatedSocial] = activeTab === 'media'
    ? await Promise.all([getApprovedEventMedia(league.id), getCuratedSocialPosts(league.id)])
    : [[], []]
  const cloudinaryReady = isCloudinaryConfigured()
  const cloudinaryKey = cloudinaryReady ? cloudinaryApiKey() : ''

  return (
    <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <OrgNav org={org} logoUrl={branding?.logo_url ?? null} />
      <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">

      {eventLiveStream && (
        <a href={safeHttpUrl(eventLiveStream.url) ?? '#'} target="_blank" rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 bg-red-600 text-white text-sm font-semibold py-1.5 px-4 hover:bg-red-700 transition-colors">
          <span className="relative flex h-2.5 w-2.5">
            <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white" />
          </span>
          🔴 This event is live{eventLiveStream.title ? ` — ${eventLiveStream.title}` : ''} · Watch →
        </a>
      )}

      {/* ── Event header ── */}
      <div style={{ background: 'linear-gradient(135deg, var(--brand-secondary), color-mix(in srgb, var(--brand-secondary) 72%, black))', color: 'white' }}>
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-6 pb-5">
          <BackLink fallbackHref="/events" fallbackLabel="All Events" />
          <div className="flex items-center gap-4 mt-2">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {(league as any).logo_url && (
              <EventAvatar
                logoUrl={(league as any).logo_url}
                name={league.name}
                sport={league.sport ?? null}
                size="lg"
                className="shrink-0 shadow-sm"
              />
            )}
            <h1 className="text-3xl sm:text-4xl font-bold uppercase" style={{ fontFamily: 'var(--brand-heading-font)' }}>
              {league.name}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3 mt-3">
            <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${
              isRegOpen ? 'bg-green-400/20 text-green-200' : 'bg-white/10 text-white/70'
            }`}>
              {isRegOpen ? 'Open for Registration' : league.status === 'active' ? 'In Season' : league.status === 'completed' ? 'Completed' : league.status}
            </span>
            {league.sport && (
              <span className="text-sm opacity-70 capitalize">{league.sport.replace(/_/g, ' ')}</span>
            )}
            {league.season_start_date && (
              <span className="text-sm opacity-70">
                {formatDateOnly(league.season_start_date, endDate ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })}
                {endDate ? ` – ${formatDateOnly(endDate, { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
              </span>
            )}
            {((league.status === 'registration_open' && !teamsAtCapacity) || isOrgAdmin) && (
              <>
                <span className="text-sm font-semibold" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>{price}</span>
                {dropInPriceLabel && (
                  <span className="text-sm text-white/60">{dropInPriceLabel}</span>
                )}
              </>
            )}
            {freeAgentPrice && league.team_join_policy !== 'admin_only' && league.status === 'registration_open' && (
              <span className="text-sm text-white/80">Free agents: {freeAgentPrice}</span>
            )}
            {teamsAtCapacity && !isOrgAdmin && (league.status === 'registration_open' || league.status === 'active') && (
              <span className="text-sm text-amber-300 font-medium">🙋 Players can still join a team</span>
            )}
          </div>
        </div>
      </div>

      {/* ── Event info strip (in-season / completed only) ── */}
      {isInSeasonOrCompleted && (
        <div className="bg-white border-b">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 space-y-2">
            {/* Two lines, not the whole description: during the season people
                come for the schedule and standings, and a long description
                pushed the tabs ~900px down on a phone. The full text is the
                Event Info tab (where this strip hides it, being the same text). */}
            {league.description && activeTab !== 'overview' && (
              <div>
                <div className="relative max-h-[2.6rem] overflow-hidden">
                  <RichTextContent content={league.description} className="text-sm text-gray-600" />
                  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-4 bg-gradient-to-t from-white to-transparent" />
                </div>
                {validTabIds.includes('overview') && (
                  <Link href={`/events/${slug}?tab=overview`} scroll={false} className="inline-flex items-center min-h-8 text-sm font-semibold text-brand-ink">
                    More about this event →
                  </Link>
                )}
              </div>
            )}
            {(league.season_start_date || league.age_group || league.venue_name ||
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (league as any).skill_level || (league as any).officiated || (league as any).days_of_week?.length) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                {league.season_start_date && (
                  <span>
                    {formatDateOnly(league.season_start_date, { month: 'short', day: 'numeric', year: 'numeric' })}
                    {endDate && ` – ${formatDateOnly(endDate, { month: 'short', day: 'numeric', year: 'numeric' })}`}
                  </span>
                )}
                {league.age_group && <span>{league.age_group}</span>}
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {(league as any).skill_level && (
                  <span className="capitalize">{(league as any).skill_level}</span>
                )}
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {(league as any).officiated && (
                  <span>{(league as any).officiated === 'referee' ? 'Referee' : 'Self-officiated'}</span>
                )}
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {(league as any).days_of_week?.length > 0 && (
                  <span>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {((league as any).days_of_week as string[])
                      .map((d) => d.charAt(0).toUpperCase() + d.slice(1))
                      .join(' / ')}
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {((league as any).game_start_time || (league as any).game_end_time) && (() => {

                      const fmt = (t: string) => {
                        const [h, m] = t.split(':').map(Number)
                        const period = h >= 12 ? 'PM' : 'AM'
                        const hr = h % 12 || 12
                        return `${hr}${m ? `:${String(m).padStart(2, '0')}` : ''} ${period}`
                      }
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      const s = (league as any).game_start_time as string | null
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      const e = (league as any).game_end_time as string | null
                      if (s && e) return ` · ${fmt(s)} – ${fmt(e)}`
                      if (s) return ` · from ${fmt(s)}`
                      if (e) return ` · until ${fmt(e)}`
                      return ''
                    })()}
                  </span>
                )}
                {league.venue_name && (league.venue_address ? (
                  // Tappable: directions from the schedule screen, not just Event Info.
                  <MapLink address={league.venue_address} title={`Directions to ${league.venue_name}`} className="inline-flex items-center gap-1 min-h-8 font-medium text-brand-ink underline-offset-2 hover:underline">
                    <svg aria-hidden="true" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    {league.venue_name}
                  </MapLink>
                ) : (
                  <span>{league.venue_name}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Tab bar ── */}
      {tabs.length > 1 && (
        isInSeasonOrCompleted
          ? <EventTabPills slug={slug} activeTab={activeTab} tabs={tabs} />
          : <EventTabNav slug={slug} activeTab={activeTab} tabs={tabs} />
      )}

      {/* ── Tab content ── (dims while another tab loads — see event-tabs.tsx) */}
      <div data-tab-panel="" className={`max-w-3xl mx-auto px-4 sm:px-6 py-8 ${stickyBar ? 'pb-28 md:pb-8' : ''}`}>

        {showDisplayCardNudge && (
          <CardNudge storageKey={`fd-display-card-${league.id}`} className="mb-5 rounded-xl border bg-white px-4 py-3">
            <Link href="/profile#bio" className="block">
              <p className="text-sm font-semibold text-gray-900">
                📺 Player cards play on the screens{league.venue_name ? ` at ${league.venue_name}` : ' at this event'}
              </p>
              <p className="mt-0.5 text-sm text-gray-600">
                {myDisplayBio
                  ? 'Yours isn’t on yet. Turn on “Show my card on event screens” →'
                  : 'Want yours up? Set up your card and turn on “Show my card on event screens” →'}
              </p>
            </Link>
          </CardNudge>
        )}

        {/* ──────────────── MEDIA TAB ──────────────── */}
        {activeTab === 'media' && (
          <div className="space-y-5">
            <div className="bg-white rounded-xl border p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="font-semibold text-gray-900">Event gallery</h2>
                <p className="text-sm text-gray-500">
                  {league.media_auto_approve
                    ? 'Share your photos and videos — they appear here and on the event screens right away.'
                    : 'Share your photos and videos — uploads appear here once an organizer approves them.'}
                </p>
              </div>
              {cloudinaryReady && (user ? (
                <EventMediaUpload leagueId={league.id} orgId={org.id} apiKey={cloudinaryKey} cloudName={CLOUD_NAME} />
              ) : (
                // Signed-out visitors (most people scanning the TV's QR code)
                // sign in first and come straight back to this tab.
                <Link
                  href={`/login?redirect=${encodeURIComponent(`/events/${slug}?tab=media`)}`}
                  className="press inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-semibold bg-brand-primary text-on-brand"
                >
                  Sign in to add photos
                </Link>
              ))}
            </div>
            <EventMediaGallery items={eventMedia} />
            {curatedSocial.length > 0 && (
              <section className="pt-2">
                <h3 className="text-sm font-semibold uppercase tracking-widest text-gray-500 mb-3">Featured social</h3>
                <SocialEmbeds posts={curatedSocial} />
              </section>
            )}
          </div>
        )}

        {/* ──────────────── OVERVIEW TAB ──────────────── */}
        {activeTab === 'overview' && (
          <div className="space-y-5 bg-gray-900 rounded-xl p-4 sm:p-6">
            {/* Info grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {league.age_group && (
                <div className="bg-white rounded-lg border p-4">
                  <p className="text-xs text-gray-500 uppercase tracking-wide">Age Group</p>
                  <p className="font-semibold mt-1">{league.age_group}</p>
                </div>
              )}
              {league.season_start_date && (
                <div className="bg-white rounded-lg border p-4">
                  <p className="text-xs text-gray-500 uppercase tracking-wide">
                    {league.event_type === 'league' ? 'Season Start' : 'Event Date'}
                  </p>
                  <p className="font-semibold mt-1">
                    {formatDateOnly(league.season_start_date, { month: 'short', day: 'numeric', year: 'numeric' })}
                  </p>
                </div>
              )}
              {endDate && (
                <div className="bg-white rounded-lg border p-4">
                  <p className="text-xs text-gray-500 uppercase tracking-wide">Season End</p>
                  <p className="font-semibold mt-1">
                    {formatDateOnly(endDate, { month: 'short', day: 'numeric', year: 'numeric' })}
                  </p>
                </div>
              )}
              {league.registration_closes_at && isRegOpen && (
                <div className="bg-white rounded-lg border p-4">
                  <p className="text-xs text-gray-500 uppercase tracking-wide">Reg. Closes</p>
                  <p className="font-semibold mt-1">
                    {new Date(league.registration_closes_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: timezone })}
                  </p>
                </div>
              )}
              {/* Live capacity card — per-team */}
              {isTeamBased && paymentMode === 'per_team' && maxTeams !== null && (
                <div className={`rounded-lg border p-4 ${teamsAtCapacity ? 'bg-amber-50 border-amber-200' : teamUrgent ? 'bg-amber-50 border-amber-200' : 'bg-white'}`}>
                  <p className="text-xs text-gray-500 uppercase tracking-wide">Teams</p>
                  {teamsAtCapacity ? (
                    <>
                      <p className="font-semibold mt-1 text-amber-700">{registeredTeamCount ?? 0} / {maxTeams} 🔒</p>
                      <p className="text-xs text-amber-600 mt-0.5">Players can still join existing teams</p>
                    </>
                  ) : teamUrgent ? (
                    <>
                      <p className="font-semibold mt-1 text-amber-700">Only {teamSpotsLeft} team spot{teamSpotsLeft === 1 ? '' : 's'} left!</p>
                      <p className="text-xs text-amber-600 mt-0.5">out of {maxTeams} total</p>
                    </>
                  ) : (
                    <p className="font-semibold mt-1">{teamSpotsLeft ?? maxTeams} of {maxTeams} team spots left</p>
                  )}
                </div>
              )}
              {/* Live capacity card — per-player (hidden when sessions carry their own spots-left) */}
              {paymentMode !== 'per_team' && maxParticipants !== null && !hasMultipleSessions && (
                <div className={`rounded-lg border p-4 ${isFull ? 'bg-red-50 border-red-200' : playerUrgent ? 'bg-amber-50 border-amber-200' : 'bg-white'}`}>
                  <p className="text-xs text-gray-500 uppercase tracking-wide">Players</p>
                  {isFull ? (
                    <p className="font-semibold mt-1 text-red-600">🔒 Event Full</p>
                  ) : playerUrgent ? (
                    <>
                      <p className="font-semibold mt-1 text-amber-700">Only {playerSpotsLeft} spot{playerSpotsLeft === 1 ? '' : 's'} left!</p>
                      <p className="text-xs text-amber-600 mt-0.5">out of {maxParticipants} total</p>
                    </>
                  ) : (
                    <p className="font-semibold mt-1">{playerSpotsLeft ?? maxParticipants} of {maxParticipants} spots left</p>
                  )}
                </div>
              )}
              {isTeamBased && league.min_team_size && league.max_team_size && (
                <div className="bg-white rounded-lg border p-4">
                  <p className="text-xs text-gray-500 uppercase tracking-wide">Team Size</p>
                  <p className="font-semibold mt-1">{league.min_team_size}–{league.max_team_size} players</p>
                </div>
              )}
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {(league as any).days_of_week?.length > 0 && (
                <div className="bg-white rounded-lg border p-4 col-span-2 sm:col-span-1">
                  <p className="text-xs text-gray-500 uppercase tracking-wide mb-2">Days</p>
                  <div className="flex flex-wrap gap-1.5">
                    { }
                    {(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const)
                      .filter((d) => (league as any).days_of_week.includes(d))
                      .map((d) => {
                        const label = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' }[d]
                        return (
                          <span
                            key={d}
                            className="px-2.5 py-0.5 rounded-full text-xs font-semibold text-white"
                            style={{ backgroundColor: 'var(--brand-primary)' }}
                          >
                            {label}
                          </span>
                        )
                      })}
                  </div>
                </div>
              )}
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {((league as any).game_start_time || (league as any).game_end_time) && (() => {
                const fmtT = (t: string) => {
                  const [h, m] = t.split(':').map(Number)
                  const period = h >= 12 ? 'PM' : 'AM'
                  const hr = h % 12 || 12
                  return `${hr}${m ? `:${String(m).padStart(2, '0')}` : ''} ${period}`
                }
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const s = (league as any).game_start_time as string | null
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const e = (league as any).game_end_time as string | null
                const label = s && e ? `${fmtT(s)} – ${fmtT(e)}` : s ? `From ${fmtT(s)}` : `Until ${fmtT(e!)}`
                return (
                  <div className="bg-white rounded-lg border p-4">
                    <p className="text-xs text-gray-500 uppercase tracking-wide">Time</p>
                    <p className="font-semibold mt-1">{label}</p>
                  </div>
                )
              })()}
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {(league as any).skill_level && (
                <div className="bg-white rounded-lg border p-4">
                  <p className="text-xs text-gray-500 uppercase tracking-wide">Skill Level</p>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  <p className="font-semibold mt-1 capitalize">{((league as any).skill_level as string).replace('_', ' ')}</p>
                </div>
              )}
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {(league as any).officiated && (
                <div className="bg-white rounded-lg border p-4">
                  <p className="text-xs text-gray-500 uppercase tracking-wide">Officiated</p>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  <p className="font-semibold mt-1">{(league as any).officiated === 'referee' ? 'Referee' : 'Self-officiated'}</p>
                </div>
              )}
            </div>

            {/* Venue */}
            {(league.venue_name || league.venue_address) && (
              <div className="bg-white rounded-lg border p-5">
                <p className="text-xs text-gray-500 uppercase tracking-wide mb-2">Location</p>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    {league.venue_name && <p className="font-semibold">{league.venue_name}</p>}
                    {league.venue_address && <p className="text-sm text-gray-600 mt-0.5">{league.venue_address}</p>}
                    {(league.venue_type || league.venue_surface) && (
                      <div className="flex items-center gap-2 mt-1.5 text-sm text-gray-500">
                        {league.venue_type && <span className="capitalize">{league.venue_type}</span>}
                        {league.venue_type && league.venue_surface && <span>·</span>}
                        {league.venue_surface && <span>{league.venue_surface}</span>}
                      </div>
                    )}
                  </div>
                  {league.venue_address && (
                    <MapLink
                      address={league.venue_address}
                      className="shrink-0 flex items-center justify-center w-10 h-10 rounded-full border hover:bg-gray-50 transition-colors"
                      style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}
                      title="Open in maps"
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                    </MapLink>
                  )}
                </div>
              </div>
            )}

            {/* Description after the facts: date, spots and venue come first so a
                long write-up doesn't push them a screen down. */}
            {league.description && (
              <div className="bg-white rounded-lg border p-5">
                <RichTextContent content={league.description} className="text-gray-700" />
              </div>
            )}

            <EventSponsorStrip sponsors={eventSponsors} leagueId={league.id} />

            {/* Organizers */}
            {eventOrganizers.length > 0 && (
              <div className="bg-white rounded-lg border p-5">
                <p className="text-xs text-gray-500 uppercase tracking-wide mb-3">
                  {eventOrganizers.length === 1 ? 'Organizer' : 'Organizers'}
                </p>
                <div className="space-y-3">
                  {eventOrganizers.map((organizer, idx) => (
                    <div key={idx} className="flex items-center gap-3">
                      <PlayerAvatar
                        avatarUrl={organizer.avatar_url ?? null}
                        name={organizer.full_name ?? ''}
                        size="md"
                      />
                      <div>
                        <p className="font-semibold text-sm">{organizer.full_name}</p>
                        {isParticipant && organizer.show_contact_info && organizer.email && (
                          <a
                            href={`mailto:${organizer.email}`}
                            className="text-sm text-blue-600 hover:underline block mt-0.5"
                          >
                            {organizer.email}
                          </a>
                        )}
                        {isParticipant && organizer.show_contact_info && organizer.phone && (
                          <a
                            href={`tel:${organizer.phone}`}
                            className="text-sm text-gray-600 hover:underline block mt-0.5"
                          >
                            {organizer.phone}
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Documents */}
            {hasDocuments && (documentsVisibility === 'public' || isParticipant) && (
              <div className="bg-white rounded-lg border p-5">
                <p className="text-xs text-gray-500 uppercase tracking-wide mb-3">Event Info</p>
                <div className="divide-y">
                  {(leagueDocuments as { id: string; title: string; file_url: string }[]).map((doc) => (
                    <PdfViewerButton key={doc.id} url={doc.file_url} label={doc.title} variant="row" />
                  ))}
                </div>
              </div>
            )}

            {/* Format */}
            {(league as any).format_content && (
              <div className="bg-white rounded-lg border p-5">
                <p className="text-xs text-gray-500 uppercase tracking-wide mb-1">Event Format</p>
                <div className="mt-1">
                  <EventRulesModal
                    content={(league as any).format_content}
                    title="Event Format"
                    buttonLabel="View Event Format →"
                  />
                </div>
              </div>
            )}

            {/* Final results — the podium, once medals are awarded */}
            {podiumMedals.length > 0 && <EventPodium medals={podiumMedals} />}

            {/* The player's own season, once the event is over. */}
            {isPlayerHere && (league.status === 'completed' || league.status === 'archived') && (
              <Link
                href={`/wrapped/${league.slug}`}
                className="press flex items-center justify-between gap-3 rounded-xl bg-gray-900 px-5 py-4 text-white hover:bg-gray-800"
              >
                <span>
                  <span className="block text-xs font-semibold uppercase tracking-[.16em] text-brand-primary">Season wrapped</span>
                  <span className="block text-base font-bold">See your season and share it</span>
                </span>
                <span aria-hidden className="text-2xl">🎬</span>
              </Link>
            )}

            {/* Rules */}
            {league.rules_content && (
              <div className="bg-white rounded-lg border p-5">
                <p className="text-xs text-gray-500 uppercase tracking-wide mb-1">Event Rules</p>
                <div className="mt-1">
                  <EventRulesModal content={league.rules_content} />
                </div>
              </div>
            )}

            {/* Season pass CTA — season mode, both mode, and pickup events */}
            {offersSeasonPass && (
              mySeasonRegistration ? (
                <>
                  <div className="w-full text-center px-8 py-4 rounded-md font-bold text-lg uppercase tracking-wide bg-green-50 border border-green-200 text-green-700" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                    ✓ You&apos;re enrolled for the season
                    {mySeasonRegistration.status === 'pending' && (
                      <span className="block text-sm font-normal normal-case text-green-600 mt-1">Your registration is pending approval</span>
                    )}
                  </div>
                  {myPendingPayment && (
                    <PendingPaymentNotice payment={myPendingPayment} instructions={(league as any).payment_instructions ?? null} />
                  )}
                </>
              ) : isFull ? (
                <div className="w-full text-center px-8 py-4 rounded-md font-bold text-lg uppercase tracking-wide bg-red-50 border border-red-200 text-red-700" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                  🔒 Event Full
                </div>
              ) : isRegOpen ? (
                <>
                  {(!isPrivatePickup || hasSeasonInvite) && (
                    <div>
                      <Link
                        href={`/register/${league.slug}`}
                        className="inline-block w-full text-center px-8 py-4 rounded-md font-bold text-lg uppercase tracking-wide text-white transition-opacity hover:opacity-90 active:opacity-75"
                        style={{ backgroundColor: 'var(--brand-primary)', fontFamily: 'var(--brand-heading-font)' }}
                      >
                        {offersBoth ? 'Get a Season Pass' : 'Register for the Season'}
                      </Link>
                      {seasonPassQuote && (
                        <p className="text-center text-sm text-gray-300 mt-2">
                          {seasonPassQuote.prorated ? (
                            <>
                              <s className="text-gray-500">{formatDollars(seasonPassQuote.fullPriceCents)}</s>{' '}
                              <span className="font-semibold text-white">${(seasonPassQuote.priceCents / 100).toFixed(seasonPassQuote.priceCents % 100 === 0 ? 0 : 2)}</span>
                              {' — covers the remaining '}{seasonPassQuote.remainingSessions} of {seasonPassQuote.totalSessions} sessions{regTaxSuffix ? ` · ${regTaxSuffix}` : ''}
                            </>
                          ) : (
                            <>
                              <span className="font-semibold text-white">{formatDollars(seasonPassQuote.fullPriceCents)}</span>
                              {seasonPassQuote.totalSessions > 0 && <>{' — covers all '}{seasonPassQuote.totalSessions} sessions</>}{regTaxSuffix ? ` · ${regTaxSuffix}` : ''}
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  )}
                  {isPrivatePickup && !hasSeasonInvite && !user && (
                    <Link
                      href={`/login?redirect=${encodeURIComponent(returnPath)}`}
                      className="inline-block w-full text-center px-8 py-4 rounded-md font-bold text-lg uppercase tracking-wide text-white transition-opacity hover:opacity-90 active:opacity-75"
                      style={{ backgroundColor: 'var(--brand-primary)', fontFamily: 'var(--brand-heading-font)' }}
                    >
                      Log in to register
                    </Link>
                  )}
                  {isPrivatePickup && !hasSeasonInvite && user && (
                    <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-sm text-amber-800">
                      This is a private event. Contact the organiser to request an invitation.
                    </div>
                  )}
                </>
              ) : null
            )}

            {/* Drop-in CTA */}
            {isPickupEvent && hasDropIn && !mySeasonRegistration && (!isPrivatePickup || hasDropInInvite || dropInInviteInUrl) && (
              <div className="bg-white border rounded-lg p-5">
                <p className="text-sm font-semibold mb-1">Drop-in Available</p>
                <p className="text-sm text-gray-600 mb-3">
                  {isPrivatePickup ? 'You\'ve been invited to join as a drop-in.' : 'Join a single session without a full season registration.'}
                  {dropInPriceCents ? ` Fee: ${withTax(`${formatDollars(dropInPriceCents)}`)}` : ' Free'}
                </p>
                {user ? (
                  <Link
                    href={`/register/${league.slug}?mode=drop_in${inviteToken ? `&invite=${inviteToken}` : ''}`}
                    className="inline-block px-6 py-2.5 rounded-md font-semibold text-white transition-opacity hover:opacity-90 active:opacity-75"
                    style={{ backgroundColor: 'var(--brand-primary)' }}
                  >
                    Register as Drop-in
                  </Link>
                ) : (
                  // Logged out — go straight to registration, which offers a
                  // sign-in vs. continue-as-guest choice (and honors the invite).
                  <Link
                    href={`/register/${league.slug}?mode=drop_in${inviteToken ? `&invite=${inviteToken}` : ''}`}
                    className="inline-block px-6 py-2.5 rounded-md font-semibold text-white transition-opacity hover:opacity-90 active:opacity-75"
                    style={{ backgroundColor: 'var(--brand-primary)' }}
                  >
                    Register as Drop-in
                  </Link>
                )}
              </div>
            )}

            {/* Calendar subscription — registered players of pickup/session events */}
            {(isPickupEvent || isSessionBased) && calendarToken && (mySeasonRegistration || myPaidSessionIds.size > 0 || mySessionIds.size > 0) && (
              <EventCalendarSubscribeButton slug={league.slug} calendarToken={calendarToken} host={calendarHost} />
            )}

            {/* Sessions (drop-in events only) */}
            {isSessionBased && (
              <div>
                <div className="flex items-center gap-3 mb-3">
                  <h2 className="font-bold text-lg text-white" style={{ fontFamily: 'var(--brand-heading-font)' }}>Upcoming Sessions</h2>
                  {isSeasonPickup && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium">Season pass</span>
                  )}
                  {!isSeasonPickup && isPrivatePickup && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-medium">Invite only</span>
                  )}
                </div>
                {isPrivatePickup && !isSeasonPickup && user && !hasSeasonInvite && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-sm text-amber-800 mb-3">
                    This is a private event. Contact the organiser to request an invitation.
                  </div>
                )}

                {(!sessions || sessions.length === 0) ? (
                  <EmptyState icon={CalendarDays} title="No sessions scheduled yet" hint="Check back soon — new dates show up here as they're added." />
                ) : (
                  <div className="space-y-3">
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {(sessions as any[]).map((s) => {
                      // Match the admin Sessions page exactly: full-pass holders +
                      // per-session sign-ups (session_registrations, except in season
                      // mode) + drop-in registrations.
                      const occ = sessionOccupancy.get(s.id)
                      const registeredCount = occ?.registeredCount ?? 0
                      const capacity = occ?.capacity ?? null
                      const isFull = occ?.isFull === true
                      // isJoined covers both join-button flow (session_registrations) and
                      // registration-flow drop-ins (registrations.session_id via myPaidSessionIds)
                      const isJoined = mySessionIds.has(s.id) || myPaidSessionIds.has(s.id)
                      const isCancelled = s.status === 'cancelled'
                      const remaining = capacity !== null ? capacity - registeredCount : null
                      // Per-session: player is "registered" only if they've paid for THIS session
                      const playerIsSessionRegistered = !sessionRegistrationRequired || myPaidSessionIds.has(s.id)
                      return (
                        <div key={s.id} className={`bg-white border rounded-lg p-4 flex items-center justify-between gap-4 ${isCancelled ? 'opacity-50' : ''}`}>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-semibold text-sm">
                                {new Date(s.scheduled_at).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timezone })}
                              </p>
                              {isCancelled && <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-700">Cancelled</span>}
                              {!isSeasonPickup && isJoined && !isCancelled && <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700">Joined ✓</span>}
                              {offersSeasonPass && mySeasonRegistration && !isCancelled && <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700">Enrolled ✓</span>}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-xs text-gray-500">
                              <span>{s.duration_minutes} min</span>
                              {s.location_override && <><span>·</span><span>{s.location_override}</span></>}
                              {!isCancelled && (remaining === null
                                ? <span>{registeredCount} registered</span>
                                : isFull
                                  ? <span className={`font-medium ${isSeasonPickup ? 'text-amber-600' : 'text-red-600'}`}>Full ({capacity} spots)</span>
                                  : <span className="text-green-700 font-medium">{remaining} of {capacity} spots left</span>
                              )}
                            </div>
                            {s.notes && <p className="text-xs text-gray-500 mt-1">{s.notes}</p>}
                          </div>
                          {!isSeasonPickup && !mySeasonRegistration && (
                            <div className="shrink-0">
                              {isPrivatePickup ? (
                                hasSeasonInvite ? (
                                  <SessionJoinButton
                                    sessionId={s.id}
                                    leagueId={league.id}
                                    isJoined={isJoined}
                                    isFull={isFull}
                                    isCancelled={isCancelled}
                                    isLoggedIn={!!user}
                                    isRegistered={playerIsSessionRegistered}
                                    registerUrl={`/register/${league.slug}?mode=drop_in&session=${s.id}`}
                                  />
                                ) : !user ? (
                                  <a
                                    href={`/login?redirect=${encodeURIComponent(returnPath)}`}
                                    className="press inline-flex items-center min-h-10 px-4 rounded-md text-sm font-semibold bg-brand-primary text-on-brand"
                                  >
                                    Log in to join
                                  </a>
                                ) : null
                              ) : (
                                <SessionJoinButton
                                  sessionId={s.id}
                                  leagueId={league.id}
                                  isJoined={isJoined}
                                  isFull={isFull}
                                  isCancelled={isCancelled}
                                  isLoggedIn={!!user}
                                  isRegistered={playerIsSessionRegistered}
                                  registerUrl={`/register/${league.slug}?mode=drop_in&session=${s.id}`}
                                />
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Registration CTA — above the teams list, which can run 20+ rows */}
            {isTeamBased && (
              myRegistration ? (
                <>
                  <div className="w-full text-center px-8 py-4 rounded-md font-bold text-lg uppercase tracking-wide bg-green-50 border border-green-200 text-green-700" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                    ✓ You&apos;re registered
                    {myRegistration.status === 'pending' && (
                      <span className="block text-sm font-normal normal-case text-green-600 mt-1">Your registration is pending approval</span>
                    )}
                  </div>
                  {myPendingPayment && (
                    <PendingPaymentNotice payment={myPendingPayment} instructions={(league as any).payment_instructions ?? null}
                      payHref={iAmFreeAgent && myPendingPayment.payment_method === 'other' ? `/register/${league.slug}` : null} />
                  )}
                  {myEnrollment && myEnrollment.installments && myEnrollment.installments.length > 0 && (
                    <div className="mt-3">
                      <PlayerInstallmentSchedule
                        installments={myEnrollment.installments}
                        timeZone={timezone}
                      />
                    </div>
                  )}
                </>
              ) : isFull ? (
                <div className="w-full text-center px-8 py-4 rounded-md font-bold text-lg uppercase tracking-wide bg-red-50 border border-red-200 text-red-700" style={{ fontFamily: 'var(--brand-heading-font)' }}>
                  🔒 Event Full
                </div>
              ) : isOpen && joinPolicy === 'admin_only' && !isOrgAdmin ? (
                <div className="w-full text-center px-5 py-4 rounded-md bg-gray-50 border border-gray-200">
                  <p className="text-sm font-semibold text-gray-700">Roster managed by the organiser</p>
                  <p className="text-xs text-gray-500 mt-1">Players are added directly by the league admin. Contact your organiser to be placed on a team.</p>
                </div>
              ) : isOpen && joinPolicy === 'captain_invite' && !hasTeamAccess && myTeamIds.size === 0 && !isOrgAdmin ? (
                <div className="w-full text-center px-5 py-4 rounded-md bg-gray-50 border border-gray-200">
                  <p className="text-sm font-semibold text-gray-700">Registration by invitation only</p>
                  <p className="text-xs text-gray-500 mt-1">Your captain will send you an invite link when they&apos;re ready to build the roster.</p>
                  {freeAgentPrice && isRegOpen && (
                    <Link href={`/register/${league.slug}`} className="press mt-3 inline-flex min-h-11 items-center rounded-md px-4 text-sm font-semibold bg-brand-primary text-on-brand">
                      No team? Sign up as a free agent
                    </Link>
                  )}
                </div>
              ) : teamsAtCapacity && isOpen ? (
                <Link
                  href={`/register/${league.slug}`}
                  className="inline-block w-full text-center px-8 py-4 rounded-md font-bold text-lg uppercase tracking-wide text-white transition-opacity hover:opacity-90 active:opacity-75"
                  style={{ backgroundColor: 'var(--brand-primary)', fontFamily: 'var(--brand-heading-font)' }}
                >
                  🙋 Join an Existing Team →
                </Link>
              ) : isOpen ? (
                <Link
                  href={`/register/${league.slug}`}
                  className="inline-block w-full text-center px-8 py-4 rounded-md font-bold text-lg uppercase tracking-wide text-white transition-opacity hover:opacity-90 active:opacity-75"
                  style={{ backgroundColor: 'var(--brand-primary)', fontFamily: 'var(--brand-heading-font)' }}
                >
                  Register Now
                </Link>
              ) : null
            )}

            {/* Teams list (open registration) */}
            {canJoinTeam && teams && teams.length > 0 && (
              <div>
                <h2 className="font-bold text-lg mb-3 text-white" style={{ fontFamily: 'var(--brand-heading-font)' }}>Teams</h2>
                <div className="space-y-2">
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {(teams as any[]).map((team: any) => {
                    const isMember = myTeamIds.has(team.id)
                    const inner = (
                      <>
                        <div className="flex items-center gap-3">
                          <TeamAvatar
                            logoUrl={(team as { logo_url?: string | null }).logo_url ?? null}
                            color={team.color}
                            name={team.name}
                            size="sm"
                          />
                          <p className="font-semibold">{team.name}</p>
                        </div>
                        {isMember && (
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-xs text-green-600 font-medium">✓ Your team</span>
                            <ChevronRight className="w-4 h-4 text-gray-400" />
                          </div>
                        )}
                      </>
                    )
                    if (isMember) {
                      return (
                        <Link
                          key={team.id}
                          href={`/teams/${team.id}`}
                          prefetch={false}
                          aria-label={`View ${team.name} team details`}
                          className="bg-white rounded-lg border p-4 flex items-center justify-between gap-3 hover:bg-gray-50 active:bg-gray-100 transition-colors"
                        >
                          {inner}
                        </Link>
                      )
                    }
                    return (
                      <div key={team.id} className="bg-white rounded-lg border p-4 flex items-center justify-between gap-3">
                        {inner}
                      </div>
                    )
                  })}
                </div>
                {canJoinTeam && myRegistration && (
                  <JoinTeamByCode />
                )}
              </div>
            )}

            {/* Redirect notice when someone tried to navigate directly to /register */}
            {(joinParam === 'restricted' || joinParam === 'invite_required' || joinParam === 'link_required') && !myRegistration && (
              <div className="mt-3 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
                {joinParam === 'restricted'
                  ? '🔒 Registration for this league is managed by the organiser. Contact your league admin to be added to a team.'
                  : joinParam === 'link_required'
                    ? '🔗 This event is open to people with the event link. Please register using the link the organiser shared with you.'
                    : '✉️ Registration for this event requires an invitation from the organiser.'}
              </div>
            )}
          </div>
        )}

        {/* ──────────────── SCHEDULE TAB ──────────────── */}
        {activeTab === 'schedule' && (
          <div className="bg-gray-900 rounded-xl p-4 sm:p-6">
            {games.length === 0 ? (
              <EmptyState icon={CalendarDays} title="No games scheduled yet" hint="The schedule appears here as soon as the organizer publishes it." />
            ) : (
              <>
                {schedulePhaseList.length > 0 && (
                  <SchedulePhaseSummary weekPhases={schedulePhaseList} className="mb-5" />
                )}
                <ScheduleFilterBar
                  view={activeScheduleView}
                  teamFilter={teamFilter}
                  teams={scheduleTeamOptions}
                  myTeamIds={Array.from(myTeamIds)}
                />
                {activeScheduleView === 'upcoming' ? (
                  upcomingGroups.length > 0 ? (
                    <div className="space-y-6">
                      {upcomingGroups.map(([date, dayGames]) => (
                        <DateGroup key={date} date={date} games={dayGames} timezone={timezone} isPast={false} captainTeamIds={captainTeamIds} userId={user?.id ?? null} sport={league.sport ?? null} myTeamIds={myTeamIds} myRsvps={myRsvps} captainAttendance={captainAttendance} showWeek={league.event_type !== 'tournament'} showKind={scheduleHasPools} leagueId={league.id} />
                      ))}
                    </div>
                  ) : (
                    <EmptyState
                      icon={CalendarDays}
                      title={teamFilter === 'all' ? 'No upcoming games' : 'No upcoming games for this team'}
                      action={teamFilter === 'all' ? undefined : { href: `/events/${slug}?tab=schedule`, label: 'Show all teams' }}
                    />
                  )
                ) : (
                  pastGroups.length > 0 ? (
                    <div className="space-y-6">
                      {[...pastGroups].reverse().map(([date, dayGames]) => (
                        <DateGroup key={date} date={date} games={dayGames} timezone={timezone} isPast captainTeamIds={captainTeamIds} userId={user?.id ?? null} sport={league.sport ?? null} myTeamIds={myTeamIds} myRsvps={myRsvps} captainAttendance={captainAttendance} showWeek={league.event_type !== 'tournament'} showKind={scheduleHasPools} leagueId={league.id} />
                      ))}
                    </div>
                  ) : (
                    <EmptyState
                      icon={CalendarDays}
                      title={teamFilter === 'all' ? 'No results yet' : 'No results yet for this team'}
                      action={teamFilter === 'all' ? undefined : { href: `/events/${slug}?tab=schedule`, label: 'Show all teams' }}
                    />
                  )
                )}
              </>
            )}
          </div>
        )}

        {/* ──────────────── STANDINGS TAB ──────────────── */}
        {activeTab === 'standings' && (() => {
          // Regular Season, Pool Play and Overall are each their own sub-tab.
          // Regular Season only appears when such games exist; Pool Play and
          // Overall appear whenever pool games exist.
          const views: { key: 'regular' | 'pool' | 'overall'; label: string }[] = []
          if (hasRegularSeasonGames) views.push({ key: 'regular', label: 'Regular Season' })
          if (hasPoolGames) views.push({ key: 'pool', label: 'Pool Play' })
          if (hasPoolGames && overallStandingsTeams.length > 0) views.push({ key: 'overall', label: 'Overall' })

          const activeView =
            views.find((v) => v.key === standingsView)?.key ?? views[0]?.key ?? 'regular'

          return (
            <div className="bg-gray-900 rounded-xl p-4 sm:p-6">
              {/* Sub-tabs — shown whenever more than one view is available */}
              {views.length > 1 && (
                <div className="flex gap-1 mb-5 border-b border-gray-700">
                  {views.map((v) => {
                    const active = v.key === activeView
                    return (
                      <a
                        key={v.key}
                        href={`?tab=standings&standingsView=${v.key}`}
                        aria-current={active ? 'page' : undefined}
                        className={`inline-flex items-center min-h-11 px-4 text-sm font-medium border-b-2 -mb-px transition-colors ${
                          active
                            ? 'border-brand-primary text-brand-ink'
                            : 'border-transparent text-gray-400 hover:text-white'
                        }`}
                      >
                        {v.label}
                      </a>
                    )
                  })}
                </div>
              )}

              {views.length === 0 ? (
                <EmptyState icon={BarChart3} title="No results yet" hint="Standings fill in after the first game is scored." action={{ href: `/events/${slug}?tab=schedule`, label: 'View schedule' }} />
              ) : activeView === 'overall' ? (
                /* Overall standings across all pools — mirrors the admin standings tab */
                <div>
                  <p className="text-xs text-gray-500 mb-3">All teams ranked together across pool play — used for playoff seeding.</p>
                  <StandingsTable teams={overallStandingsTeams} sport={league.sport ?? null} ptsMethod={standingsPtsMethod} volleyballMode={standingsVolleyballMode} />
                </div>
              ) : activeView === 'pool' ? (
                /* Pool play standings */
                <div className="space-y-8">
                  {pools.map((pool) => {
                    const poolTeams = poolStandingsTeams.filter((t) => t.pool_id === pool.id)
                    if (poolTeams.length === 0) return null
                    return (
                      <div key={pool.id}>
                        <p className="text-xs font-semibold uppercase tracking-widest text-gray-300 mb-2">{pool.name}</p>
                        <StandingsTable teams={poolTeams} sport={league.sport ?? null} ptsMethod={standingsPtsMethod} volleyballMode={standingsVolleyballMode} />
                      </div>
                    )
                  })}
                </div>
              ) : (
                /* Regular season standings */
                divisions.length > 0 ? (
                  <div className="space-y-8">
                    {divisions.map((div) => {
                      const divTeams = standingsTeams.filter((t) => t.division_id === div.id)
                      return (
                        <div key={div.id}>
                          <p className="text-xs font-semibold uppercase tracking-widest text-gray-300 mb-2">{div.name}</p>
                          <StandingsTable teams={divTeams} sport={league.sport ?? null} ptsMethod={standingsPtsMethod} volleyballMode={standingsVolleyballMode} />
                        </div>
                      )
                    })}
                    {standingsTeams.filter((t) => !t.division_id).length > 0 && (
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-widest text-gray-500 mb-2">Unassigned</p>
                        <StandingsTable teams={standingsTeams.filter((t) => !t.division_id)} sport={league.sport ?? null} ptsMethod={standingsPtsMethod} volleyballMode={standingsVolleyballMode} />
                      </div>
                    )}
                  </div>
                ) : (
                  <StandingsTable teams={standingsTeams} sport={league.sport ?? null} ptsMethod={standingsPtsMethod} volleyballMode={standingsVolleyballMode} />
                )
              )}
            </div>
          )
        })()}

        {/* ──────────────── BRACKET TAB ──────────────── */}
        {activeTab === 'bracket' && (
          <div className="space-y-10">
            {allBracketData.length === 0 ? (
              <p className="text-gray-500 text-center py-16">Playoffs not available yet.</p>
            ) : (
              allBracketData.map((bracket) => (
                <div key={bracket.id}>
                  {allBracketData.length > 1 && (
                    <h2 className="text-lg font-bold mb-4 px-1">{bracket.name}</h2>
                  )}
                  <BracketView bracket={bracket} leagueId={league.id} timezone={timezone} />
                </div>
              ))
            )}
          </div>
        )}

        {/* ──────────────── STATS TAB ──────────────── */}
        {activeTab === 'stats' && (
          <div className="bg-gray-900 rounded-xl p-4 sm:p-6">
            <StatsLeaderboard statDefs={statDefs} players={leaderboardPlayers} />
          </div>
        )}

        {/* ──────────────── FORMAT TAB ──────────────── */}
        {activeTab === 'format' && (
          <div className="space-y-3">
            {(league as any).format_pdf_url && (
              <PdfViewerButton url={(league as any).format_pdf_url} label="View / Print Format PDF" />
            )}
            {(league as any).format_content ? (
              <div className="bg-white rounded-lg border p-5">
                <RichTextContent content={(league as any).format_content} className="text-gray-700" />
              </div>
            ) : !(league as any).format_pdf_url ? (
              <EmptyState icon={FileText} title="No format posted yet" hint="The organiser hasn't added the format for this event." />
            ) : null}
          </div>
        )}

        {/* ──────────────── RULES TAB ──────────────── */}
        {activeTab === 'rules' && (
          <div className="space-y-3">
            {(league as any).rules_pdf_url && (
              <PdfViewerButton url={(league as any).rules_pdf_url} label="View / Print Rules PDF" />
            )}
            {league.rules_content ? (
              <div className="bg-white rounded-lg border p-5">
                <RichTextContent content={league.rules_content} className="text-gray-700 leading-relaxed" />
              </div>
            ) : !(league as any).rules_pdf_url ? (
              <EmptyState icon={FileText} title="No rules posted yet" hint="The organiser hasn't added rules for this event." />
            ) : null}
          </div>
        )}

      </div>

      {/* ── Sticky register bar (mobile only, overview tab, unregistered) ── */}
      {stickyBar && (
        <StickyRegisterBar
          href={stickyBar.href}
          label={stickyBar.label}
          price={(league.status === 'registration_open' && !teamsAtCapacity) || isOrgAdmin ? price : null}
        />
      )}

      </main>
      <Footer org={org} />
    </div>
  )
}
