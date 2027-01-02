import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getAdminScope } from '@/lib/admin-scope'
import { canAccess } from '@/lib/features'
import { AddGameForm } from '@/components/schedule/add-game-form'
import { AddGameSheetButton } from '@/components/schedule/add-game-sheet'
import { AssignSlotsCard } from '@/components/schedule/assign-slots-card'
import { InsertBreakForm } from '@/components/schedule/insert-break-form'
import { DelayScheduleControl } from '@/components/schedule/delay-schedule-control'
import { ScheduleImport } from '@/components/schedule/schedule-import'
import { RoundRobinGenerator } from '@/components/schedule/round-robin-generator'
import { ScheduleTable } from '@/components/schedule/schedule-table'
import { loadScorerNames } from '@/lib/scorer-names'
import { gameEnteredBy } from '@/lib/score-entered-by'
import { WeekPhasesEditor } from '@/components/schedule/week-phases-editor'
import { SchedulePhaseSummary } from '@/components/schedule/schedule-phase-summary'
import { UpgradeBadge } from '@/components/ui/upgrade-prompt'
import { formatGameTime } from '@/lib/format-time'
import type { SchedulePhase } from '@/lib/phases'
import type { Metadata } from 'next'
import { requireEventAdmin } from '@/lib/auth'

export const metadata: Metadata = { title: 'Schedule' }

export default async function AdminSchedulePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ filter?: string }> }) {
  const { id } = await params
  const { filter: filterParam } = await searchParams
  const initialFilter = filterParam === 'needs' || filterParam === 'pending' || filterParam === 'cancelled' ? filterParam : 'all'
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireEventAdmin(org, { league: id })
  const db = createServiceRoleClient()
  const scope = await getAdminScope(org.id)
  const isOrgAdmin = scope.isOrgAdmin


  const { data: branding } = await db
    .from('org_branding')
    .select('timezone')
    .eq('organization_id', org.id)
    .single()
  const timezone = branding?.timezone ?? 'America/Toronto'


  const [{ data: games }, { data: teams }, { data: league }, { data: pools }, { data: weekPhases }] = await Promise.all([
    // Cast to any — Supabase types may not yet reflect home_team_label/away_team_label columns

    db
      .from('games')
      .select(`
        id, scheduled_at, court, week_number, status, cancellation_reason, is_exhibition,
        home_team_id, away_team_id, pool_id,
        home_team_label, away_team_label,
        home_team:teams!games_home_team_id_fkey(name),
        away_team:teams!games_away_team_id_fkey(name),
        game_results(home_score, away_score, status, sets, submitted_by, submitted_at, confirmed_by, confirmed_at)
      `)
      .eq('league_id', id)
      .eq('organization_id', org.id)
      .order('scheduled_at', { ascending: true }),

    db
      .from('teams')
      .select('id, name')
      .eq('league_id', id)
      .eq('organization_id', org.id)
      .order('name'),

    db
      .from('leagues')
      .select('sport, max_participants, schedule_published, event_type, status')
      .eq('id', id)
      .eq('organization_id', org.id)
      .single(),

    db
      .from('pools')
      .select('id, name')
      .eq('league_id', id)
      .eq('organization_id', org.id)
      .order('sort_order', { ascending: true }),

    db
      .from('week_phases')
      .select('week_number, phase')
      .eq('league_id', id)
      .eq('organization_id', org.id)
      .order('week_number', { ascending: true }),
  ])

  const weekPhaseList = ((weekPhases ?? []) as { week_number: number; phase: SchedulePhase }[])

  const canImportCsv = await canAccess(org.id, 'csv_import')

  const sport = league?.sport ?? ''
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const eventType: string = (league as any)?.event_type ?? 'league'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const maxParticipants: number | null = (league as any)?.max_participants ?? null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const schedulePublished: boolean = (league as any)?.schedule_published ?? false

  // Map pool id → name from the separately-fetched pools list (robust regardless
  // of PostgREST embed resolution).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const poolNameById = new Map<string, string>((pools ?? []).map((p: any) => [p.id as string, p.name as string]))

  // Who entered each score ("Entered by Sam Lee · 10:42 a.m.").
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scorerNames = await loadScorerNames((games ?? []).flatMap((g: any) => {
    const r = Array.isArray(g.game_results) ? g.game_results[0] : g.game_results
    return r ? [r.submitted_by, r.confirmed_by] : []
  }))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mappedGames = (games ?? []).map((game: any) => {
    const home = Array.isArray(game.home_team) ? game.home_team[0] : game.home_team
    const away = Array.isArray(game.away_team) ? game.away_team[0] : game.away_team
    const result = Array.isArray(game.game_results) ? game.game_results[0] : game.game_results
    const { date: dateLabel, time: timeLabel } = formatGameTime(game.scheduled_at, timezone)

    return {
      id: game.id,
      scheduledAt: game.scheduled_at,
      court: game.court,
      weekNumber: game.week_number,
      homeTeamId: game.home_team_id,
      awayTeamId: game.away_team_id,
      homeTeamLabel: game.home_team_label ?? null,
      awayTeamLabel: game.away_team_label ?? null,
      homeTeamName: home?.name ?? game.home_team_label ?? 'TBD',
      awayTeamName: away?.name ?? game.away_team_label ?? 'TBD',
      poolId: game.pool_id ?? null,
      poolName: game.pool_id ? (poolNameById.get(game.pool_id) ?? null) : null,
      dateLabel,
      timeLabel,
      // YYYY-MM-DD in org timezone — used for "Print Day" URL param
      dateKey: game.scheduled_at
        ? new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(game.scheduled_at))
        : '',
      status: game.status ?? 'scheduled',
      cancellationReason: game.cancellation_reason ?? null,
      isExhibition: game.is_exhibition === true,
      result: result
        ? {
            homeScore: result.home_score,
            awayScore: result.away_score,
            status: result.status,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            sets: (result as any).sets ?? null,
            enteredBy: result.home_score !== null ? gameEnteredBy(result, scorerNames, timezone) : null,
          }
        : null,
    }
  })

  // Sort by date/time, then by court/rink/field (natural order so "Court 10"
  // follows "Court 9"). Undated games and games without a court sort last.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(mappedGames as any[]).sort((a: any, b: any) => {
    const at = a.scheduledAt ?? '￿'
    const bt = b.scheduledAt ?? '￿'
    if (at !== bt) return at < bt ? -1 : 1
    return (a.court ?? '￿').localeCompare(b.court ?? '￿', undefined, { numeric: true, sensitivity: 'base' })
  })

  // Collect unique unmatched slot labels from the current game list
  const slotLabelSet = new Set<string>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(mappedGames as any[]).forEach((g: any) => {
    if (!g.homeTeamId && g.homeTeamLabel) slotLabelSet.add(g.homeTeamLabel)
    if (!g.awayTeamId && g.awayTeamLabel) slotLabelSet.add(g.awayTeamLabel)
  })
  const slotLabels = Array.from(slotLabelSet).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  )

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const maxGameWeek = (mappedGames as any[]).reduce((m: number, g: any) => Math.max(m, g.weekNumber ?? 0), 0)

  // Game day: "Running behind?" goes above the list on phones (the sidebar
  // renders below every game there).
  const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date())
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const playsToday = (mappedGames as any[]).some((g: any) => g.dateKey === todayKey)
  // Finished events have nothing left to push back.
  const isFinished = ['completed', 'archived'].includes(league?.status ?? '')

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      {/* Game list */}
      <div className="md:col-span-2">
        {isOrgAdmin && (
          <div className="md:hidden mb-4 space-y-3">
            <AddGameSheetButton leagueId={id} sport={sport} teams={teams ?? []} pools={pools ?? []} timezone={timezone} />
            {playsToday && !isFinished && <DelayScheduleControl leagueId={id} mode="games" collapsible />}
          </div>
        )}
        {weekPhaseList.length > 0 && (
          <SchedulePhaseSummary weekPhases={weekPhaseList} className="mb-4" />
        )}
        <ScheduleTable
          games={mappedGames}
          teams={teams ?? []}
          pools={pools ?? []}
          leagueId={id}
          sport={sport}
          eventType={eventType}
          timezone={timezone}
          schedulePublished={schedulePublished}
          isAdmin={isOrgAdmin}
          initialFilter={initialFilter}
        />
      </div>

      {/* Sidebar tools — org admins only */}
      {isOrgAdmin && (
        <div className="space-y-4">
          {/* Slot assignment — shown when template games exist and real teams are available */}
          <AssignSlotsCard leagueId={id} slotLabels={slotLabels} teams={teams ?? []} />
          {eventType !== 'tournament' && (
            <WeekPhasesEditor leagueId={id} initialPhases={weekPhaseList} maxGameWeek={maxGameWeek} />
          )}
          <RoundRobinGenerator leagueId={id} teamCount={(teams ?? []).length} maxTeams={maxParticipants} sport={sport} />
          {/* Phones already have "+ Add game" at the top (org admins). */}
          <div className={isOrgAdmin ? 'max-md:hidden' : undefined}>
            <AddGameForm leagueId={id} sport={sport} teams={teams ?? []} pools={pools ?? []} timezone={timezone} />
          </div>
          {!isFinished && (
            <div className={playsToday ? 'max-md:hidden' : undefined}>
              <DelayScheduleControl leagueId={id} mode="games" />
            </div>
          )}
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <InsertBreakForm leagueId={id} timezone={timezone} gameTimes={(mappedGames as any[]).map((g: any) => g.scheduledAt as string).filter(Boolean)} />
          {canImportCsv
            ? <ScheduleImport leagueId={id} sport={sport} pools={pools ?? []} />
            : (
              <div className="bg-white rounded-lg border p-4">
                <div className="flex items-center justify-between mb-1">
                  <h3 className="text-sm font-medium text-gray-700">Import Schedule (CSV)</h3>
                  <UpgradeBadge requiredTier="pro" />
                </div>
                <p className="text-xs text-gray-500">Import game schedules from a CSV file.</p>
              </div>
            )
          }
        </div>
      )}
    </div>
  )
}
