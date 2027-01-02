'use client'

import { ClipboardList } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { useState, useTransition, useEffect, useRef } from 'react'
import { createBracket, seedBracket, scaffoldBracket, publishBracket, unpublishBracket, deleteBracket } from '@/actions/brackets'
import type { BracketRecommendation, TeamStanding } from '@/lib/bracket'
import { BracketView, type BracketData } from './bracket-view'
import { confirmAction } from '@/components/ui/confirm-dialog'

interface Props {
  leagueId: string
  divisionId?: string
  recommendation: BracketRecommendation
  seededTeams: TeamStanding[]    // pre-computed standings order
  existingBracket: BracketData | null
  sport?: string
  isOrgAdmin?: boolean
}

export function BracketSetupWizard({ leagueId, divisionId, recommendation, seededTeams, existingBracket, sport, isOrgAdmin = true }: Props) {
  const [step, setStep] = useState<'configure' | 'seed' | 'preview'>('configure')
  const [bracketId, setBracketId] = useState<string | null>(existingBracket?.id ?? null)
  const [bracket, setBracket] = useState<BracketData | null>(existingBracket)
  const [err, setErr] = useState<string | null>(null)

  // Guards against the server re-render that fires after createBracket() syncing
  // existingBracket into local state while the user is still on the seed step.
  const wizardInProgressRef = useRef(false)

  // Sync bracket state when the server re-renders with updated match data (e.g. after score entry).
  // Skipped while the creation wizard is in progress to avoid jumping past the seed step.
  useEffect(() => {
    if (!wizardInProgressRef.current) {
      setBracket(existingBracket)
    }
  }, [existingBracket])
  const [isPending, startTransition] = useTransition()

  // Step 1 state
  const [bracketSize, setBracketSize] = useState(recommendation.bracketSize)
  const [teamsAdvancing, setTeamsAdvancing] = useState(recommendation.teamsAdvancing)
  const [thirdPlace, setThirdPlace] = useState(false)
  const [bracketType, setBracketType] = useState<'single_elimination' | 'double_elimination'>('single_elimination')
  const [name, setName] = useState(divisionId ? 'Division Playoffs' : 'Playoffs')

  // Step 2 state — seed order (index = seed-1, value = teamId)
  const [seedOrder, setSeedOrder] = useState<string[]>(seededTeams.slice(0, teamsAdvancing).map((t) => t.teamId))

  // If bracket already exists, skip to preview
  const currentStep = bracket ? 'preview' : step

  function handleTeamsAdvancingChange(n: number) {
    setTeamsAdvancing(n)
    // Rebuild seed order from seededTeams for the new count
    setSeedOrder(seededTeams.slice(0, n).map((t) => t.teamId))
  }

  function swapSeeds(i: number, j: number) {
    setSeedOrder((prev) => {
      const next = [...prev]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }

  function handleCreate() {
    setErr(null)
    wizardInProgressRef.current = true  // block server re-renders from skipping the seed step
    startTransition(async () => {
      const res = await createBracket({
        leagueId,
        divisionId,
        name,
        bracketType,
        seedingMethod: 'standings',
        bracketSize,
        teamsAdvancing,
        thirdPlaceGame: bracketType === 'double_elimination' ? false : thirdPlace,
      })
      if (res.error) { wizardInProgressRef.current = false; setErr(res.error); return }
      setBracketId(res.bracketId)
      setStep('seed')
    })
  }

  function handleScaffold() {
    setErr(null)
    startTransition(async () => {
      const res = await createBracket({
        leagueId,
        divisionId,
        name,
        bracketType,
        seedingMethod: 'standings',
        bracketSize,
        teamsAdvancing,
        thirdPlaceGame: bracketType === 'double_elimination' ? false : thirdPlace,
      })
      if (res.error) { setErr(res.error); return }
      const scaffoldRes = await scaffoldBracket(res.bracketId!, leagueId)
      if (scaffoldRes.error) { setErr(scaffoldRes.error); return }
      window.location.reload()
    })
  }

  function handleSeedExisting() {
    if (!bracketId) return
    setErr(null)
    // Re-seed an existing scaffold with real team data
    const overrides: Record<number, string> = {}
    seededTeams.slice(0, teamsAdvancing).forEach((t, i) => { overrides[i + 1] = t.teamId })
    startTransition(async () => {
      const res = await seedBracket(bracketId, leagueId, overrides)
      if (res.error) { setErr(res.error); return }
      window.location.reload()
    })
  }

  function handleSeed() {
    if (!bracketId) return
    setErr(null)
    const overrides: Record<number, string> = {}
    seedOrder.forEach((teamId, i) => { overrides[i + 1] = teamId })
    startTransition(async () => {
      const res = await seedBracket(bracketId, leagueId, overrides)
      if (res.error) { setErr(res.error); return }
      wizardInProgressRef.current = false  // allow normal sync after reload
      window.location.reload()
    })
  }

  function handlePublish() {
    if (!bracketId) return
    setErr(null)
    startTransition(async () => {
      const res = await publishBracket(bracketId, leagueId)
      if (res.error) { setErr(res.error); return }
      window.location.reload()
    })
  }

  async function handleUnpublish() {
    if (!bracketId || !(await confirmAction({ title: "Unpublish this bracket?", message: "It’s hidden from players until you publish again. Seeding is kept.", confirmLabel: "Unpublish" }))) return
    setErr(null)
    startTransition(async () => {
      const res = await unpublishBracket(bracketId, leagueId)
      if (res.error) { setErr(res.error); return }
      window.location.reload()
    })
  }

  async function handleDelete() {
    if (!bracketId || !(await confirmAction({ title: "Delete this bracket?", message: "All match data is deleted too. This can't be undone.", confirmLabel: "Delete bracket", destructive: true }))) return
    setErr(null)
    startTransition(async () => {
      await deleteBracket(bracketId, leagueId)
      setBracketId(null)
      setBracket(null)
      setStep('configure')
      window.location.reload()
    })
  }

  const teamById = new Map(seededTeams.map((t) => [t.teamId, t.teamName]))

  // ── No bracket + non-org-admin: read-only placeholder ──────────────────────
  if (!bracket && !isOrgAdmin) {
    return (
      <div className="bg-white rounded-lg border p-10 text-center text-gray-500">
        <p className="text-sm">No bracket has been created yet.</p>
      </div>
    )
  }

  // ── Preview (bracket exists) ────────────────────────────────────────────────
  if (bracket) {
    // "Seeded" is driven by whether matches carry real teams — not by status —
    // so publishing an unseeded (scaffold) bracket doesn't hide the Seed button.
    const isSeeded = (bracket.matches ?? []).some((m) => m.team1Id || m.team2Id)
    const isPublished = bracket.status === 'active'
    const canSeedNow = !isSeeded && seededTeams.length >= 2

    return (
      <div className="space-y-6">
        {/* Unseeded notice */}
        {!isSeeded && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900">
            <p className="font-semibold mb-1"><InlineIcon icon={ClipboardList} />Template bracket — teams not yet assigned</p>
            <p>Match slots show placeholder seeds. You can set dates/courts and publish now so the slots appear on the schedule; seed with real teams whenever they&rsquo;re known.</p>
          </div>
        )}

        {/* Status bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-lg border p-4">
          <div>
            <p className="font-semibold">{bracket.name}</p>
            <p className="text-xs text-gray-500 mt-0.5">
              {isPublished
                ? (isSeeded ? '✓ Published — visible to the public' : '✓ Published — showing placeholders until seeded')
                : (isSeeded ? 'Draft — only visible to admins' : 'Template — set dates, then publish or seed')}
            </p>
          </div>
          {isOrgAdmin && (
            <div className="flex gap-2 flex-wrap">
              {canSeedNow && (
                <button
                  onClick={handleSeedExisting}
                  disabled={isPending}
                  className="px-4 py-2 rounded-md text-sm font-semibold text-white disabled:opacity-60"
                  style={{ backgroundColor: 'var(--brand-primary)' }}
                >
                  {isPending ? 'Seeding…' : `Seed with ${seededTeams.length} Teams →`}
                </button>
              )}
              <button
                onClick={handlePublish}
                disabled={isPending}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white disabled:opacity-60"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                {isPending ? 'Publishing…' : isPublished ? 'Republish' : 'Publish Bracket'}
              </button>
              {isPublished && (
                <button
                  onClick={handleUnpublish}
                  disabled={isPending}
                  className="px-4 py-2 rounded-md text-sm font-medium border text-gray-600 hover:bg-gray-50 disabled:opacity-60"
                  title="Hide the bracket from players; keeps the seeding"
                >
                  {isPending ? '…' : 'Unpublish'}
                </button>
              )}
              <button
                onClick={handleDelete}
                disabled={isPending}
                className="px-4 py-2 rounded-md text-sm font-medium border text-red-600 hover:bg-red-50 disabled:opacity-60"
              >
                Delete
              </button>
            </div>
          )}
        </div>

        {err && <p role="alert" className="text-sm text-red-600">{err}</p>}

        <BracketView bracket={bracket} leagueId={leagueId} isAdmin sport={sport} />
      </div>
    )
  }

  // ── Step 1: Configure ────────────────────────────────────────────────────────
  if (currentStep === 'configure') {
    const noTeams = seededTeams.length < 2
    // When no teams exist, allow picking any standard bracket size
    const scaffoldSizes = [2, 4, 6, 8, 12, 16]

    return (
      <div className="space-y-6 max-w-xl">
        {noTeams ? (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-900">
            <p className="font-semibold mb-1">No teams registered yet</p>
            <p>You can scaffold the bracket now — match slots will show &ldquo;Seed 1&rdquo;, &ldquo;Seed 2&rdquo;, etc. Set court assignments and dates right away. Once teams register you can seed with real team data.</p>
          </div>
        ) : (
          <div className="bg-blue-50 border border-blue-100 rounded-lg p-4 text-sm text-blue-800">
            <p className="font-semibold mb-1">Recommended</p>
            <p>{recommendation.reason}</p>
          </div>
        )}

        <div className="bg-white rounded-lg border p-5 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Bracket Name</label>
            <input aria-label="Bracket Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full border rounded-md px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Format</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                aria-pressed={bracketType === 'single_elimination'}
                type="button"
                onClick={() => setBracketType('single_elimination')}
                className={`px-3 py-2.5 rounded-lg border text-sm font-medium text-left transition-colors ${
                  bracketType === 'single_elimination'
                    ? 'border-blue-500 bg-blue-50 text-blue-800'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                <p className="font-semibold">Single Elimination</p>
                <p className="text-xs text-gray-500 mt-0.5 font-normal">One loss = eliminated</p>
              </button>
              <button
                aria-pressed={bracketType === 'double_elimination'}
                type="button"
                onClick={() => setBracketType('double_elimination')}
                className={`px-3 py-2.5 rounded-lg border text-sm font-medium text-left transition-colors ${
                  bracketType === 'double_elimination'
                    ? 'border-amber-500 bg-amber-50 text-amber-800'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                <p className="font-semibold">Double Elimination</p>
                <p className="text-xs text-gray-500 mt-0.5 font-normal">Two losses to be out</p>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Teams Advancing to Playoffs</label>
            <select aria-label="Teams Advancing to Playoffs"
              value={teamsAdvancing}
              onChange={(e) => {
                const n = Number(e.target.value)
                setTeamsAdvancing(n)
                setBracketSize(Math.pow(2, Math.ceil(Math.log2(n))))
                handleTeamsAdvancingChange(n)
              }}
              className="w-full border rounded-md px-3 py-2 text-sm"
            >
              {(noTeams ? scaffoldSizes : [2, 4, 6, 8, 12, 16].filter((n) => n <= seededTeams.length)).map((n) => (
                <option key={n} value={n}>{n} teams{n % (Math.pow(2, Math.ceil(Math.log2(n)))) !== 0 ? ` (${Math.pow(2, Math.ceil(Math.log2(n))) - n} bye${Math.pow(2, Math.ceil(Math.log2(n))) - n > 1 ? 's' : ''})` : ''}</option>
              ))}
            </select>
            {bracketSize !== teamsAdvancing && (
              <p className="text-xs text-gray-500 mt-1">
                Bracket size: {bracketSize} slots — top {bracketSize - teamsAdvancing} seed{bracketSize - teamsAdvancing > 1 ? 's' : ''} receive{bracketSize - teamsAdvancing === 1 ? 's' : ''} a first-round bye.
              </p>
            )}
          </div>

          {bracketType === 'single_elimination' && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={thirdPlace}
                onChange={(e) => setThirdPlace(e.target.checked)}
                className="rounded"
              />
              <span className="text-sm">Include third place game</span>
            </label>
          )}
          {bracketType === 'double_elimination' && (
            <p className="text-xs text-gray-500">
              Double elimination uses a Winners Bracket + Losers Bracket. Teams must lose twice to be eliminated. The LB champion meets the WB champion in the Grand Final.
            </p>
          )}
        </div>

        {err && <p role="alert" className="text-sm text-red-600">{err}</p>}

        {noTeams ? (
          <button
            onClick={handleScaffold}
            disabled={isPending || !name.trim()}
            className="px-6 py-2.5 rounded-md font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            {isPending ? 'Creating…' : 'Scaffold Bracket (placeholder seeds) →'}
          </button>
        ) : (
          <button
            onClick={handleCreate}
            disabled={isPending || !name.trim()}
            className="px-6 py-2.5 rounded-md font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            {isPending ? 'Creating…' : 'Continue to Seedings →'}
          </button>
        )}
      </div>
    )
  }

  // ── Step 2: Review seedings ──────────────────────────────────────────────────
  return (
    <div className="space-y-6 max-w-xl">
      <div className="bg-white rounded-lg border overflow-x-auto">
        <div className="px-4 py-3 bg-gray-50 border-b">
          <p className="text-sm font-semibold">Review Seedings</p>
          <p className="text-xs text-gray-500 mt-0.5">Auto-calculated from standings. Use ↑ ↓ to adjust any seed.</p>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b">
              <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Seed</th>
              <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Team</th>
              <th className="px-4 py-2 text-center text-xs font-medium text-gray-500">W-L</th>
              <th className="px-4 py-2 text-center text-xs font-medium text-gray-500">Pt Diff</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {seedOrder.map((teamId, i) => {
              const team = seededTeams.find((t) => t.teamId === teamId)
              const isBye = i >= teamsAdvancing
              return (
                <tr key={teamId} className={`border-b last:border-0 ${isBye ? 'opacity-40' : ''}`}>
                  <td className="px-4 py-2.5 font-bold text-gray-500 w-10">#{i + 1}</td>
                  <td className="px-4 py-2.5 font-medium">{teamById.get(teamId) ?? teamId}</td>
                  <td className="px-4 py-2.5 text-center text-gray-500">{team ? `${team.wins}-${team.losses}` : '—'}</td>
                  <td className="px-4 py-2.5 text-center text-gray-500">{team ? `${(team.pointsFor - team.pointsAgainst) >= 0 ? '+' : ''}${team.pointsFor - team.pointsAgainst}` : '—'}</td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="flex justify-end gap-1">
                      <button
                        onClick={() => swapSeeds(i, i - 1)}
                        disabled={i === 0}
                        className="press w-10 h-10 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-20"
                        aria-label={`Move ${teamById.get(teamId) ?? 'team'} up`}
                      >↑</button>
                      <button
                        onClick={() => swapSeeds(i, i + 1)}
                        disabled={i === seedOrder.length - 1}
                        className="press w-10 h-10 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-20"
                        aria-label={`Move ${teamById.get(teamId) ?? 'team'} down`}
                      >↓</button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}

      <div className="flex gap-3">
        <button
          onClick={handleSeed}
          disabled={isPending}
          className="px-6 py-2.5 rounded-md font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          {isPending ? 'Generating…' : 'Generate Bracket'}
        </button>
        <button
          onClick={() => { setStep('configure'); setBracketId(null) }}
          className="px-4 py-2.5 rounded-md font-medium border text-gray-600 hover:bg-gray-50"
        >
          Back
        </button>
      </div>
    </div>
  )
}
