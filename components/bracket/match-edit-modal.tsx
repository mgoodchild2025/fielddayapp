'use client'

import { useState, useTransition } from 'react'
import { Overlay } from '@/components/ui/overlay'
import { useRouter } from 'next/navigation'
import { overrideBracketSlot, updateMatchSchedule, updateMatchRouting, clearBracketMatchResult } from '@/actions/brackets'
import { adminClearScore } from '@/actions/scores'
import type { BracketMatchData } from './bracket-view'
import { useBracketRoutes, useRoutingTargets } from './bracket-routing'
import { feedersOf, freeSlot } from '@/lib/bracket-route-clash'
import { useBracketTimezone } from './bracket-timezone'
import { parseLocalToUtc } from '@/lib/format-time'
import { announce } from '@/lib/announce'

interface Team {
  id: string
  name: string
}

/**
 * Convert a stored UTC ISO string to the "YYYY-MM-DDTHH:mm" value a
 * datetime-local input expects, expressed in the given (venue) timezone.
 * Empty string when unset.
 */
function isoToTzInput(iso: string | null | undefined, timezone: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  let hour = get('hour')
  if (hour === '24') hour = '00' // Intl midnight quirk
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`
}

interface Props {
  match: BracketMatchData
  bracketId: string
  leagueId: string
  allTeams: Team[]
  onClose: () => void
}

/** The Edit Match sheet. Its form remounts on every open (fresh from `match`). */
export function MatchEditModal({ open, ...props }: Props & { open: boolean }) {
  return (
    <Overlay
      open={open}
      onClose={props.onClose}
      variant="sheet"
      labelledBy="match-edit-title"
      panelClassName="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92dvh] overflow-y-auto"
    >
      <MatchEditContent {...props} />
    </Overlay>
  )
}

function MatchEditContent({ match, bracketId, leagueId, allTeams, onClose }: Props) {
  const router = useRouter()
  const timezone = useBracketTimezone()
  const [isPending, startTransition] = useTransition()
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  // Team overrides — only editable if match has no score
  const canEditTeams = match.status !== 'completed'

  function handleClearScore() {
    setErr(null)
    startTransition(async () => {
      // Game-linked matches clear through the game (reverses advancement via
      // game_id); bracket-only matches clear the match itself.
      const r = match.gameId
        ? await adminClearScore(match.gameId)
        : await clearBracketMatchResult({ matchId: match.id, bracketId, leagueId })
      if (r?.error) { setErr(r.error); return }
      router.refresh()
      onClose()
    })
  }
  const [team1Id, setTeam1Id] = useState<string>(match.team1Id ?? '')
  const [team2Id, setTeam2Id] = useState<string>(match.team2Id ?? '')

  // Schedule fields
  const [court, setCourt] = useState(match.court ?? '')
  const [scheduledAt, setScheduledAt] = useState(() => isoToTzInput(match.scheduledAt, timezone))
  const [notes, setNotes] = useState(match.notes ?? '')

  // Routing — where this match's winner/loser advance to (may be another bracket)
  const routingTargets = useRoutingTargets().filter((t) => t.id !== match.id)
  const [winnerToMatchId, setWinnerToMatchId] = useState<string>(match.winnerToMatchId ?? '')
  const [winnerToSlot, setWinnerToSlot] = useState<number>(match.winnerToSlot ?? 1)
  const [loserToMatchId, setLoserToMatchId] = useState<string>(match.loserToMatchId ?? '')
  const [loserToSlot, setLoserToSlot] = useState<number>(match.loserToSlot ?? 1)
  // Slots another match already feeds — marked "taken", and a new destination
  // starts on its free slot (two routes into one slot lose a team).
  const routes = useBracketRoutes()
  const takenBy = (target: string, slot: number) => !!target && feedersOf(routes, target, slot, match.id).length > 0
  function pickWinnerTo(id: string) {
    setWinnerToMatchId(id)
    if (id) setWinnerToSlot(freeSlot(routes, id, match.id, winnerToSlot))
  }
  function pickLoserTo(id: string) {
    setLoserToMatchId(id)
    if (id) setLoserToSlot(freeSlot(routes, id, match.id, loserToSlot))
  }

  // Group routing options by bracket for the <optgroup> pickers.
  const routingGroups = Array.from(
    routingTargets.reduce((acc, t) => {
      const list = acc.get(t.bracketName) ?? []
      list.push(t)
      acc.set(t.bracketName, list)
      return acc
    }, new Map<string, typeof routingTargets>())
  )

  async function handleSave() {
    setErr(null)
    startTransition(async () => {
      const errors: string[] = []

      // Update team slot 1 if changed
      if (canEditTeams && team1Id !== (match.team1Id ?? '')) {
        const r = await overrideBracketSlot({
          matchId: match.id, bracketId, leagueId,
          slot: 1,
          teamId: team1Id || null,
        })
        if (r?.error) errors.push(r.error)
      }

      // Update team slot 2 if changed
      if (canEditTeams && team2Id !== (match.team2Id ?? '')) {
        const r = await overrideBracketSlot({
          matchId: match.id, bracketId, leagueId,
          slot: 2,
          teamId: team2Id || null,
        })
        if (r?.error) errors.push(r.error)
      }

      // Update schedule fields if anything changed
      const scheduleChanged =
        court !== (match.court ?? '') ||
        scheduledAt !== isoToTzInput(match.scheduledAt, timezone) ||
        notes !== (match.notes ?? '')

      if (scheduleChanged) {
        // datetime-local value is wall-clock time in the venue timezone → UTC.
        const [datePart, timePart] = scheduledAt.split('T')
        const utcIso = scheduledAt && datePart && timePart
          ? parseLocalToUtc(datePart, timePart, timezone)
          : undefined
        const r = await updateMatchSchedule({
          matchId: match.id,
          leagueId,
          scheduledAt: utcIso,
          court: court || undefined,
          notes: notes || undefined,
        })
        if (r?.error) errors.push(r.error)
      }

      // Update routing (winner/loser destinations) if anything changed
      const routingChanged =
        winnerToMatchId !== (match.winnerToMatchId ?? '') ||
        loserToMatchId !== (match.loserToMatchId ?? '') ||
        (!!winnerToMatchId && winnerToSlot !== (match.winnerToSlot ?? 1)) ||
        (!!loserToMatchId && loserToSlot !== (match.loserToSlot ?? 1))

      if (routingChanged) {
        const r = await updateMatchRouting({
          matchId: match.id,
          leagueId,
          winnerToMatchId: winnerToMatchId || null,
          winnerToSlot: winnerToMatchId ? (winnerToSlot as 1 | 2) : null,
          loserToMatchId: loserToMatchId || null,
          loserToSlot: loserToMatchId ? (loserToSlot as 1 | 2) : null,
        })
        if (r?.error) errors.push(r.error)
      }

      if (errors.length > 0) {
        setErr(errors.join('. '))
        return
      }

      setSaved(true)
      announce('Saved')
      router.refresh()
      setTimeout(onClose, 600)
    })
  }

  const team1Label = match.team1Name ?? match.team1Label ?? 'TBD'
  const team2Label = match.team2Name ?? match.team2Label ?? 'TBD'

  return (
    <>
        {/* Drag handle (mobile) */}
        <div className="pt-3 pb-1 flex justify-center sm:hidden">
          <div className="w-10 h-1 bg-gray-200 rounded-full" />
        </div>

        <div className="px-5 pt-4 pb-6 space-y-5">
          {/* Header */}
          <div className="flex items-start justify-between">
            <div>
              <h3 id="match-edit-title" className="font-semibold text-base text-gray-900">Edit Match</h3>
              <p className="text-sm text-gray-500 mt-0.5 truncate">{team1Label} vs {team2Label}</p>
            </div>
            <button onClick={onClose} className="w-10 h-10 -mr-2 -mt-2 flex items-center justify-center text-gray-400 hover:text-gray-600 text-xl leading-none" aria-label="Close">×</button>
          </div>

          {/* Team overrides */}
          {canEditTeams && (
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Teams</p>

              <div>
                <label className="block text-xs text-gray-500 mb-1">Slot 1 (currently: {team1Label})</label>
                <select
                  aria-label="Slot 1 team"
                  value={team1Id}
                  onChange={(e) => setTeam1Id(e.target.value)}
                  className="w-full border rounded-md px-3 py-2 text-sm"
                >
                  <option value="">— TBD —</option>
                  {allTeams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-gray-500 mb-1">Slot 2 (currently: {team2Label})</label>
                <select
                  aria-label="Slot 2 team"
                  value={team2Id}
                  onChange={(e) => setTeam2Id(e.target.value)}
                  className="w-full border rounded-md px-3 py-2 text-sm"
                >
                  <option value="">— TBD —</option>
                  {allTeams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {match.status === 'completed' && (
            <p className="text-xs text-amber-600 bg-amber-50 border border-amber-100 rounded px-3 py-2">
              Teams cannot be changed after a score has been recorded. Clear the result below first, then reseat and re-enter the score.
            </p>
          )}

          {/* Schedule */}
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Schedule</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="match-court" className="block text-xs text-gray-500 mb-1">Court</label>
                <input
                  id="match-court"
                  type="text"
                  value={court}
                  onChange={(e) => setCourt(e.target.value)}
                  placeholder="e.g. A, Court 2"
                  className="w-full border rounded-md px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="match-time" className="block text-xs text-gray-500 mb-1">Date & Time</label>
                <input
                  id="match-time"
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="w-full border rounded-md px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-gray-500 mb-1">Notes</label>
              <input aria-label="Notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes for this match"
                className="w-full border rounded-md px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Routing — where the winner/loser advance to (can cross tiers) */}
          {routingTargets.length > 0 && (
            <div className="space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Routing</p>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Send the winner or loser into any match — including another tier (e.g. a Gold loser dropping into Silver).
                </p>
              </div>

              <div>
                <label className="block text-xs text-gray-500 mb-1">Winner advances to</label>
                <div className="flex gap-2">
                  <select
                    aria-label="Winner advances to"
                    value={winnerToMatchId}
                    onChange={(e) => pickWinnerTo(e.target.value)}
                    className="flex-1 border rounded-md px-3 py-2 text-sm min-w-0"
                  >
                    <option value="">— Champion (no next match) —</option>
                    {routingGroups.map(([bracketName, targets]) => (
                      <optgroup key={bracketName} label={bracketName}>
                        {targets.map((t) => (
                          <option key={t.id} value={t.id}>{t.bracketName} · {t.label}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <select
                    aria-label="Winner slot"
                    value={winnerToSlot}
                    onChange={(e) => setWinnerToSlot(Number(e.target.value))}
                    disabled={!winnerToMatchId}
                    className="border rounded-md px-2 py-2 text-sm disabled:opacity-40"
                  >
                    <option value={1}>Slot 1{takenBy(winnerToMatchId, 1) ? ' (taken)' : ''}</option>
                    <option value={2}>Slot 2{takenBy(winnerToMatchId, 2) ? ' (taken)' : ''}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-gray-500 mb-1">Loser advances to</label>
                <div className="flex gap-2">
                  <select
                    aria-label="Loser advances to"
                    value={loserToMatchId}
                    onChange={(e) => pickLoserTo(e.target.value)}
                    className="flex-1 border rounded-md px-3 py-2 text-sm min-w-0"
                  >
                    <option value="">— Eliminated (no next match) —</option>
                    {routingGroups.map(([bracketName, targets]) => (
                      <optgroup key={bracketName} label={bracketName}>
                        {targets.map((t) => (
                          <option key={t.id} value={t.id}>{t.bracketName} · {t.label}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <select
                    aria-label="Loser slot"
                    value={loserToSlot}
                    onChange={(e) => setLoserToSlot(Number(e.target.value))}
                    disabled={!loserToMatchId}
                    className="border rounded-md px-2 py-2 text-sm disabled:opacity-40"
                  >
                    <option value={1}>Slot 1{takenBy(loserToMatchId, 1) ? ' (taken)' : ''}</option>
                    <option value={2}>Slot 2{takenBy(loserToMatchId, 2) ? ' (taken)' : ''}</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Danger zone — clear result (pulls the winner/loser back out of downstream slots) */}
          {match.status === 'completed' && (
            <div className="space-y-2 pt-2 border-t border-red-100">
              <p className="text-xs font-semibold uppercase tracking-wide text-red-400">Danger zone</p>
              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="w-full py-2 rounded-lg text-sm font-medium border border-red-200 text-red-600 hover:bg-red-50 transition-colors"
                >
                  Clear score…
                </button>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-red-700 bg-red-50 border border-red-100 rounded px-3 py-2">
                    This removes the result and pulls the teams back out of any later match they advanced to. Blocked if a later match has already been played.
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={handleClearScore}
                      disabled={isPending}
                      className="flex-1 py-2 rounded-lg text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
                    >
                      {isPending ? 'Clearing…' : 'Yes, clear score'}
                    </button>
                    <button
                      onClick={() => setConfirmClear(false)}
                      className="flex-1 py-2 rounded-lg text-xs font-medium border text-gray-600 hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
          {saved && <p className="fd-fade-in text-sm text-green-600">✓ Saved</p>}

          <div className="flex gap-2 pt-1">
            <button
              onClick={handleSave}
              disabled={isPending}
              className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {isPending ? 'Saving…' : 'Save Changes'}
            </button>
            <button
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl text-sm border text-gray-600 hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        </div>
    </>
  )
}
