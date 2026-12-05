'use client'

import { getRoundName, roundDisplayName, LB_ROUND_BASE, GF_ROUND } from '@/lib/bracket'
import { MAX_SETS } from '@/lib/max-sets'
import { recordBracketScore, swapBracketTeams, advanceBestLoser, overrideBracketSlot, declareMatchWinner, clearBracketMatchResult, type BestLoserCandidate } from '@/actions/brackets'
import { useState, useTransition } from 'react'
import { Overlay } from '@/components/ui/overlay'
import { useRouter } from 'next/navigation'
import { MatchEditModal } from './match-edit-modal'
import { TeamAvatar } from '@/components/ui/team-avatar'
import { formatGameTime } from '@/lib/format-time'
import { BracketTimezoneContext, useBracketTimezone } from './bracket-timezone'
import { useLiveScore, useLiveScores } from '@/lib/use-live-scores'
import { ScoreTick } from '@/components/scoreboard/score-tick'
import { confirmAction } from '@/components/ui/confirm-dialog'

/** Compact venue-time label for a bracket match, e.g. "Sat, Aug 15, 6:00 p.m." */
function fmtMatchTime(iso: string, timezone: string): string {
  const f = formatGameTime(iso, timezone)
  return `${f.date}, ${f.time}`
}

export interface BracketMatchData {
  id: string
  roundNumber: number
  matchNumber: number
  team1Id: string | null
  team2Id: string | null
  team1Name: string | null
  team2Name: string | null
  /** Team identity for logo rendering (null when the slot is empty/labelled). */
  team1LogoUrl?: string | null
  team1Color?: string | null
  team2LogoUrl?: string | null
  team2Color?: string | null
  /** Displayed when team1Id is null (scaffold / not yet seeded) */
  team1Label: string | null
  /** Displayed when team2Id is null (scaffold / not yet seeded) */
  team2Label: string | null
  team1Seed: number | null
  team2Seed: number | null
  isBye: boolean
  winnerTeamId: string | null
  score1: number | null
  score2: number | null
  sets: { s1: number; s2: number }[] | null
  status: 'pending' | 'ready' | 'completed' | 'bye'
  scheduledAt: string | null
  court: string | null
  notes: string | null
  winnerToMatchId: string | null
  /** Slot (1 or 2) the winner fills in winnerToMatchId. Populated on the admin bracket page. */
  winnerToSlot?: number | null
  /** Set on the seeds-3v4 match in a 6-team bracket — loser also advances to the other semifinal */
  loserToMatchId: string | null
  /** Slot (1 or 2) the loser fills in loserToMatchId. Populated on the admin bracket page. */
  loserToSlot?: number | null
  /** Marks the match that decides gold (winner=gold, loser=silver) or bronze (winner=bronze). */
  medalMatch?: 'gold' | 'bronze' | null
  gameId: string | null
}

export interface BracketData {
  id: string
  name: string
  bracketSize: number
  bracketType: 'single_elimination' | 'double_elimination' | 'all_play' | 'custom'
  thirdPlaceGame: boolean
  status: string
  /** Admin-set round names keyed by round number (string keys); missing = inferred. */
  roundNames?: Record<string, string> | null
  matches: BracketMatchData[]
}


const VOLLEYBALL_SPORTS = ['volleyball', 'beach_volleyball']

export interface TeamRef {
  id: string
  name: string
}

interface Props {
  bracket: BracketData
  leagueId: string
  isAdmin?: boolean
  sport?: string
  timezone?: string
  allTeams?: TeamRef[]
}

// ── Score entry modal ─────────────────────────────────────────────────────────

type SetScore = { s1: string; s2: string }

function ScoreModal({
  match,
  bracketId,
  leagueId,
  sport,
  onClose,
}: {
  match: BracketMatchData
  bracketId: string
  leagueId: string
  sport?: string
  onClose: () => void
}) {
  const isVolleyball = VOLLEYBALL_SPORTS.includes(sport ?? '')

  const [s1, setS1] = useState(match.score1 !== null && !isVolleyball ? String(match.score1) : '')
  const [s2, setS2] = useState(match.score2 !== null && !isVolleyball ? String(match.score2) : '')

  const [sets, setSets] = useState<SetScore[]>(() => {
    if (isVolleyball && match.sets && match.sets.length > 0) {
      return match.sets.map((s) => ({ s1: String(s.s1), s2: String(s.s2) }))
    }
    return [{ s1: '', s2: '' }, { s1: '', s2: '' }]
  })

  const [err, setErr] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const router = useRouter()
  // Escape, scroll lock and focus (first [data-autofocus]) come from the Overlay.

  function updateSet(idx: number, field: 's1' | 's2', val: string) {
    setSets((prev) => prev.map((s, i) => i === idx ? { ...s, [field]: val } : s))
  }

  function submit() {
    setErr(null)

    if (isVolleyball) {
      const parsed = sets.map((s) => ({ s1: parseInt(s.s1), s2: parseInt(s.s2) }))
      if (parsed.some((s) => isNaN(s.s1) || isNaN(s.s2))) {
        setErr('Enter scores for all sets'); return
      }
      const wins1 = parsed.filter((s) => s.s1 > s.s2).length
      const wins2 = parsed.filter((s) => s.s2 > s.s1).length
      if (wins1 === wins2) { setErr('Match must have a winner — check set scores'); return }
      if (wins1 < 2 && wins2 < 2) { setErr('Neither team has won enough sets'); return }
      startTransition(async () => {
        const res = await recordBracketScore({
          matchId: match.id, bracketId, leagueId,
          score1: wins1, score2: wins2,
          sets: parsed,
        })
        if (res.error) { setErr(res.error) } else { router.refresh(); onClose() }
      })
      return
    }

    const n1 = parseInt(s1)
    const n2 = parseInt(s2)
    if (isNaN(n1) || isNaN(n2)) { setErr('Enter both scores'); return }
    if (n1 === n2) { setErr('No ties in playoffs'); return }
    startTransition(async () => {
      const res = await recordBracketScore({ matchId: match.id, bracketId, leagueId, score1: n1, score2: n2 })
      if (res.error) { setErr(res.error) } else { router.refresh(); onClose() }
    })
  }

  return (
    <>
        <div className="pt-3 pb-1 flex justify-center sm:hidden">
          <div className="w-10 h-1 bg-gray-200 rounded-full" />
        </div>

        <div className="px-5 pt-3 pb-6 space-y-5">
          <div>
            <h3 className="font-semibold text-base text-gray-900">Enter score</h3>
            <p className="text-sm text-gray-500 mt-0.5 truncate">{match.team1Name ?? match.team1Label ?? 'TBD'} vs {match.team2Name ?? match.team2Label ?? 'TBD'}</p>
          </div>

          {isVolleyball ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-medium text-gray-500 uppercase tracking-wide">
                <span className="w-10 text-center">Set</span>
                <span className="flex-1 text-center truncate">{match.team1Name ?? match.team1Label ?? 'TBD'}</span>
                <span className="w-4" />
                <span className="flex-1 text-center truncate">{match.team2Name ?? match.team2Label ?? 'TBD'}</span>
              </div>
              {sets.map((set, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="text-xs text-gray-500 w-10 text-center font-semibold">{i + 1}</span>
                  <div className="flex-1 flex justify-center">
                    <input
                      data-autofocus={i === 0 ? true : undefined}
                      value={set.s1}
                      aria-label={`${match.team1Name ?? match.team1Label ?? 'TBD'}, set ${i + 1}`}
                      onChange={(e) => updateSet(i, 's1', e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
                      type="number" inputMode="numeric" pattern="[0-9]*" min={0}
                      className="w-16 h-12 border-2 rounded-xl text-2xl font-bold tabular-nums text-center focus:outline-none focus:border-brand-primary"
                      placeholder="0"
                    />
                  </div>
                  <span className="text-gray-300 font-bold text-lg w-4 text-center">–</span>
                  <div className="flex-1 flex justify-center">
                    <input
                      value={set.s2}
                      aria-label={`${match.team2Name ?? match.team2Label ?? 'TBD'}, set ${i + 1}`}
                      onChange={(e) => updateSet(i, 's2', e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
                      type="number" inputMode="numeric" pattern="[0-9]*" min={0}
                      className="w-16 h-12 border-2 rounded-xl text-2xl font-bold tabular-nums text-center focus:outline-none focus:border-brand-primary"
                      placeholder="0"
                    />
                  </div>
                  {sets.length > 1 && (
                    <button type="button" onClick={() => setSets((p) => p.filter((_, j) => j !== i))}
                      aria-label={`Remove set ${i + 1}`}
                      className="press min-w-10 min-h-10 -mr-2 rounded-full text-gray-500 hover:text-red-600 hover:bg-red-50 text-xl text-center">×</button>
                  )}
                </div>
              ))}
              {sets.length < MAX_SETS && (
                <button type="button"
                  onClick={() => setSets((prev) => [...prev, { s1: '', s2: '' }])}
                  className="press min-h-10 text-sm font-medium text-brand-ink hover:underline pl-10">
                  + Add set {sets.length + 1}
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-start justify-around gap-2 py-1">
              <div className="flex flex-col items-center gap-2 min-w-0">
                <span className="text-xs font-medium text-gray-500 uppercase tracking-wide truncate max-w-[100px] text-center">{match.team1Name ?? match.team1Label ?? 'TBD'}</span>
                <div className="flex items-center gap-2">
                  <button type="button"
                    onClick={() => setS1((v) => String(Math.max(0, parseInt(v || '0') - 1)))}
                    aria-label={`One less for ${match.team1Name ?? match.team1Label ?? 'TBD'}`}
                    className="w-10 h-10 rounded-full bg-gray-100 text-xl font-bold text-gray-600 hover:bg-gray-200 press flex items-center justify-center select-none">−</button>
                  <input
                    data-autofocus
                    value={s1} onChange={(e) => setS1(e.target.value)}
                    aria-label={`${match.team1Name ?? match.team1Label ?? 'TBD'} score`}
                    onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
                    type="number" inputMode="numeric" pattern="[0-9]*" min={0}
                    className="w-14 text-4xl font-bold tabular-nums text-center border-0 bg-transparent rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
                    placeholder="0"
                  />
                  <button type="button"
                    onClick={() => setS1((v) => String(parseInt(v || '0') + 1))}
                    aria-label={`One more for ${match.team1Name ?? match.team1Label ?? 'TBD'}`}
                    className="w-10 h-10 rounded-full text-white text-xl font-bold press flex items-center justify-center select-none"
                    style={{ backgroundColor: 'var(--brand-primary)' }}>+</button>
                </div>
              </div>
              <div className="text-3xl font-bold text-gray-200 mt-8 shrink-0">–</div>
              <div className="flex flex-col items-center gap-2 min-w-0">
                <span className="text-xs font-medium text-gray-500 uppercase tracking-wide truncate max-w-[100px] text-center">{match.team2Name ?? match.team2Label ?? 'TBD'}</span>
                <div className="flex items-center gap-2">
                  <button type="button"
                    onClick={() => setS2((v) => String(Math.max(0, parseInt(v || '0') - 1)))}
                    aria-label={`One less for ${match.team2Name ?? match.team2Label ?? 'TBD'}`}
                    className="w-10 h-10 rounded-full bg-gray-100 text-xl font-bold text-gray-600 hover:bg-gray-200 press flex items-center justify-center select-none">−</button>
                  <input
                    value={s2} onChange={(e) => setS2(e.target.value)}
                    aria-label={`${match.team2Name ?? match.team2Label ?? 'TBD'} score`}
                    onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
                    type="number" inputMode="numeric" pattern="[0-9]*" min={0}
                    className="w-14 text-4xl font-bold tabular-nums text-center border-0 bg-transparent rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
                    placeholder="0"
                  />
                  <button type="button"
                    onClick={() => setS2((v) => String(parseInt(v || '0') + 1))}
                    aria-label={`One more for ${match.team2Name ?? match.team2Label ?? 'TBD'}`}
                    className="w-10 h-10 rounded-full text-white text-xl font-bold press flex items-center justify-center select-none"
                    style={{ backgroundColor: 'var(--brand-primary)' }}>+</button>
                </div>
              </div>
            </div>
          )}

          {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
          <div className="flex gap-2 pt-1">
            <button
              onClick={submit} disabled={isPending}
              className="flex-1 py-3 rounded-xl text-sm font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {isPending ? 'Saving…' : 'Save score'}
            </button>
            <button onClick={onClose} className="flex-1 py-3 rounded-xl text-sm border text-gray-600 hover:bg-gray-50">
              Cancel
            </button>
          </div>
        </div>
    </>
  )
}

// ── Swap slot type ────────────────────────────────────────────────────────────
type SwapSlot = { matchId: string; slot: 1 | 2 }

// ── Match card ────────────────────────────────────────────────────────────────

/**
 * An admin's tools for one match — score, advance without a score (hand-built
 * brackets), clear result, edit match. One component for the diagram card
 * (`layout="card"`, stacked rows) and the phone list (`layout="row"`, a
 * wrapping button row), so a playoff night on a phone doesn't mean panning a
 * 1000px diagram to hit 10px links.
 */
function MatchAdminActions({
  match, bracketId, leagueId, sport, allTeams, manualControls = false, layout,
}: {
  match: BracketMatchData
  bracketId: string
  leagueId: string
  sport?: string
  allTeams?: TeamRef[]
  manualControls?: boolean
  layout: 'card' | 'row'
}) {
  const [scoreOpen, setScoreOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [advancePick, setAdvancePick] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const router = useRouter()

  const isCompleted = match.status === 'completed'
  const isReady = match.status === 'ready'
  const isBye = match.isBye
  const isDeclared = isCompleted && match.score1 === null && match.score2 === null

  function run(action: () => Promise<{ error: string | null }>) {
    setErr(null)
    startTransition(async () => {
      const r = await action()
      if (r.error) { setErr(r.error); return }
      setAdvancePick(false)
      router.refresh()
    })
  }

  async function clearResult() {
    // Cascades: pulls the advanced teams back out of later rounds.
    if (!(await confirmAction({
      title: isDeclared ? 'Undo this result?' : 'Clear this result?',
      message: isDeclared
        ? 'The winner is pulled back out of the next match.'
        : 'The score is removed and both teams are pulled back out of later matches.',
      confirmLabel: 'Clear result',
      destructive: true,
    }))) return
    run(() => clearBracketMatchResult({ matchId: match.id, bracketId, leagueId }))
  }

  const canScore = (isReady || isCompleted) && !isBye
  const canAdvance = manualControls && !isBye && !isCompleted && !!(match.team1Id || match.team2Id)
  // Game-linked matches clear through the Edit modal instead.
  const canClear = isCompleted && !match.gameId
  const canEdit = !!allTeams && !isBye
  const card = layout === 'card'
  const rowBtn = 'press inline-flex items-center justify-center min-h-10 px-3 rounded-lg border text-xs font-medium'

  const advancePicker = advancePick && (
    <div className={card ? 'px-2 py-1.5 space-y-1 border-t' : 'basis-full space-y-1.5 pt-1'}>
      <p className="text-xs text-gray-500 text-center">Advance without a score:</p>
      <div className="flex gap-1.5">
        {([[match.team1Id, match.team1Name], [match.team2Id, match.team2Name]] as const)
          .filter(([id]) => !!id)
          .map(([id, name]) => (
            <button
              key={id}
              type="button"
              disabled={isPending}
              onClick={() => run(() => declareMatchWinner({ matchId: match.id, bracketId, leagueId, winnerTeamId: id! }))}
              className="press flex-1 min-h-10 truncate rounded-lg border border-green-200 bg-green-50 px-2 text-xs font-medium text-green-800 hover:bg-green-100 disabled:opacity-50"
            >
              {name ?? 'TBD'}
            </button>
          ))}
        <button
          type="button"
          onClick={() => setAdvancePick(false)}
          aria-label="Cancel"
          className="press min-h-10 min-w-10 rounded-lg border text-sm text-gray-500 hover:text-gray-700"
        >
          ✕
        </button>
      </div>
    </div>
  )

  return (
    <>
      <Overlay
        open={scoreOpen}
        onClose={() => setScoreOpen(false)}
        variant="sheet"
        label="Enter match score"
        panelClassName="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl shadow-xl overflow-hidden"
      >
        <ScoreModal
          match={match} bracketId={bracketId} leagueId={leagueId} sport={sport}
          onClose={() => setScoreOpen(false)}
        />
      </Overlay>
      {allTeams && (
        <MatchEditModal
          open={editOpen}
          match={match} bracketId={bracketId} leagueId={leagueId}
          allTeams={allTeams}
          onClose={() => setEditOpen(false)}
        />
      )}

      {card ? (
        <>
          {canScore && (
            <div className="border-t">
              <button
                onClick={() => setScoreOpen(true)}
                className="press w-full px-3 min-h-10 text-xs font-semibold text-center hover:bg-gray-50"
                style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}
              >
                {isCompleted ? 'Edit score' : 'Enter score →'}
              </button>
            </div>
          )}
          {canAdvance && (advancePick ? advancePicker : (
            <div className="border-t">
              <button
                onClick={() => setAdvancePick(true)}
                className="press w-full px-3 min-h-10 text-xs font-medium text-center text-gray-600 hover:bg-gray-50 hover:text-green-700"
                title="Declare a winner with no score — a walkover, forfeit, or your call"
              >
                ✓ Advance a team
              </button>
            </div>
          ))}
          {canClear && (
            <div className="border-t">
              <button
                onClick={clearResult}
                disabled={isPending}
                className="press w-full px-3 min-h-10 text-xs font-medium text-center text-gray-500 hover:bg-gray-50 hover:text-red-600 disabled:opacity-50"
                title={isDeclared ? 'Undo the declared result and pull the winner back' : 'Remove the score and pull the teams back out of later matches'}
              >
                ↺ Clear result
              </button>
            </div>
          )}
          {err && <p role="alert" className="px-3 py-1 text-xs text-red-600 border-t">{err}</p>}
          {canEdit && (
            <div className="border-t">
              <button
                onClick={() => setEditOpen(true)}
                className="press w-full px-3 min-h-10 text-xs font-medium text-center text-gray-600 hover:bg-gray-50 hover:text-gray-800"
              >
                ✎ Edit match
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="border-t px-3 py-2 flex flex-wrap items-center gap-2">
          {canScore && (
            <button
              onClick={() => setScoreOpen(true)}
              className={`${rowBtn} border-transparent bg-brand-primary text-on-brand font-semibold`}
            >
              {isCompleted ? 'Edit score' : 'Enter score'}
            </button>
          )}
          {canAdvance && !advancePick && (
            <button onClick={() => setAdvancePick(true)} className={`${rowBtn} text-gray-700 hover:bg-gray-50`}>
              ✓ Advance a team
            </button>
          )}
          {canClear && (
            <button onClick={clearResult} disabled={isPending} className={`${rowBtn} text-gray-600 hover:text-red-600 hover:bg-gray-50 disabled:opacity-50`}>
              ↺ Clear result
            </button>
          )}
          {canEdit && (
            <button onClick={() => setEditOpen(true)} className={`${rowBtn} text-gray-700 hover:bg-gray-50`}>
              ✎ Edit match
            </button>
          )}
          {manualControls && allTeams && !isCompleted && !isBye && ([1, 2] as const)
            .filter((slot) => !(slot === 1 ? match.team1Id : match.team2Id))
            .map((slot) => (
              <select
                key={slot}
                value=""
                disabled={isPending}
                onChange={(e) => {
                  const teamId = e.target.value
                  if (teamId) run(() => overrideBracketSlot({ matchId: match.id, bracketId, leagueId, slot, teamId }))
                }}
                aria-label={`Seat a team in slot ${slot}`}
                className="min-h-10 max-w-full rounded-lg border border-dashed border-gray-300 bg-white px-2 text-base sm:text-xs text-gray-600"
              >
                <option value="">Seat a team (slot {slot})…</option>
                {allTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            ))}
          {canAdvance && advancePicker}
          {err && <p role="alert" className="basis-full text-xs text-red-600">{err}</p>}
        </div>
      )}
    </>
  )
}

function MatchCard({
  match,
  bracketId,
  leagueId,
  isAdmin,
  sport,
  allTeams,
  swapMode = false,
  swapSlotA,
  onSwapSlotClick,
  manualControls = false,
}: {
  match: BracketMatchData
  bracketId: string
  leagueId: string
  isAdmin: boolean
  sport?: string
  allTeams?: TeamRef[]
  swapMode?: boolean
  swapSlotA?: SwapSlot | null
  onSwapSlotClick?: (matchId: string, slot: 1 | 2) => void
  /** Hand-built brackets (M3): in-place slot pickers + declare winner / clear result. */
  manualControls?: boolean
}) {
  const [manualErr, setManualErr] = useState<string | null>(null)
  const [isManualPending, startManualTransition] = useTransition()
  const manualRouter = useRouter()
  const timezone = useBracketTimezone()

  const isTbd = match.status === 'pending'
  const isCompleted = match.status === 'completed'
  const isBye = match.isBye
  // Declared result: completed with no score recorded (walkover / admin call)
  const isDeclared = isCompleted && match.score1 === null && match.score2 === null

  // A phone scoreboard broadcasting this match right now (shared channel, one
  // subscription per event regardless of how many cards render). Single-match
  // hook: the card re-renders only when ITS board changes, not on every
  // broadcast, heartbeat and prune tick for the event. Finished matches and
  // byes don't subscribe at all — a completed bracket opens no channel.
  const live = useLiveScore(leagueId, !isCompleted && !isBye ? match.id : null)

  // Medal matches: gold decides 1st/2nd, bronze decides 3rd. Trophies appear
  // once the match is completed.
  const medalFor = (teamId: string | null): string => {
    if (!isCompleted || !match.medalMatch || !teamId || !match.winnerTeamId) return ''
    const won = match.winnerTeamId === teamId
    if (match.medalMatch === 'gold') return won ? ' 🥇' : ' 🥈'
    return won ? ' 🥉' : ''
  }

  function runManual(action: () => Promise<{ error: string | null }>) {
    setManualErr(null)
    startManualTransition(async () => {
      const r = await action()
      if (r.error) { setManualErr(r.error); return }
      manualRouter.refresh()
    })
  }

  /** In-place seat picker for an empty slot (manual brackets only). */
  function slotPicker(slot: 1 | 2) {
    if (!allTeams) return null
    return (
      <select
        value=""
        disabled={isManualPending}
        onChange={(e) => {
          const teamId = e.target.value
          if (!teamId) return
          runManual(() => overrideBracketSlot({ matchId: match.id, bracketId, leagueId, slot, teamId }))
        }}
        onClick={(e) => e.stopPropagation()}
        className="w-full text-xs text-gray-400 bg-transparent border border-dashed border-gray-300 rounded px-1 py-0.5 hover:border-gray-400 hover:text-gray-600 cursor-pointer"
        aria-label={`Seat a team in slot ${slot}`}
      >
        <option value="">— seat team —</option>
        {allTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    )
  }

  return (
    <>
      <div className={`w-52 rounded-lg border text-sm shadow-sm ${
        isCompleted ? 'bg-white opacity-90' : isTbd ? 'bg-gray-50 border-dashed border-gray-300' : 'bg-white'
      }`}>
        {(match.court || match.scheduledAt || match.medalMatch) && (
          <div className="px-3 pt-2 text-xs text-gray-600 flex items-center gap-1.5 flex-wrap">
            {match.medalMatch && (
              <span className={`font-semibold uppercase tracking-wide ${match.medalMatch === 'gold' ? 'text-amber-600' : 'text-orange-700'}`}>
                {match.medalMatch === 'gold' ? '🥇 Gold Medal Match' : '🥉 Bronze Medal Match'}
              </span>
            )}
            {match.medalMatch && (match.court || match.scheduledAt) && <span>·</span>}
            {match.court && <span>Court {match.court}</span>}
            {match.court && match.scheduledAt && <span>·</span>}
            {match.scheduledAt && (
              <span>{fmtMatchTime(match.scheduledAt, timezone)}</span>
            )}
          </div>
        )}

        {/* Slot 1 */}
        {swapMode && !isCompleted && !isBye ? (
          <button
            type="button"
            onClick={() => onSwapSlotClick?.(match.id, 1)}
            className={`w-full flex items-center justify-between px-3 py-2 border-b text-left transition-colors ${
              swapSlotA?.matchId === match.id && swapSlotA?.slot === 1
                ? 'bg-blue-100 ring-2 ring-inset ring-blue-400'
                : swapSlotA
                ? 'hover:bg-blue-50 ring-1 ring-inset ring-blue-200'
                : 'hover:bg-blue-50 ring-1 ring-inset ring-blue-200'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {match.team1Seed && <span className="text-xs text-gray-500 w-4 shrink-0">{match.team1Seed}</span>}
              <span className="truncate font-medium">{match.team1Name ?? match.team1Label ?? 'TBD'}</span>
            </div>
          </button>
        ) : (
          <div className={`flex items-center justify-between px-3 py-2 border-b ${
            isCompleted && match.winnerTeamId === match.team1Id ? 'bg-green-50' : ''
          }`}>
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {match.team1Seed && <span className="text-xs text-gray-500 w-4 shrink-0">{match.team1Seed}</span>}
              {manualControls && !isCompleted && !match.team1Id && !match.team1Label ? (
                slotPicker(1)
              ) : (
                <>
                  {match.team1Id && (
                    <TeamAvatar logoUrl={match.team1LogoUrl ?? null} color={match.team1Color ?? null} name={match.team1Name ?? '?'} size="xs" />
                  )}
                  <span className={`truncate font-medium ${isCompleted && match.winnerTeamId === match.team1Id ? 'text-green-700' : isTbd ? 'text-gray-500' : ''}`}>
                    {match.team1Name ?? match.team1Label ?? 'TBD'}{medalFor(match.team1Id)}
                    {isCompleted && match.winnerTeamId === match.team1Id && <span className="sr-only"> (winner)</span>}
                  </span>
                </>
              )}
            </div>
            <span className={`font-bold tabular-nums text-sm ml-2 ${live ? 'text-red-600' : ''}`}>
              {live && <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 motion-safe:animate-pulse mr-1 align-middle" aria-hidden="true" />}
              {live && <span className="sr-only">Live score: </span>}
              {isCompleted && match.score1 !== null ? match.score1 : live ? <ScoreTick value={live.a} /> : (isDeclared && match.winnerTeamId === match.team1Id ? 'W' : '')}
            </span>
          </div>
        )}

        {/* Slot 2 */}
        {swapMode && !isCompleted && !isBye ? (
          <button
            type="button"
            onClick={() => onSwapSlotClick?.(match.id, 2)}
            className={`w-full flex items-center justify-between px-3 py-2 text-left transition-colors ${
              swapSlotA?.matchId === match.id && swapSlotA?.slot === 2
                ? 'bg-blue-100 ring-2 ring-inset ring-blue-400'
                : 'hover:bg-blue-50 ring-1 ring-inset ring-blue-200'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {match.team2Seed && <span className="text-xs text-gray-500 w-4 shrink-0">{match.team2Seed}</span>}
              <span className="truncate font-medium">{match.team2Name ?? match.team2Label ?? 'TBD'}</span>
            </div>
          </button>
        ) : (
          <div className={`flex items-center justify-between px-3 py-2 ${
            isCompleted && match.winnerTeamId === match.team2Id ? 'bg-green-50' : ''
          }`}>
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {match.team2Seed && <span className="text-xs text-gray-500 w-4 shrink-0">{match.team2Seed}</span>}
              {manualControls && !isCompleted && !isBye && !match.team2Id && !match.team2Label ? (
                slotPicker(2)
              ) : (
                <>
                  {match.team2Id && !isBye && (
                    <TeamAvatar logoUrl={match.team2LogoUrl ?? null} color={match.team2Color ?? null} name={match.team2Name ?? '?'} size="xs" />
                  )}
                  <span className={`truncate font-medium ${
                    isBye ? 'text-gray-300 italic' :
                    isCompleted && match.winnerTeamId === match.team2Id ? 'text-green-700' :
                    isTbd ? 'text-gray-500' : ''
                  }`}>
                    {isBye ? 'Bye' : (match.team2Name ?? match.team2Label ?? 'TBD')}{medalFor(match.team2Id)}
                    {isCompleted && match.winnerTeamId === match.team2Id && <span className="sr-only"> (winner)</span>}
                  </span>
                </>
              )}
            </div>
            <span className="font-bold tabular-nums text-sm ml-2">
              {isCompleted && match.score2 !== null ? match.score2 : live ? <span className="text-red-600"><ScoreTick value={live.b} /></span> : (isDeclared && match.winnerTeamId === match.team2Id ? 'W' : '')}
            </span>
          </div>
        )}

        {isCompleted && match.sets && match.sets.length > 0 && (
          <div className="px-3 py-1.5 border-t bg-gray-50 flex gap-2 flex-wrap">
            {match.sets.map((s, i) => (
              <span key={i} className="text-[11px] text-gray-500">
                <span className="font-medium text-gray-700">{s.s1}–{s.s2}</span>
              </span>
            ))}
          </div>
        )}

        {!swapMode && isAdmin && (
          <MatchAdminActions
            match={match} bracketId={bracketId} leagueId={leagueId} sport={sport}
            allTeams={allTeams} manualControls={manualControls} layout="card"
          />
        )}
        {manualErr && <p role="alert" className="px-3 py-1 text-xs text-red-600 border-t">{manualErr}</p>}
      </div>
    </>
  )
}

// ── Bracket diagram (reusable for both WB and LB sections) ───────────────────

// MATCH_HEIGHT must accommodate the tallest possible card:
//   court/time header (~24px) + 2 team rows (~72px) + score row + "Edit Match"
//   link (~70px). Generous headroom keeps the Edit link clear of the card below
//   once a score is entered.
const MATCH_HEIGHT = 184
const MATCH_GAP = 40
const ROUND_WIDTH = 264

function BracketDiagram({
  matches,
  bracketId,
  leagueId,
  isAdmin,
  sport,
  bracketSize,
  roundNames = null,
  firstRoundMatchCount,
  roundSortAscending = false,
  allTeams,
  swapMode,
  swapSlotA,
  onSwapSlotClick,
  manualControls = false,
  champion = null,
}: {
  matches: BracketMatchData[]
  bracketId: string
  leagueId: string
  isAdmin: boolean
  sport?: string
  bracketSize: number
  roundNames?: Record<string, string> | null
  firstRoundMatchCount: number
  /** LB rounds use ascending order (LBR1 left → LBR4 right); WB uses descending */
  roundSortAscending?: boolean
  allTeams?: TeamRef[]
  swapMode?: boolean
  swapSlotA?: SwapSlot | null
  onSwapSlotClick?: (matchId: string, slot: 1 | 2) => void
  /** Hand-built brackets (M3): in-place slot pickers + declare winner. */
  manualControls?: boolean
  /** When set, the champion is rendered inline to the right of the final match */
  champion?: string | null
}) {
  const roundNumbers = Array.from(new Set(matches.map((m) => m.roundNumber)))
    .sort((a, b) => roundSortAscending ? a - b : b - a)

  const totalHeight = firstRoundMatchCount * (MATCH_HEIGHT + MATCH_GAP) - MATCH_GAP

  function matchesForRound(rn: number) {
    return matches
      .filter((m) => m.roundNumber === rn)
      .sort((a, b) => a.matchNumber - b.matchNumber)
  }

  const CHAMPION_WIDTH = 150

  return (
    <div className="overflow-x-auto pb-2 -mx-4 px-4">
      <div style={{ minWidth: roundNumbers.length * ROUND_WIDTH + 32 + (champion ? CHAMPION_WIDTH : 0) }}>
        {/* Round labels */}
        <div className="flex mb-3">
          {roundNumbers.map((rn) => (
            <div key={rn} style={{ width: ROUND_WIDTH, flexShrink: 0 }}>
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-500 px-2">
                {roundDisplayName(roundNames, rn, bracketSize)}
              </p>
            </div>
          ))}
        </div>

        {/* Match columns */}
        <div className="flex items-start" style={{ height: totalHeight, gap: 0 }}>
          {roundNumbers.map((rn, colIdx) => {
            const roundMatches = matchesForRound(rn)
            const matchesInRound = roundMatches.length
            const slotHeight = totalHeight / matchesInRound

            return (
              <div key={rn} style={{ width: ROUND_WIDTH, flexShrink: 0, position: 'relative', height: totalHeight }}>
                {roundMatches.map((match, i) => {
                  const top = i * slotHeight + (slotHeight - MATCH_HEIGHT) / 2
                  const isLastCol = colIdx === roundNumbers.length - 1

                  return (
                    <div key={match.id} style={{ position: 'absolute', top, left: 8, right: 8 }}>
                      {/* Right horizontal connector — between rounds, or final → champion */}
                      {(!isLastCol || (isLastCol && !!champion)) && (
                        <div style={{
                          position: 'absolute', right: -8, top: MATCH_HEIGHT / 2,
                          width: 8, height: 1, backgroundColor: '#4b5563',
                        }} />
                      )}
                      {/* Left vertical connector */}
                      {colIdx > 0 && (
                        <div style={{
                          position: 'absolute', left: -8,
                          top: MATCH_HEIGHT / 2 - slotHeight / 4,
                          width: 8, height: slotHeight / 2,
                          borderLeft: '1px solid #4b5563',
                          borderTop: '1px solid #4b5563',
                          borderBottom: '1px solid #4b5563',
                        }} />
                      )}
                      <MatchCard
                        match={match} bracketId={bracketId} leagueId={leagueId}
                        isAdmin={isAdmin} sport={sport} allTeams={allTeams}
                        swapMode={swapMode} swapSlotA={swapSlotA} onSwapSlotClick={onSwapSlotClick}
                        manualControls={manualControls}
                      />
                    </div>
                  )
                })}
              </div>
            )
          })}

          {/* Champion — vertically centered with the final match, to its right */}
          {champion && (
            <div
              style={{ width: CHAMPION_WIDTH, height: totalHeight }}
              className="flex flex-col justify-center shrink-0 pl-3"
            >
              <p className="text-[10px] uppercase tracking-widest text-gray-500 mb-1">Champion</p>
              <p
                className="text-lg font-bold leading-tight"
                style={{ fontFamily: 'var(--brand-heading-font)', color: 'var(--brand-primary-ink, var(--brand-primary))' }}
              >
                🏆 {champion}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Score list view ───────────────────────────────────────────────────────────

function BracketScoreList({
  bracket,
  leagueId,
  sport,
  readOnly = false,
  allTeams,
  manualControls = false,
}: {
  bracket: BracketData
  leagueId: string
  sport?: string
  /** Players: the same readable round-by-round list, without admin tools. */
  readOnly?: boolean
  allTeams?: TeamRef[]
  manualControls?: boolean
}) {
  const timezone = useBracketTimezone()
  const bracketSize = bracket.bracketSize
  // No channel once every match is decided.
  const liveBoards = useLiveScores(bracket.matches.some((m) => m.status !== 'completed' && !m.isBye) ? leagueId : null)

  const isDE = bracket.bracketType === 'double_elimination'
  const roundNumbers = Array.from(new Set(bracket.matches.map((m) => m.roundNumber)))
    .sort((a, b) => {
      if (!isDE) return b - a // SE: descending (QF=4 first, Final=1 last)
      // DE: WB rounds first in play order, then LB rounds ascending, then GF
      const sideA = a < LB_ROUND_BASE ? 0 : a < GF_ROUND ? 1 : 2
      const sideB = b < LB_ROUND_BASE ? 0 : b < GF_ROUND ? 1 : 2
      if (sideA !== sideB) return sideA - sideB
      if (sideA === 0) return b - a // WB: descending
      return a - b // LB and GF: ascending
    })

  return (
    <div className="space-y-6">
      {/* A sheet, like the bracket diagram's: inline it rendered at the top of
          the list — off-screen when the tapped match was further down. */}

      {roundNumbers.map((rn) => {
        const matches = bracket.matches
          .filter((m) => m.roundNumber === rn)
          .sort((a, b) => a.matchNumber - b.matchNumber)

        return (
          <div key={rn}>
            <h3 className="text-xs font-semibold uppercase tracking-widest text-gray-500 mb-2">
              {roundDisplayName(bracket.roundNames, rn, bracketSize)}
            </h3>
            <div className="space-y-2">
              {matches.map((match) => {
                const isPending = match.status === 'pending'
                const isReady = match.status === 'ready'
                const isCompleted = match.status === 'completed'
                const isBye = match.isBye

                return (
                  <div
                    key={match.id}
                    className={`bg-white rounded-lg border overflow-hidden ${
                      isReady ? 'border-orange-200' : ''
                    } ${isPending ? 'bg-gray-50 border-dashed' : ''}`}
                  >
                    <div className="px-4 py-3">
                      {(match.court || match.scheduledAt) && (
                        <p className="text-xs font-medium text-gray-600 mb-1">
                          {match.court && `Court ${match.court}`}
                          {match.court && match.scheduledAt && ' · '}
                          {match.scheduledAt && fmtMatchTime(match.scheduledAt, timezone)}
                        </p>
                      )}
                      <div className="flex items-center justify-between gap-3">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className={`flex items-center gap-1.5 ${isCompleted && match.winnerTeamId === match.team1Id ? 'text-green-700 font-semibold' : ''}`}>
                            {match.team1Seed && <span className="text-xs text-gray-500 w-4 shrink-0">{match.team1Seed}</span>}
                            <span className="text-sm truncate">{match.team1Name ?? match.team1Label ?? 'TBD'}{isCompleted && match.winnerTeamId === match.team1Id && <span className="sr-only"> (winner)</span>}</span>
                          </div>
                          <div className={`flex items-center gap-1.5 ${isCompleted && match.winnerTeamId === match.team2Id ? 'text-green-700 font-semibold' : isBye ? 'text-gray-300 italic' : ''}`}>
                            {match.team2Seed && <span className="text-xs text-gray-500 w-4 shrink-0">{match.team2Seed}</span>}
                            <span className="text-sm truncate">{isBye ? 'Bye' : (match.team2Name ?? match.team2Label ?? 'TBD')}{isCompleted && match.winnerTeamId === match.team2Id && <span className="sr-only"> (winner)</span>}</span>
                          </div>
                        </div>
                        {isCompleted && (
                          <div className="shrink-0 text-right">
                            <div className={`text-sm font-bold tabular-nums ${match.winnerTeamId === match.team1Id ? 'text-green-700' : 'text-gray-700'}`}>
                              {match.score1 ?? '–'}
                            </div>
                            <div className={`text-sm font-bold tabular-nums ${match.winnerTeamId === match.team2Id ? 'text-green-700' : 'text-gray-700'}`}>
                              {match.score2 ?? '–'}
                            </div>
                          </div>
                        )}
                        {!isCompleted && liveBoards[match.id] && (
                          <div className="shrink-0 text-right">
                            <div className="text-sm font-bold tabular-nums text-red-600">
                              <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 motion-safe:animate-pulse mr-1 align-middle" />
                              <ScoreTick value={liveBoards[match.id].a} />
                            </div>
                            <div className="text-sm font-bold tabular-nums text-red-600"><ScoreTick value={liveBoards[match.id].b} /></div>
                          </div>
                        )}
                        {isReady && !readOnly && !liveBoards[match.id] && (
                          <span className="shrink-0 text-xs font-medium text-orange-600">No score</span>
                        )}
                      </div>
                    </div>

                    {!readOnly && (
                      <MatchAdminActions
                        match={match} bracketId={bracket.id} leagueId={leagueId} sport={sport}
                        allTeams={allTeams} manualControls={manualControls} layout="row"
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ── Main BracketView ──────────────────────────────────────────────────────────

export function BracketView({ bracket, leagueId, isAdmin = false, sport, timezone, allTeams }: Props) {
  // Players start on 'auto': the readable list on phones, the diagram from
  // sm up — decided in CSS, so a phone never flashes the 1000px diagram.
  // Admins too: on a phone their list rows carry every match tool
  // (MatchAdminActions), so playoff night doesn't mean panning the diagram.
  const [view, setView] = useState<'auto' | 'bracket' | 'list'>('auto')
  const autoView = view === 'auto'
  const [swapMode, setSwapMode] = useState(false)
  const [swapSlotA, setSwapSlotA] = useState<SwapSlot | null>(null)
  const [swapErr, setSwapErr] = useState<string | null>(null)
  const [isSwapping, startSwapTransition] = useTransition()
  const [bestLoserResult, setBestLoserResult] = useState<{ candidates: BestLoserCandidate[]; advancedTeamName: string } | null>(null)
  const [bestLoserErr, setBestLoserErr] = useState<string | null>(null)
  const [isBestLoserPending, startBestLoserTransition] = useTransition()
  const router = useRouter()
  const bracketSize = bracket.bracketSize
  const isDE = bracket.bracketType === 'double_elimination'
  // Hand-built brackets (M3): in-place seat pickers + score-less advancement
  const manualControls = isAdmin && bracket.bracketType === 'custom'

  const pendingScoreCount = bracket.matches.filter((m) => m.status === 'ready').length

  // Split matches for DE
  const wbMatches = bracket.matches.filter((m) => m.roundNumber < LB_ROUND_BASE)
  const lbMatches = bracket.matches.filter((m) => m.roundNumber >= LB_ROUND_BASE && m.roundNumber < GF_ROUND)
  const gfMatch = bracket.matches.find((m) => m.roundNumber >= GF_ROUND)

  // For SE: separate 3rd place match
  const thirdPlaceMatch = !isDE && bracket.thirdPlaceGame
    ? bracket.matches.find((m) => m.roundNumber === 1 && m.matchNumber === 2)
    : null

  const seMatches = !isDE ? bracket.matches.filter((m) => !(thirdPlaceMatch && m.id === thirdPlaceMatch.id)) : []

  // First-round match counts for diagram height
  const seFirstRoundCount = (() => {
    const rounds = Array.from(new Set(seMatches.map((m) => m.roundNumber))).sort((a, b) => b - a)
    return rounds.length > 0 ? seMatches.filter((m) => m.roundNumber === rounds[0]).length : 1
  })()

  const wbFirstRoundCount = (() => {
    const rounds = Array.from(new Set(wbMatches.map((m) => m.roundNumber))).sort((a, b) => b - a)
    return rounds.length > 0 ? wbMatches.filter((m) => m.roundNumber === rounds[0]).length : 1
  })()

  const lbFirstRoundCount = (() => {
    const rounds = Array.from(new Set(lbMatches.map((m) => m.roundNumber))).sort((a, b) => a - b)
    return rounds.length > 0 ? lbMatches.filter((m) => m.roundNumber === rounds[0]).length : 1
  })()

  // Champion callout: different for SE vs DE. A gold medal match, when marked
  // (hand-built brackets), is the title decider regardless of round numbers.
  const goldMatch = bracket.matches.find((m) => m.medalMatch === 'gold')
  const champion = (() => {
    if (goldMatch) {
      if (!goldMatch.winnerTeamId) return null
      return goldMatch.winnerTeamId === goldMatch.team1Id ? goldMatch.team1Name : goldMatch.team2Name
    }
    if (isDE) {
      if (!gfMatch?.winnerTeamId) return null
      return gfMatch.winnerTeamId === gfMatch.team1Id ? gfMatch.team1Name : gfMatch.team2Name
    }
    const final = bracket.matches.find((m) => m.roundNumber === 1 && m.matchNumber === 1)
    if (!final?.winnerTeamId) return null
    return final.winnerTeamId === final.team1Id ? final.team1Name : final.team2Name
  })()

  // Podium: assembled from the medal matches once they complete.
  const bronzeMatch = bracket.matches.find((m) => m.medalMatch === 'bronze')
  const podium = (() => {
    if (!goldMatch?.winnerTeamId) return null
    const gold = goldMatch.winnerTeamId === goldMatch.team1Id ? goldMatch.team1Name : goldMatch.team2Name
    const silver = goldMatch.winnerTeamId === goldMatch.team1Id ? goldMatch.team2Name : goldMatch.team1Name
    const bronze = bronzeMatch?.winnerTeamId
      ? (bronzeMatch.winnerTeamId === bronzeMatch.team1Id ? bronzeMatch.team1Name : bronzeMatch.team2Name)
      : null
    return { gold, silver, bronze }
  })()

  // All-play / 6-team best loser panel
  const isAllPlay = bracket.bracketType === 'all_play'
  const isLegacy6Team = bracketSize === 6 && !isDE && !isAllPlay  // single_elimination 6-team created before all_play
  const maxRoundNumber = bracket.matches.length > 0 ? Math.max(...bracket.matches.map((m) => m.roundNumber)) : 0
  const r1Matches = bracket.matches.filter((m) => m.roundNumber === (isAllPlay ? maxRoundNumber : 3))
  const expectedR1Count = bracketSize === 14 ? 7 : 3
  const allR1Complete = r1Matches.length === expectedR1Count && r1Matches.every((m) => m.status === 'completed')
  // Best loser target: for all_play brackets, find the slot with 'Best Loser' label and no team.
  // For legacy 6-team single_elimination brackets, fall back to finding sfB (round 2 match 2) with empty slot 2.
  const bestLoserTargetMatch = isAllPlay
    ? bracket.matches.find((m) =>
        (m.team1Label === 'Best Loser' && !m.team1Id) ||
        (m.team2Label === 'Best Loser' && !m.team2Id)
      )
    : bracket.matches.find((m) => m.roundNumber === 2 && m.matchNumber === 2 && !m.team2Id)
  const is6TeamBracket = isLegacy6Team || isAllPlay
  const showBestLoserPanel = is6TeamBracket && isAdmin && allR1Complete && !!bestLoserTargetMatch

  function onAdvanceBestLoser() {
    setBestLoserErr(null)
    startBestLoserTransition(async () => {
      const r = await advanceBestLoser(bracket.id, leagueId)
      if (r.error) {
        setBestLoserErr(r.error)
        return
      }
      if (r.advanced && r.candidates) {
        setBestLoserResult({ candidates: r.candidates, advancedTeamName: r.advanced.teamName })
      }
      router.refresh()
    })
  }

  function onSwapSlotClick(matchId: string, slot: 1 | 2) {
    setSwapErr(null)
    if (!swapSlotA) {
      setSwapSlotA({ matchId, slot })
      return
    }
    // Clicking the same slot deselects
    if (swapSlotA.matchId === matchId && swapSlotA.slot === slot) {
      setSwapSlotA(null)
      return
    }
    // Execute swap
    const slotA = swapSlotA
    setSwapSlotA(null)
    setSwapMode(false)
    startSwapTransition(async () => {
      const r = await swapBracketTeams({
        bracketId: bracket.id,
        leagueId,
        slotA,
        slotB: { matchId, slot },
      })
      if (r?.error) {
        setSwapErr(r.error)
        return
      }
      router.refresh()
    })
  }

  return (
    <BracketTimezoneContext.Provider value={timezone ?? 'America/Toronto'}>
    <div>
      {/* View toggle — everyone; Swap teams is admin-only */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <button
          onClick={() => setView('bracket')}
          aria-pressed={view === 'bracket'}
          className={`press min-h-10 px-4 rounded-full text-sm font-medium ${
            view === 'bracket'
              ? 'bg-brand-secondary text-white'
              : autoView
                ? 'bg-gray-100 text-gray-700 sm:bg-brand-secondary sm:text-white'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
          }`}
        >
          Bracket
        </button>
        <button
          onClick={() => setView('list')}
          aria-pressed={view === 'list'}
          className={`press min-h-10 px-4 rounded-full text-sm font-medium flex items-center gap-1.5 ${
            view === 'list'
              ? 'bg-brand-primary text-on-brand'
              : autoView
                // max-sm: so globals.css's unlayered .bg-brand-primary text rule
                // can't put white text on the grey sm+ pill.
                ? 'bg-gray-100 text-gray-700 max-sm:bg-brand-primary max-sm:text-on-brand'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
          }`}
        >
          {isAdmin ? 'Score list' : 'List'}
          {isAdmin && pendingScoreCount > 0 && (
            <span className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${
              view === 'list' ? 'bg-white/30' : 'bg-orange-100 text-orange-700'
            }`}>
              {pendingScoreCount}
            </span>
          )}
        </button>
        {isAdmin && (view === 'bracket' || autoView) && (
          <button
            onClick={() => {
              setSwapMode((m) => !m)
              setSwapSlotA(null)
              setSwapErr(null)
            }}
            // Swapping works on the diagram only — hidden where 'auto' shows the list.
            className={`press min-h-10 px-4 rounded-full text-sm font-medium ${autoView ? 'max-sm:hidden' : ''} ${
              swapMode ? 'bg-brand-primary text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            ⇄ Swap teams
          </button>
        )}
      </div>

      {/* Swap mode banner */}
      {isAdmin && swapMode && (
        <div className="mb-3 px-4 py-2.5 rounded-lg bg-blue-50 border border-blue-200 text-sm text-blue-800 flex items-center justify-between gap-3">
          <span>
            {swapSlotA
              ? '✓ First slot selected — now click the second team slot to swap.'
              : 'Click a team slot to select it, then click another to swap them.'}
          </span>
          <button
            onClick={() => { setSwapMode(false); setSwapSlotA(null); setSwapErr(null) }}
            className="shrink-0 text-blue-600 hover:text-blue-800 font-medium text-xs"
          >
            Cancel
          </button>
        </div>
      )}
      {swapErr && (
        <p role="alert" className="mb-3 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-4 py-2">{swapErr}</p>
      )}

      {/* All-play best loser panel */}
      {showBestLoserPanel && !bestLoserResult && (
        <div className="mb-4 p-4 rounded-xl border border-amber-200 bg-amber-50 space-y-3">
          <div>
            <p className="text-sm font-semibold text-amber-900">Determine best loser</p>
            <p className="text-xs text-amber-700 mt-0.5">
              All first-round matches are complete. Rank the losing teams by score margin → set wins → point differential → total points → regular-season record to advance the best loser.
            </p>
          </div>
          {bestLoserErr && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-1.5">{bestLoserErr}</p>
          )}
          <button
            onClick={onAdvanceBestLoser}
            disabled={isBestLoserPending}
            className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50 transition-colors"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            {isBestLoserPending ? 'Calculating…' : 'Advance best loser →'}
          </button>
        </div>
      )}

      {/* All-play best loser result */}
      {bestLoserResult && (
        <div className="mb-4 p-4 rounded-xl border border-green-200 bg-green-50 space-y-3">
          <p className="text-sm font-semibold text-green-900">
            ✓ {bestLoserResult.advancedTeamName} advanced as best loser
          </p>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-green-800 uppercase tracking-wide">Loser rankings</p>
            {bestLoserResult.candidates.map((c, i) => (
              <div key={c.teamId} className={`flex items-center gap-2 text-xs rounded px-2 py-1 ${i === 0 ? 'bg-green-100 text-green-900 font-semibold' : 'text-green-800'}`}>
                <span className="w-4 shrink-0 text-center">{i + 1}.</span>
                <span className="flex-1">{c.teamName}</span>
                <span className="tabular-nums text-green-700">
                  {c.qfSetWins} QF sets · {c.qfPointDiff > 0 ? '+' : ''}{c.qfPointDiff} QF diff · {c.wins}W season
                </span>
              </div>
            ))}
          </div>
          <button
            onClick={() => setBestLoserResult(null)}
            className="text-xs text-green-700 hover:text-green-900 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Score list */}
      {(view === 'list' || autoView) && (
        <div className={autoView ? 'sm:hidden' : undefined}>
          {/* The diagram draws the champion beside the final; the list says it up top. */}
          {champion && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-amber-700">Champion</p>
              <p className="mt-0.5 text-lg font-bold text-gray-900" style={{ fontFamily: 'var(--brand-heading-font)' }}>🏆 {champion}</p>
              {podium && (
                <p className="mt-1 text-sm text-gray-700">
                  🥈 {podium.silver}{podium.bronze ? ` · 🥉 ${podium.bronze}` : ''}
                </p>
              )}
            </div>
          )}
          <BracketScoreList
            bracket={bracket} leagueId={leagueId} sport={sport} readOnly={!isAdmin}
            allTeams={isAdmin ? allTeams : undefined} manualControls={manualControls}
          />
        </div>
      )}

      {/* Bracket diagram */}
      {(view === 'bracket' || autoView) && (
        <div className={`bg-gray-900 rounded-xl p-4 sm:p-6 ${autoView ? 'hidden sm:block' : ''}`}>
          {isDE ? (
            /* ── Double elimination layout ─────────────────────────────── */
            <div className="space-y-8">
              {/* Winners Bracket */}
              {wbMatches.length > 0 && (
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-blue-400 mb-3">
                    Winners Bracket
                  </p>
                  <BracketDiagram
                    matches={wbMatches}
                    bracketId={bracket.id}
                    leagueId={leagueId}
                    isAdmin={isAdmin}
                    sport={sport}
                    bracketSize={bracketSize}
                    roundNames={bracket.roundNames}
                    firstRoundMatchCount={wbFirstRoundCount}
                    allTeams={allTeams}
                    swapMode={swapMode}
                    swapSlotA={swapSlotA}
                    onSwapSlotClick={onSwapSlotClick}
                    manualControls={manualControls}
                  />
                </div>
              )}

              {/* Losers Bracket */}
              {lbMatches.length > 0 && (
                <div className="pt-2 border-t border-gray-700">
                  <p className="text-xs font-bold uppercase tracking-widest text-amber-400 mb-3 mt-4">
                    Losers Bracket
                  </p>
                  <BracketDiagram
                    matches={lbMatches}
                    bracketId={bracket.id}
                    leagueId={leagueId}
                    isAdmin={isAdmin}
                    sport={sport}
                    bracketSize={bracketSize}
                    roundNames={bracket.roundNames}
                    firstRoundMatchCount={lbFirstRoundCount}
                    roundSortAscending
                    allTeams={allTeams}
                    swapMode={swapMode}
                    swapSlotA={swapSlotA}
                    onSwapSlotClick={onSwapSlotClick}
                    manualControls={manualControls}
                  />
                </div>
              )}

              {/* Grand Final */}
              {gfMatch && (
                <div className="pt-2 border-t border-gray-700">
                  <p className="text-xs font-bold uppercase tracking-widest text-purple-400 mb-3 mt-4">
                    Grand Final
                  </p>
                  <MatchCard
                    match={gfMatch}
                    bracketId={bracket.id}
                    leagueId={leagueId}
                    isAdmin={isAdmin}
                    sport={sport}
                    allTeams={allTeams}
                    swapMode={swapMode}
                    swapSlotA={swapSlotA}
                    onSwapSlotClick={onSwapSlotClick}
                    manualControls={manualControls}
                  />
                </div>
              )}
            </div>
          ) : (
            /* ── Single elimination layout ─────────────────────────────── */
            <>
              <BracketDiagram
                matches={seMatches}
                bracketId={bracket.id}
                leagueId={leagueId}
                isAdmin={isAdmin}
                sport={sport}
                bracketSize={bracketSize}
                roundNames={bracket.roundNames}
                firstRoundMatchCount={seFirstRoundCount}
                allTeams={allTeams}
                swapMode={swapMode}
                swapSlotA={swapSlotA}
                onSwapSlotClick={onSwapSlotClick}
                manualControls={manualControls}
                champion={champion}
              />

              {/* 3rd place match */}
              {thirdPlaceMatch && (
                <div className="mt-8 pt-6 border-t border-gray-700">
                  <p className="text-xs font-semibold uppercase tracking-widest text-gray-500 mb-3">Third Place</p>
                  <MatchCard
                    match={thirdPlaceMatch}
                    bracketId={bracket.id}
                    leagueId={leagueId}
                    isAdmin={isAdmin}
                    sport={sport}
                    allTeams={allTeams}
                    swapMode={swapMode}
                    swapSlotA={swapSlotA}
                    onSwapSlotClick={onSwapSlotClick}
                    manualControls={manualControls}
                  />
                </div>
              )}
            </>
          )}

          {/* Champion callout — DE only (SE renders it inline to the right of the final match) */}
          {champion && isDE && (
            <div className="mt-6 text-center">
              <p className="text-xs uppercase tracking-widest text-gray-500 mb-1">Champion</p>
              <p className="text-2xl font-bold" style={{ fontFamily: 'var(--brand-heading-font)', color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
                🏆 {champion}
              </p>
            </div>
          )}

          {/* Podium — brackets with medal matches, once the gold match is decided */}
          {podium && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
              <span className="text-sm font-semibold text-amber-600">🥇 {podium.gold}</span>
              <span className="text-sm font-semibold text-gray-500">🥈 {podium.silver}</span>
              {podium.bronze && <span className="text-sm font-semibold text-orange-700">🥉 {podium.bronze}</span>}
            </div>
          )}
        </div>
      )}
    </div>
    </BracketTimezoneContext.Provider>
  )
}
