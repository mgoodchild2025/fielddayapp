'use client'

import { CircleCheck } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createTeam } from '@/actions/teams'
import { TeamAvatar } from '@/components/ui/team-avatar'
import type { PastTeam } from '@/lib/team-carryover'

interface Props {
  leagueId: string
  captainTeamId: string | null
  captainTeamName: string | null
  /** Teams this player captained or coached in other events: "Bring back a team". */
  pastTeams?: PastTeam[]
  /** The flow's header carries the labelled Back; only render one here when asked. */
  onBack?: () => void
}

export function StepCaptainTeam({ leagueId, captainTeamId, captainTeamName, pastTeams = [], onBack }: Props) {
  const router = useRouter()
  const [teamName, setTeamName] = useState('')
  // The past team being brought back (null = a brand-new team).
  const [fromTeam, setFromTeam] = useState<PastTeam | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Synchronous guard: Enter + a tap (or two Enters) inside one render both saw
  // loading=false and created two teams.
  const creating = useRef(false)

  // Already have a team — just send them to it
  if (captainTeamId && captainTeamName) {
    return (
      <div className="bg-white rounded-lg border p-6 space-y-4 text-center">
        <div className="w-14 h-14 rounded-full bg-emerald-50 flex items-center justify-center mx-auto text-2xl">
          <InlineIcon icon={CircleCheck} alone className="text-green-600" />
        </div>
        <div>
          <h2 className="font-semibold text-lg">You&apos;re already a captain!</h2>
          <p className="text-sm text-gray-500 mt-1">
            Your team <strong>{captainTeamName}</strong> is set up. Head to your team page to manage your roster and complete payment.
          </p>
        </div>
        <Link
          href={`/teams/${captainTeamId}`}
          className="press flex items-center justify-center w-full min-h-11 rounded-md font-semibold bg-brand-primary text-on-brand"
        >
          Go to my team &amp; pay →
        </Link>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="press inline-flex items-center min-h-10 text-sm font-medium text-gray-600 hover:text-gray-900"
          >
            ← Back
          </button>
        )}
      </div>
    )
  }

  async function handleCreate() {
    const name = teamName.trim()
    if (!name) { setError('Please enter a team name.'); return }
    if (creating.current) return
    creating.current = true
    setLoading(true)
    setError(null)
    let result: Awaited<ReturnType<typeof createTeam>>
    try {
      result = await createTeam({ leagueId, name, fromTeamId: fromTeam?.id })
    } catch {
      result = { error: "Couldn't reach the server — check your connection and try again.", data: null } as Awaited<ReturnType<typeof createTeam>>
    }
    if (result.error) {
      setError(result.error === 'EVENT_FULL'
        ? 'Sorry, this event is full — no more team spots are available.'
        : result.error)
      setLoading(false)
      creating.current = false
      return
    }
    // Stays "Creating team…" (and guarded) until the team page loads.
    router.push(`/teams/${result.data!.id}`)
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg border p-5 space-y-4">
        <div>
          <h2 className="font-semibold text-lg">Create your team</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            {pastTeams.length > 0
              ? 'Bring back a team you’ve led before, or start a new one. You’ll invite players and pay from your team page.'
              : 'Give your team a name. You’ll be able to invite players and pay from your team page.'}
          </p>
        </div>

        {pastTeams.length > 0 && (
          <div role="radiogroup" aria-label="Bring back a team" className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Bring back a team</p>
            {pastTeams.map((t) => {
              const picked = fromTeam?.id === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={picked}
                  onClick={() => { setFromTeam(t); setTeamName(t.name); setError(null) }}
                  className={`press flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left min-h-14 ${
                    picked ? 'border-brand-primary ring-2 ring-brand-primary/30 bg-white' : 'border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <TeamAvatar logoUrl={t.logoUrl} color={t.color} name={t.name} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-gray-900">{t.name}</span>
                    <span className="block truncate text-xs text-gray-500">
                      {t.eventName} · {t.playerCount === 1 ? '1 player' : `${t.playerCount} players`}
                    </span>
                  </span>
                  {picked && <span aria-hidden className="fd-check-pop text-brand-ink font-bold">✓</span>}
                </button>
              )
            })}
            <button
              type="button"
              role="radio"
              aria-checked={!fromTeam}
              onClick={() => { setFromTeam(null); setTeamName('') }}
              className={`press flex w-full items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-left min-h-12 text-sm font-medium ${
                !fromTeam ? 'border-brand-primary text-gray-900' : 'border-gray-300 text-gray-600 hover:bg-gray-50'
              }`}
            >
              + Start a new team
            </button>
            {fromTeam && (
              <p className="fd-fade-in text-xs text-gray-600">
                Same name, colour and logo.
                {fromTeam.playerCount > 1 && ' Last time’s players go on your roster plan so you can invite them in one tap. Nobody is added until they register.'}
              </p>
            )}
          </div>
        )}

        {error && (
          <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">{error}</div>
        )}

        <div>
          <label htmlFor="captain-team-name" className="block text-sm font-medium text-gray-700 mb-1">Team name *</label>
          <input
            id="captain-team-name"
            type="text"
            value={teamName}
            onChange={(e) => setTeamName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleCreate() } }}
            placeholder="e.g. The Spikers"
            className="w-full border rounded-md px-3 py-2 text-base"
            autoFocus={pastTeams.length === 0}
          />
        </div>

        <button
          type="button"
          onClick={handleCreate}
          disabled={loading || !teamName.trim()}
          className="w-full py-3 rounded-md font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          {loading ? 'Creating team…' : fromTeam ? `Bring back ${teamName.trim() || fromTeam.name} →` : 'Create team & continue →'}
        </button>
      </div>

      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="press inline-flex items-center min-h-10 text-sm font-medium text-gray-600 hover:text-gray-900"
        >
          ← Back
        </button>
      )}
    </div>
  )
}
