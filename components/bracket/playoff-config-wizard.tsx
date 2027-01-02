'use client'

import { PrintLink } from '@/components/print/print-link'
import { useState, useTransition, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Printer, Trash2, Medal, Star } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { savePlayoffConfig, generateAllTierBrackets, deletePlayoffConfig } from '@/actions/playoff-config'
import { awardLeagueMedals } from '@/actions/medals'
import { publishBracket, unpublishBracket, deleteBracket, seedBracket, clearBracketSeeding, advanceBestLoser } from '@/actions/brackets'
import { BracketView, type BracketData, type TeamRef } from './bracket-view'
import { BracketBuilder } from './bracket-builder'
import { BracketRoutingProvider, type RoutingTarget } from './bracket-routing'
import { roundDisplayName, validateInflowBracket, type TeamStanding, type BracketRecommendation } from '@/lib/bracket'
import type { TierInput, PoolSeedingMethod } from '@/actions/playoff-config'
import { applicableTemplates, describeTiers, firstRoundLosers, isLosersOnlyTier, tierSeedCount, type TierTemplateSpec } from '@/lib/playoff-templates'
import { applyRoster, rosterIsActive, EMPTY_ROSTER, type PlayoffRoster } from '@/lib/playoff-roster'
import { PlayoffRosterPanel } from './playoff-roster-panel'
import { listPlayoffTemplates, savePlayoffTemplate, deletePlayoffTemplate, type SavedPlayoffTemplate } from '@/actions/playoff-templates'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Overlay } from '@/components/ui/overlay'
import { undoableRemove, insertAt } from '@/components/ui/use-undoable-remove'
import { describePlaceTiers } from '@/lib/pool-places'

// ── Tier name suggestions ─────────────────────────────────────────────────────

const TIER_PRESETS: Record<number, string[]> = {
  1: ['Championship'],
  2: ['Gold', 'Silver'],
  3: ['Gold', 'Silver', 'Bronze'],
  4: ['Gold', 'Silver', 'Bronze', 'Copper'],
}

const TIER_ALT_NAMES = ['A Division', 'B Division', 'C Division', 'D Division', 'Championship', 'Consolation', 'Placement']

// ── Types ─────────────────────────────────────────────────────────────────────

interface TierConfig {
  id?: string  // set if this tier already exists in DB
  name: string
  seedFrom: number
  seedTo: number
  bracketType: 'single_elimination' | 'double_elimination' | 'all_play' | 'custom'
  thirdPlaceGame: boolean
  /** Index of the tier (above this one) whose first-round losers drop in. */
  inflowFromTierIndex?: number | null
  /** Top N direct seeds skip the entry round (inflow tiers only). */
  byeSeeds?: number
}

export interface ExistingTier {
  id: string
  name: string
  sortOrder: number
  seedFrom: number
  seedTo: number
  bracketType: 'single_elimination' | 'double_elimination' | 'all_play' | 'custom'
  thirdPlaceGame: boolean
  inflowFromTierId: string | null
  byeSeeds: number
  bracketId: string | null
  bracket: BracketData | null
}

export interface ExistingConfig {
  id: string
  seedingMethod: PoolSeedingMethod
  advancePerPool?: number[]
  /** Saved playoff roster — the field and its order (Phase A). */
  roster: PlayoffRoster
  tiers: ExistingTier[]
}

interface Props {
  leagueId: string
  sport?: string
  timezone?: string
  isOrgAdmin: boolean
  seededTeams: TeamStanding[]
  allTeams: TeamRef[]
  recommendation: BracketRecommendation
  existingConfig: ExistingConfig | null
  /** Count of regular season games still missing confirmed scores */
  unsettledCount?: number
  /** Pools for this league — enables pool_results seeding option */
  pools?: { id: string; name: string; sort_order: number; teamCount?: number }[]
  /** Whether double elimination bracket type is available on this plan */
  canDoubleElimination?: boolean
}

// ── Tier seed split helper ────────────────────────────────────────────────────

function buildTiersFromCount(totalTeams: number, tierCount: number): TierConfig[] {
  if (tierCount < 1 || totalTeams < 2) return []
  const perTier = Math.ceil(totalTeams / tierCount)
  const names = TIER_PRESETS[tierCount] ?? Array.from({ length: tierCount }, (_, i) => `Division ${i + 1}`)
  const tiers: TierConfig[] = []
  for (let i = 0; i < tierCount; i++) {
    const seedFrom = i * perTier + 1
    const seedTo = Math.min((i + 1) * perTier, totalTeams)
    if (seedFrom > totalTeams) break
    tiers.push({
      name: names[i] ?? `Division ${i + 1}`,
      seedFrom,
      seedTo,
      bracketType: 'single_elimination',
      thirdPlaceGame: false,
    })
  }
  return tiers
}

// ── Sub-components ────────────────────────────────────────────────────────────

function TierRow({
  tier,
  index,
  totalTeams,
  allTiers,
  onChange,
  onRemove,
  canRemove,
  canDoubleElimination = true,
}: {
  tier: TierConfig
  index: number
  totalTeams: number
  onChange: (updates: Partial<TierConfig>) => void
  onRemove: () => void
  canRemove: boolean
  canDoubleElimination?: boolean
  /** Full tier list — used to offer earlier tiers as drop-down sources. */
  allTiers?: TierConfig[]
}) {
  const seedOptions: number[] = []
  for (let i = 1; i <= totalTeams; i++) seedOptions.push(i)

  // Cross-tier drop-downs: this tier can receive the first-round losers of an
  // earlier single-elimination tier (e.g. Gold QF losers drop into Silver).
  const dropDownSources = (allTiers ?? [])
    .map((t, i) => ({ tier: t, index: i }))
    .filter((s) => s.index < index && s.tier.bracketType === 'single_elimination' && !isLosersOnlyTier(s.tier))
  const hasInflow = tier.inflowFromTierIndex !== null && tier.inflowFromTierIndex !== undefined
  const tierTeamCount = tierSeedCount(tier)
  // "Losers only": no seeds of its own — every team arrives from the tier above.
  const losersOnly = hasInflow && isLosersOnlyTier(tier)
  const sourceTier = hasInflow ? (allTiers ?? [])[tier.inflowFromTierIndex as number] : undefined
  const inflowCount = sourceTier ? firstRoundLosers(tierSeedCount(sourceTier)) : 0
  const sourceName = sourceTier?.name || 'the tier above'
  const shapeError = tier.bracketType === 'single_elimination' && sourceTier
    ? validateInflowBracket({ directSeeds: tierTeamCount, inflowCount, byeSeeds: Math.min(tier.byeSeeds ?? 0, tierTeamCount) })
    : null
  // Seeds can only come back if the tiers above have left one to give.
  const nextFreeSeed = Math.max(0, ...(allTiers ?? []).slice(0, index).map((t) => t.seedTo)) + 1
  const canHaveSeeds = nextFreeSeed <= totalTeams

  return (
    // Phones: a card — name + remove on the first row, then seeds, format, 3rd
    // place and team count wrapping below. sm+: the six-column row (it needed
    // ~480px and cut Format / Remove off at 375).
    <div className="flex flex-wrap items-center gap-2 py-3 border-b last:border-0 sm:grid sm:grid-cols-[1fr_auto_auto_auto_auto_auto] sm:py-2">
      {/* Name with suggestions */}
      <div className="relative min-w-0 basis-[calc(100%-3rem)] sm:basis-auto">
        <input
          list={`tier-names-${index}`}
          value={tier.name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder="e.g. Gold"
          aria-label="Tier name"
          className="w-full min-h-10 border rounded-md px-2.5 text-sm font-medium"
        />
        <datalist id={`tier-names-${index}`}>
          {[...Object.values(TIER_PRESETS).flat(), ...TIER_ALT_NAMES]
            .filter((n, i, a) => a.indexOf(n) === i)
            .map((n) => <option key={n} value={n} />)}
        </datalist>
      </div>

      {/* Seed from */}
      {losersOnly ? (
        <span className="text-xs text-gray-500 whitespace-nowrap max-sm:order-2">No seeds of its own</span>
      ) : (
      <div className="flex items-center gap-1 text-sm text-gray-500 max-sm:order-2">
        <span className="text-xs text-gray-500">Seeds</span>
        <select
          value={tier.seedFrom}
          onChange={(e) => onChange({ seedFrom: Number(e.target.value) })}
          aria-label="First seed"
          className="min-h-10 border rounded px-1.5 text-sm w-16"
        >
          {seedOptions.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <span>–</span>
        <select
          value={tier.seedTo}
          onChange={(e) => onChange({ seedTo: Number(e.target.value) })}
          aria-label="Last seed"
          className="min-h-10 border rounded px-1.5 text-sm w-16"
        >
          {seedOptions.filter((n) => n >= tier.seedFrom).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>
      )}

      {/* Format */}
      <select
        value={tier.bracketType}
        onChange={(e) => {
          const bracketType = e.target.value as TierConfig['bracketType']
          // Only single elimination can receive drop-downs, so a losers-only
          // tier that changes format needs a seed range again.
          onChange(losersOnly && bracketType !== 'single_elimination'
            ? { bracketType, inflowFromTierIndex: null, byeSeeds: 0, seedTo: tier.seedFrom }
            : { bracketType })
        }}
        aria-label="Format"
        className="min-h-10 border rounded px-2 text-sm max-sm:order-2"
        title={tier.bracketType === 'custom' ? 'Hand-built: you place every match, team and route yourself' : undefined}
      >
        <option value="single_elimination">Single Elim</option>
        {canDoubleElimination && <option value="double_elimination">Double Elim</option>}
        <option value="all_play">All-Play</option>
        <option value="custom">Custom (hand-built)</option>
      </select>

      {/* 3rd place — available for single_elimination and all_play; not for
          double_elimination, and meaningless on hand-built shapes */}
      {tier.bracketType === 'double_elimination' || tier.bracketType === 'custom' ? (
        <span className="text-xs text-gray-500 whitespace-nowrap max-sm:order-2">3rd place</span>
      ) : (
        <label className="flex items-center gap-1.5 min-h-10 text-xs text-gray-600 cursor-pointer whitespace-nowrap max-sm:order-2">
          <input
            type="checkbox"
            checked={tier.thirdPlaceGame}
            onChange={(e) => onChange({ thirdPlaceGame: e.target.checked })}
            className="rounded"
          />
          3rd place
        </label>
      )}

      {/* Team count badge */}
      <span className="text-xs text-gray-500 whitespace-nowrap max-sm:order-2 max-sm:ml-auto">
        {losersOnly
          ? `${inflowCount} ${inflowCount === 1 ? 'loser' : 'losers'}`
          : `${tierTeamCount} ${tierTeamCount === 1 ? 'team' : 'teams'}`}
      </span>

      {/* Remove */}
      {canRemove ? (
        <button
          type="button"
          onClick={onRemove}
          className="press w-10 h-10 inline-flex items-center justify-center rounded-md text-gray-500 hover:text-red-600 hover:bg-red-50 text-xl leading-none max-sm:order-1"
          aria-label={`Remove ${tier.name || 'tier'}`}
        >×</button>
      ) : <span className="w-10 max-sm:hidden" />}

      {/* Cross-tier drop-down settings (flexible brackets Phase 2) */}
      {tier.bracketType === 'single_elimination' && dropDownSources.length > 0 && (
        <div className="col-span-full basis-full max-sm:order-3 flex flex-wrap items-center gap-2 pb-2 -mt-0.5 text-xs text-gray-500">
          <span className="text-gray-500">↳</span>
          <span>Receives losers from</span>
          <select
            value={hasInflow ? String(tier.inflowFromTierIndex) : ''}
            onChange={(e) => onChange(e.target.value === ''
              // Without drop-downs a losers-only tier would be empty.
              ? { inflowFromTierIndex: null, byeSeeds: 0, ...(losersOnly ? { seedTo: tier.seedFrom } : {}) }
              : { inflowFromTierIndex: Number(e.target.value) })}
            aria-label="Receives losers from"
            className="border rounded px-1.5 py-1 text-xs"
          >
            <option value="">— no drop-downs —</option>
            {dropDownSources.map((s) => (
              <option key={s.index} value={s.index}>{s.tier.name || `Tier ${s.index + 1}`} · round 1</option>
            ))}
          </select>
          {hasInflow && (
            <label
              className="flex items-center gap-1.5 cursor-pointer text-gray-600"
              title={losersOnly && !canHaveSeeds ? 'Every seed is already in a tier above — shorten one to give this tier seeds.' : undefined}
            >
              <input
                type="checkbox"
                checked={losersOnly}
                disabled={losersOnly && !canHaveSeeds}
                onChange={(e) => onChange(e.target.checked
                  ? { seedTo: tier.seedFrom - 1, byeSeeds: 0 }
                  : { seedFrom: nextFreeSeed, seedTo: nextFreeSeed })}
                className="rounded"
              />
              Losers only
            </label>
          )}
          {hasInflow && !losersOnly && (
            <>
              <span>· top</span>
              <select
                value={Math.min(tier.byeSeeds ?? 0, tierTeamCount)}
                onChange={(e) => onChange({ byeSeeds: Number(e.target.value) })}
                aria-label="Seeds that skip the entry round"
                className="border rounded px-1.5 py-1 text-xs"
              >
                {Array.from({ length: tierTeamCount + 1 }, (_, n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
              <span>seed{(tier.byeSeeds ?? 0) === 1 ? '' : 's'} bye past the entry round</span>
            </>
          )}
          {losersOnly && !shapeError && (
            <span className="basis-full">
              Every team here comes from {sourceName}&apos;s first round — {inflowCount} losers play {inflowCount === 2 ? 'one match' : 'on in their own bracket'}.
            </span>
          )}
          {shapeError && (
            <span className="basis-full text-red-600">
              {losersOnly
                ? `${sourceName} sends down ${inflowCount} first-round ${inflowCount === 1 ? 'loser' : 'losers'}. A losers-only bracket needs 2, 4, 8 or 16 — change how many teams play in ${sourceName}, or give this tier seeds of its own.`
                : shapeError}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

// ── Tier bracket management card ──────────────────────────────────────────────

function TierBracketCard({
  tier,
  leagueId,
  sport,
  timezone,
  allTeams,
  isOrgAdmin,
  onDeleted,
  unsettledCount,
  sourceTierName,
}: {
  tier: ExistingTier
  /** Name of the tier whose first-round losers drop into this one, if any. */
  sourceTierName?: string | null
  leagueId: string
  sport?: string
  timezone?: string
  allTeams: TeamRef[]
  isOrgAdmin: boolean
  onDeleted: () => void
  unsettledCount?: number
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [expanded, setExpanded] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [confirmClearSeed, setConfirmClearSeed] = useState(false)
  const [bestLoserResult, setBestLoserResult] = useState<string | null>(null)
  const [seedingOrder, setSeedingOrder] = useState<{ seed: number; name: string; wins: number; losses: number; ties: number; setWins: number }[] | null>(null)

  const tierCount = tierSeedCount(tier)
  // No seeds of its own: the bracket fills as the tier above plays round one.
  const losersOnly = !!tier.inflowFromTierId && isLosersOnlyTier(tier)
  const sourceName = sourceTierName || 'the tier above'

  // Determine if the "Advance Best Loser" button should be shown.
  // Shown when: bracket is all_play, seeded (not scaffold), and the best loser slot still has no real team.
  const isAllPlayBracket = tier.bracketType === 'all_play'
  const bracket = tier.bracket
  const hasBestLoserPending = isAllPlayBracket && bracket && bracket.status !== 'scaffold' && (() => {
    if (!bracket.matches) return false
    // The best loser slot has team1Label or team2Label = 'Best Loser' with no team assigned
    return bracket.matches.some((m) =>
      (m.team1Label === 'Best Loser' && !m.team1Id) ||
      (m.team2Label === 'Best Loser' && !m.team2Id)
    )
  })()
  const tierColors: Record<string, string> = {
    'Gold': 'text-yellow-600 bg-yellow-50 border-yellow-200',
    'Silver': 'text-gray-500 bg-gray-50 border-gray-200',
    'Bronze': 'text-orange-700 bg-orange-50 border-orange-200',
    'Championship': 'text-blue-600 bg-blue-50 border-blue-200',
  }
  const colorClass = tierColors[tier.name] ?? 'text-purple-600 bg-purple-50 border-purple-200'

  const isCustomBracket = tier.bracketType === 'custom'
  const isScaffold = tier.bracket?.status === 'scaffold'
  // Seeded/published are independent: an unseeded (scaffold) bracket can be
  // published so its slots appear on the schedule, then seeded later.
  const isSeeded = !!bracket?.matches?.some((m) => m.team1Id || m.team2Id)
  const isPublished = bracket?.status === 'active'

  function handleSeed() {
    if (!tier.bracketId) return
    setErr(null)
    setSeedingOrder(null)
    startTransition(async () => {
      const r = await seedBracket(tier.bracketId!, leagueId)
      if (r?.error) { setErr(r.error); return }
      if (r?.seededOrder) setSeedingOrder(r.seededOrder)
      router.refresh()
    })
  }

  function handleClearSeeding() {
    if (!tier.bracketId) return
    setConfirmClearSeed(false)
    setErr(null)
    startTransition(async () => {
      const r = await clearBracketSeeding(tier.bracketId!, leagueId)
      if (r?.error) { setErr(r.error); return }
      router.refresh()
    })
  }

  function handlePublish() {
    if (!tier.bracketId) return
    setErr(null)
    startTransition(async () => {
      const r = await publishBracket(tier.bracketId!, leagueId)
      if (r?.error) { setErr(r.error); return }
      router.refresh()
    })
  }

  async function handleUnpublish() {
    if (!tier.bracketId || !(await confirmAction({ title: `Unpublish the ${tier.name} bracket?`, message: "It’s hidden from players until you publish again. Seeding is kept.", confirmLabel: "Unpublish" }))) return
    setErr(null)
    startTransition(async () => {
      const r = await unpublishBracket(tier.bracketId!, leagueId)
      if (r?.error) { setErr(r.error); return }
      router.refresh()
    })
  }

  async function handleDelete() {
    if (!tier.bracketId || !(await confirmAction({ title: `Delete the ${tier.name} bracket?`, message: "This can't be undone.", confirmLabel: "Delete bracket", destructive: true }))) return
    setErr(null)
    startTransition(async () => {
      await deleteBracket(tier.bracketId!, leagueId)
      onDeleted()
      router.refresh()
    })
  }

  function handleAdvanceBestLoser() {
    if (!tier.bracketId) return
    setErr(null)
    setBestLoserResult(null)
    startTransition(async () => {
      const r = await advanceBestLoser(tier.bracketId!, leagueId)
      if (r?.error) { setErr(r.error); return }
      if (r?.advanced) setBestLoserResult(`${r.advanced.teamName} advanced as best loser`)
      router.refresh()
    })
  }

  return (
    <div className="bg-white rounded-xl border overflow-hidden">
      {/* Tier header */}
      <div className="px-5 py-3.5 space-y-1">
        {/* Row 1: toggle + tier name + action buttons */}
        {/* Wraps: on phones the actions take their own line(s) — as one
            shrink-0 group they ran off the card (Delete, Clear seeding). */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${tier.name}` : `Expand ${tier.name}`}
            className="press shrink-0 -ml-2 inline-flex items-center justify-center min-h-10 min-w-10 text-gray-500 hover:text-gray-700"
          >
            {expanded ? '▼' : '▶'}
          </button>
          <span className={`text-xs font-bold px-2 py-0.5 rounded-full border shrink-0 ${colorClass}`}>
            {tier.name}
          </span>
          <div className="flex-1" />
          {isOrgAdmin && tier.bracket && (
            <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full">
              {tier.bracketId && (
                <PrintLink
                  href={`/admin/events/${leagueId}/bracket/print?bracketId=${tier.bracketId}&type=scoresheets`}
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg border text-gray-500 hover:bg-gray-50 hover:text-gray-700 transition-colors text-xs font-medium"
                  title="Print individual score sheets for each match">
                  <Printer className="w-3 h-3" />
                  Score sheets
                </PrintLink>
              )}
              {tier.bracketId && !isScaffold && (
                <PrintLink
                  href={`/admin/events/${leagueId}/bracket/print?bracketId=${tier.bracketId}`}
                  className="p-1.5 rounded-lg border text-gray-500 hover:bg-gray-50 hover:text-gray-700 transition-colors"
                  title="Print bracket overview"
                  aria-label="Print bracket overview"
                >
                  <Printer className="w-3.5 h-3.5" />
                </PrintLink>
              )}
              {losersOnly && !isSeeded && (
                <span className="text-xs text-gray-500 self-center">
                  Fills as {sourceName} plays its first round
                </span>
              )}
              {!isSeeded && !isCustomBracket && !losersOnly && (
                <button
                  onClick={handleSeed}
                  disabled={isPending}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-60"
                  style={{ backgroundColor: 'var(--brand-primary)' }}
                  title="Assign real teams based on current standings"
                >
                  {isPending ? 'Seeding…' : 'Seed Bracket →'}
                </button>
              )}
              {isCustomBracket && (
                <span className="text-xs text-gray-500 self-center" title="Seat teams and set routes from each match's edit modal">
                  ✎ Hand-built — edit matches directly
                </span>
              )}
              <button
                onClick={handlePublish}
                disabled={isPending}
                className={isPublished
                  ? 'px-3 py-1.5 rounded-lg text-xs font-medium border text-gray-600 hover:bg-gray-50 disabled:opacity-60'
                  : 'px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-60'}
                style={isPublished ? undefined : { backgroundColor: 'var(--brand-primary)' }}
                title={isPublished ? undefined : 'Make the bracket visible on the public schedule'}
              >
                {isPending ? '…' : isPublished ? 'Republish' : 'Publish'}
              </button>
              {isPublished && (
                <button
                  onClick={handleUnpublish}
                  disabled={isPending}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border text-gray-600 hover:bg-gray-50 disabled:opacity-60"
                  title="Hide the bracket from players; keeps the seeding"
                >
                  {isPending ? '…' : 'Unpublish'}
                </button>
              )}
              {isScaffold && (
                <span className="text-xs text-gray-500 self-center">Publish to show slots on the schedule</span>
              )}
              {hasBestLoserPending && (
                <button
                  type="button"
                  onClick={handleAdvanceBestLoser}
                  disabled={isPending}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100 transition-colors disabled:opacity-60"
                  title="Determine and place the best loser from the first round"
                >
                  {isPending ? '…' : <><InlineIcon icon={Star} />Advance Best Loser</>}
                </button>
              )}
              {!isScaffold && !confirmClearSeed && (
                <button
                  type="button"
                  onClick={() => setConfirmClearSeed(true)}
                  disabled={isPending}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-amber-200 text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-60"
                  title="Remove seeding — clear all team assignments from bracket slots"
                >
                  Clear seeding
                </button>
              )}
              {!isScaffold && confirmClearSeed && (
                <div className="flex items-center gap-1">
                  <span className="text-xs text-amber-700">Reset teams?</span>
                  <button
                    type="button"
                    onClick={handleClearSeeding}
                    disabled={isPending}
                    className="px-2 py-1 rounded text-xs font-semibold text-white bg-amber-500 hover:bg-amber-600 disabled:opacity-60"
                  >
                    {isPending ? '…' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearSeed(false)}
                    className="px-2 py-1 rounded text-xs border text-gray-600 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                </div>
              )}
              <button
                onClick={handleDelete}
                disabled={isPending}
                className="p-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors disabled:opacity-60"
                title="Delete bracket"
                aria-label="Delete bracket"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
        {/* Row 2: seeds range + status badge */}
        <div className="flex items-center gap-2 pl-6">
          <span className="text-xs text-gray-500">
            {losersOnly
              ? `First-round losers of ${sourceName}`
              : `Seeds ${tier.seedFrom}–${tier.seedTo} · ${tierCount} team${tierCount !== 1 ? 's' : ''}`}
          </span>
          {tier.bracket ? (
            <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
              tier.bracket.status === 'active' ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-600'
            }`}>
              {tier.bracket.status === 'active' ? '✓ Published' : 'Draft'}
            </span>
          ) : (
            <span className="text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">No bracket yet</span>
          )}
        </div>
      </div>

      {err && <p role="alert" className="px-5 pb-3 text-xs text-red-600">{err}</p>}
      {bestLoserResult && <p className="px-5 pb-3 text-xs text-green-700 font-medium">✓ {bestLoserResult}</p>}
      {seedingOrder && seedingOrder.length > 0 && (
        <div className="mx-5 mb-3 rounded border border-blue-200 bg-blue-50 p-3">
          <p className="text-xs font-semibold text-blue-700 mb-1.5">Seeds applied (from seeder):</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
            {seedingOrder.map((t) => (
              <p key={t.seed} className="text-xs text-blue-800">
                <span className="font-medium">#{t.seed}</span> {t.name} <span className="text-blue-500">({t.wins}W-{t.losses}L{t.ties > 0 ? `-${t.ties}T` : ''}{t.setWins > 0 ? ` ${t.setWins}SW` : ''})</span>
              </p>
            ))}
          </div>
          <p className="text-xs text-blue-500 mt-1.5">Compare this against your standings tab. If order differs, check the seeding method and whether pool games have pool_id set.</p>
        </div>
      )}

      {/* Scaffold notice */}
      {isScaffold && losersOnly && !isSeeded && (
        <div className="mx-5 mb-3 p-3 bg-gray-50 border rounded-lg text-xs text-gray-600">
          <p className="font-semibold mb-0.5">Nothing to seed here</p>
          <p>Each team that loses in {sourceName}&apos;s first round is placed in this bracket as soon as its score is saved.</p>
        </div>
      )}
      {isScaffold && !losersOnly && (
        <div className="mx-5 mb-3 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
          <p className="font-semibold mb-0.5">Bracket positions are reserved — teams not yet assigned</p>
          {unsettledCount && unsettledCount > 0 ? (
            <p>{unsettledCount} regular season game{unsettledCount !== 1 ? 's' : ''} still need{unsettledCount === 1 ? 's' : ''} scores. Click <strong>Seed Bracket</strong> when all scores are final.</p>
          ) : (
            <p>All regular season scores are in. Click <strong>Seed Bracket</strong> to assign real teams.</p>
          )}
        </div>
      )}

      {/* Bracket diagram */}
      {expanded && tier.bracket && (
        <div className="border-t px-5 py-4 space-y-4">
          {/* Structure panel — hand-built brackets only (manual brackets M2) */}
          {isCustomBracket && isOrgAdmin && (
            <BracketBuilder bracket={tier.bracket} leagueId={leagueId} />
          )}
          <BracketView
            bracket={tier.bracket}
            leagueId={leagueId}
            isAdmin={isOrgAdmin}
            sport={sport}
            timezone={timezone}
            allTeams={allTeams}
          />
        </div>
      )}

      {expanded && !tier.bracket && (
        <div className="border-t px-5 py-6 text-center text-sm text-gray-500">
          No bracket generated yet. Use &ldquo;Generate All Brackets&rdquo; to create it.
        </div>
      )}
    </div>
  )
}

// ── Manage-mode header with ⋯ more-options dropdown ──────────────────────────

function ManageHeader({
  existingConfig,
  seededTeams,
  isOrgAdmin,
  isPending,
  onEditTiers,
  onRegenerate,
  onDeleteConfig,
  onAwardMedals,
}: {
  existingConfig: ExistingConfig
  seededTeams: TeamStanding[]
  isOrgAdmin: boolean
  isPending: boolean
  onEditTiers: () => void
  onRegenerate: () => void
  onDeleteConfig: () => void
  onAwardMedals: () => void
}) {
  const [moreOpen, setMoreOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  // Close on outside click
  useEffect(() => {
    if (!moreOpen) return
    function handle(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMoreOpen(false)
      }
    }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [moreOpen])

  const maxSeed = existingConfig.tiers.length > 0
    ? Math.max(...existingConfig.tiers.map((t) => t.seedTo))
    : 0

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-xl border px-5 py-3.5">
      <div>
        <p className="font-semibold text-sm">
          {existingConfig.tiers.length} playoff tier{existingConfig.tiers.length !== 1 ? 's' : ''}
          {' · '}
          <span className="font-normal text-gray-500">
            Seeding: {
              existingConfig.seedingMethod === 'manual' ? 'Manual' :
              existingConfig.seedingMethod === 'pool_results' ? 'Pool play — block' :
              existingConfig.seedingMethod === 'pool_results_alternating' ? 'Pool play — alternating' :
              existingConfig.seedingMethod === 'pool_tiers' ? 'Pool play — split tiers' :
              existingConfig.seedingMethod === 'pool_results_flat' ? 'Pool play — overall ranking' :
              existingConfig.seedingMethod === 'pool_places' ? 'Pool play — places + best record' :
              'Auto (standings)'
            }
          </span>
        </p>
        <p className="text-xs text-gray-500 mt-0.5">
          Seeds 1–{maxSeed} · {seededTeams.length} team{seededTeams.length !== 1 ? 's' : ''} registered
          {existingConfig.roster.excluded.length > 0 &&
            ` · ${existingConfig.roster.excluded.length} sitting out`}
          {(existingConfig.roster.customOrder?.length ?? 0) > 0 && ' · custom seed order'}
        </p>
      </div>

      {isOrgAdmin && (
        <div className="flex items-center gap-2">
          <button
            onClick={onEditTiers}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border text-gray-600 hover:bg-gray-50"
          >
            ✎ Edit Tiers &amp; Roster
          </button>

          {/* ⋯ More options */}
          <div className="relative" ref={menuRef}>
            <button
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium border text-gray-600 hover:bg-gray-50"
              title="More options"
            >
              ⋯
            </button>

            {moreOpen && (
              <div className="fd-pop origin-top-right absolute right-0 top-full mt-1 z-20 bg-white border rounded-lg shadow-lg py-1 min-w-[180px]">
                <button
                  onClick={() => { setMoreOpen(false); onRegenerate() }}
                  disabled={isPending}
                  className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  ↺ Regenerate from Standings
                </button>
                <button
                  onClick={() => { setMoreOpen(false); onAwardMedals() }}
                  disabled={isPending}
                  className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  title="Write medals from the playoff results — runs automatically when the event completes; re-run here after a correction"
                >
                  <InlineIcon icon={Medal} />Award Medals
                </button>
                <div className="border-t my-1" />
                <button
                  onClick={() => { setMoreOpen(false); onDeleteConfig() }}
                  disabled={isPending}
                  className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  Remove config…
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main wizard ───────────────────────────────────────────────────────────────

export function PlayoffConfigWizard({
  leagueId,
  sport,
  timezone,
  isOrgAdmin,
  seededTeams,
  allTeams,
  recommendation,
  existingConfig,
  unsettledCount,
  pools = [],
  canDoubleElimination = true,
}: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [err, setErr] = useState<string | null>(null)
  const [genMsg, setGenMsg] = useState<string | null>(null)

  // ── Setup mode state ──────────────────────────────────────────────────────

  const defaultTotal = Math.min(seededTeams.length, recommendation.teamsAdvancing)
  const [totalTeams, setTotalTeams] = useState(
    existingConfig
      ? Math.max(...existingConfig.tiers.map((t) => t.seedTo), 2)
      : defaultTotal
  )
  const [tierCount, setTierCount] = useState(existingConfig ? existingConfig.tiers.length : 1)
  const [seedingMethod, setSeedingMethod] = useState<PoolSeedingMethod>(existingConfig?.seedingMethod ?? 'standings')
  const defaultAdvancePerPool = existingConfig?.advancePerPool ??
    (pools.length >= 2 ? pools.map(() => Math.floor((existingConfig ? Math.max(...existingConfig.tiers.map(t => t.seedTo), 2) : defaultTotal) / pools.length)) : [])
  const [advancePerPool, setAdvancePerPool] = useState<number[]>(defaultAdvancePerPool)

  // Step: 'setup' → 'tiers' → manage
  const [step, setStep] = useState<'setup' | 'tiers'>('setup')

  // Editable tiers table
  const [tiers, setTiers] = useState<TierConfig[]>(() =>
    existingConfig
      ? existingConfig.tiers.map((t) => ({
          id: t.id,
          name: t.name,
          seedFrom: t.seedFrom,
          seedTo: t.seedTo,
          bracketType: t.bracketType,
          thirdPlaceGame: t.thirdPlaceGame,
          // Resolve the stored source tier id back to its index in this list
          inflowFromTierIndex: t.inflowFromTierId
            ? (() => { const idx = existingConfig.tiers.findIndex((s) => s.id === t.inflowFromTierId); return idx >= 0 ? idx : null })()
            : null,
          byeSeeds: t.byeSeeds ?? 0,
        }))
      : buildTiersFromCount(defaultTotal, 1)
  )

  // Playoff roster: who's in the field and in what order (persisted on the config)
  const [roster, setRoster] = useState<PlayoffRoster>(existingConfig?.roster ?? EMPTY_ROSTER)

  // The field the brackets will actually be seeded from — standings order with
  // sat-out teams removed and any hand-picked order applied.
  const rosterField = applyRoster(seededTeams, roster)

  // Org-saved playoff format templates (flexible brackets Phase 3)
  const [savedTemplates, setSavedTemplates] = useState<SavedPlayoffTemplate[]>([])
  useEffect(() => {
    listPlayoffTemplates().then(setSavedTemplates).catch(() => {})
  }, [])

  /** Apply a template's tier layout and jump to the tiers step for review. */
  function applyTemplate(specs: TierTemplateSpec[]) {
    setTiers(specs.map((t) => ({
      name: t.name,
      seedFrom: t.seedFrom,
      seedTo: t.seedTo,
      bracketType: t.bracketType,
      thirdPlaceGame: t.thirdPlaceGame,
      inflowFromTierIndex: t.inflowFromTierIndex,
      byeSeeds: t.byeSeeds,
    })))
    setStep('tiers')
  }

  // Was window.prompt (no styling, awkward on phones, against the app rule).
  const [templateNameOpen, setTemplateNameOpen] = useState(false)
  const [templateName, setTemplateName] = useState('')

  function handleSaveAsTemplate(e?: React.FormEvent) {
    e?.preventDefault()
    const name = templateName.trim()
    if (!name) return
    setTemplateNameOpen(false)
    const teamCount = Math.max(...tiers.map((t) => t.seedTo), 2)
    const specs: TierTemplateSpec[] = tiers.map((t) => ({
      name: t.name,
      seedFrom: t.seedFrom,
      seedTo: t.seedTo,
      bracketType: t.bracketType,
      thirdPlaceGame: t.thirdPlaceGame,
      inflowFromTierIndex: t.inflowFromTierIndex ?? null,
      byeSeeds: t.byeSeeds ?? 0,
    }))
    startTransition(async () => {
      const r = await savePlayoffTemplate({ name, teamCount, tiers: specs })
      if (r.error) { setErr(r.error); return }
      setGenMsg(`Saved template "${name}".`)
      listPlayoffTemplates().then(setSavedTemplates).catch(() => {})
    })
  }

  // Removes at once with Undo (no confirm); the delete runs when Undo expires.
  function handleDeleteTemplate(id: string, name: string) {
    const index = savedTemplates.findIndex((t) => t.id === id)
    const item = savedTemplates[index]
    if (!item) return
    setSavedTemplates((prev) => prev.filter((t) => t.id !== id))
    undoableRemove({
      label: `Template “${name}” deleted`,
      restore: () => setSavedTemplates((prev) => insertAt(prev, index, item)),
      commit: () => deletePlayoffTemplate(id),
      onCommitted: () => { listPlayoffTemplates().then(setSavedTemplates).catch(() => {}) },
    })
  }

  // Manage mode: tiers that have brackets get a refresh counter
  const [refreshKey, setRefreshKey] = useState(0)

  const hasBrackets = existingConfig?.tiers.some((t) => t.bracketId !== null) ?? false

  // ── Helpers ───────────────────────────────────────────────────────────────

  function updateTier(i: number, updates: Partial<TierConfig>) {
    setTiers((prev) => prev.map((t, idx) => idx === i ? { ...t, ...updates } : t))
  }

  function removeTier(i: number) {
    setTiers((prev) => prev
      .filter((_, idx) => idx !== i)
      // Re-point inflow references at their shifted indexes; drop references
      // to the removed tier.
      .map((t) => {
        const src = t.inflowFromTierIndex
        if (src === null || src === undefined) return t
        if (src === i) return { ...t, inflowFromTierIndex: null, byeSeeds: 0 }
        return src > i ? { ...t, inflowFromTierIndex: src - 1 } : t
      }))
  }

  function addTier() {
    const lastTo = Math.max(...tiers.map((t) => t.seedTo), 0)
    const newFrom = lastTo + 1
    // Every seed is already placed (all teams start in the tiers above), so
    // the only tier left to add is one fed by a tier's first-round losers.
    if (seededTeams.length > 0 && newFrom > seededTeams.length) {
      const taken = new Set(tiers.map((t) => t.inflowFromTierIndex).filter((n) => n !== null && n !== undefined))
      let srcIdx = -1
      tiers.forEach((t, idx) => {
        if (t.bracketType === 'single_elimination' && !isLosersOnlyTier(t) && !taken.has(idx)) srcIdx = idx
      })
      if (srcIdx >= 0) {
        const name = tiers.some((t) => t.name === 'Consolation') ? `Consolation ${tiers.length + 1}` : 'Consolation'
        setTiers((prev) => [...prev, {
          name,
          seedFrom: newFrom,
          seedTo: newFrom - 1,
          bracketType: 'single_elimination',
          thirdPlaceGame: false,
          inflowFromTierIndex: srcIdx,
          byeSeeds: 0,
        }])
        return
      }
    }
    const newTo = Math.min(newFrom + 3, seededTeams.length || newFrom + 3)
    const nameIndex = tiers.length
    const names = TIER_PRESETS[tiers.length + 1] ?? []
    setTiers((prev) => [...prev, {
      name: names[nameIndex] ?? `Division ${tiers.length + 1}`,
      seedFrom: newFrom,
      seedTo: newTo,
      bracketType: 'single_elimination',
      thirdPlaceGame: false,
    }])
  }

  function handlePreviewSplit() {
    const built = buildTiersFromCount(totalTeams, tierCount)
    // For a single-tier config, apply the recommended bracket type (e.g. all_play for 6/14 teams)
    if (built.length === 1 && recommendation.bracketType && recommendation.bracketType !== 'single_elimination') {
      built[0].bracketType = recommendation.bracketType as TierConfig['bracketType']
    }
    setTiers(built)
    setStep('tiers')
  }

  function buildTiersFromPools(): TierConfig[] {
    const names = TIER_PRESETS[pools.length] ?? pools.map((_, i) => `Division ${i + 1}`)
    let seedCursor = 1
    return pools.map((pool, i) => {
      const advance = advancePerPool[i] ?? Math.max(2, Math.floor(totalTeams / pools.length))
      const seedFrom = seedCursor
      const seedTo = seedCursor + advance - 1
      seedCursor = seedTo + 1
      return {
        name: names[i] ?? pool.name,
        seedFrom,
        seedTo,
        bracketType: 'single_elimination' as const,
        thirdPlaceGame: false,
      }
    })
  }

  // ── Save config (tier definitions) ────────────────────────────────────────

  function handleSaveConfig(thenGenerate = false) {
    setErr(null)
    startTransition(async () => {
      const tierInputs: TierInput[] = tiers.map((t) => ({
        id: t.id,
        name: t.name.trim() || 'Tier',
        seedFrom: t.seedFrom,
        seedTo: t.seedTo,
        bracketType: t.bracketType,
        thirdPlaceGame: t.thirdPlaceGame,
        inflowFromTierIndex: t.bracketType === 'single_elimination' ? (t.inflowFromTierIndex ?? null) : null,
        byeSeeds: t.bracketType === 'single_elimination' && t.inflowFromTierIndex !== null && t.inflowFromTierIndex !== undefined ? (t.byeSeeds ?? 0) : 0,
      }))

      const usesPoolAdvance = seedingMethod === 'pool_results' || seedingMethod === 'pool_results_alternating'
      const r = await savePlayoffConfig({
        leagueId,
        seedingMethod,
        advancePerPool: usesPoolAdvance && advancePerPool.length > 0 ? advancePerPool : undefined,
        tiers: tierInputs,
        roster,
      })
      if (r.error) { setErr(r.error); return }

      if (thenGenerate) {
        const g = await generateAllTierBrackets(leagueId)
        if (g.error) { setErr(g.error); return }
        setGenMsg(`Generated ${g.generated} bracket${g.generated !== 1 ? 's' : ''}${g.skipped > 0 ? ` · ${g.skipped} skipped (in progress)` : ''}.`)
      }

      router.refresh()
    })
  }

  // ── Regenerate all ────────────────────────────────────────────────────────

  async function handleRegenerate() {
    if (!(await confirmAction({ title: "Regenerate all brackets?", message: "They’re rebuilt from current standings. Brackets with recorded scores are skipped.", confirmLabel: "Regenerate" }))) return
    setErr(null)
    setGenMsg(null)
    startTransition(async () => {
      const g = await generateAllTierBrackets(leagueId)
      if (g.error) { setErr(g.error); return }
      setGenMsg(`Generated ${g.generated} bracket${g.generated !== 1 ? 's' : ''}${g.skipped > 0 ? ` · ${g.skipped} skipped (scores recorded)` : ''}.`)
      setRefreshKey((k) => k + 1)
      router.refresh()
    })
  }

  // ── Award medals ──────────────────────────────────────────────────────────

  function handleAwardMedals() {
    setErr(null)
    setGenMsg(null)
    startTransition(async () => {
      const r = await awardLeagueMedals(leagueId)
      if (r.error) { setErr(r.error); return }
      setGenMsg(r.awarded > 0
        ? `Awarded ${r.awarded} medal${r.awarded !== 1 ? 's' : ''} — they're in the players' trophy cases.`
        : 'No decided placements yet — finish the deciding matches first.')
      router.refresh()
    })
  }

  // ── Delete config ─────────────────────────────────────────────────────────

  async function handleDeleteConfig() {
    if (!(await confirmAction({ title: "Remove the playoff configuration?", message: "Generated brackets are not deleted.", confirmLabel: "Remove", destructive: true }))) return
    startTransition(async () => {
      await deletePlayoffConfig(leagueId)
      // Reset wizard to fresh setup state so the user sees the wizard again
      setStep('setup')
      setTiers(buildTiersFromCount(defaultTotal, 1))
      setRoster(EMPTY_ROSTER)
      router.refresh()
    })
  }

  // ── MANAGE MODE: config + at least one bracket exists ─────────────────────

  if (existingConfig && hasBrackets && step !== 'tiers') {
    // Flatten every match across every tier's bracket into routing targets so
    // an admin can send a winner/loser into a match in *another* tier.
    const routingTargets: RoutingTarget[] = existingConfig.tiers.flatMap((tier) => {
      const b = tier.bracket
      if (!b) return []
      return [...(b.matches ?? [])]
        .sort((a, c) => a.roundNumber - c.roundNumber || a.matchNumber - c.matchNumber)
        .map((m) => ({
          id: m.id,
          bracketId: b.id,
          bracketName: tier.name,
          label: `${roundDisplayName(b.roundNames, m.roundNumber, b.bracketSize, m.matchNumber)} · Match ${m.matchNumber}`,
        }))
    })

    const routes = existingConfig.tiers.flatMap((tier) => (tier.bracket?.matches ?? []).map((m) => ({
      id: m.id,
      winnerToMatchId: m.winnerToMatchId ?? null,
      winnerToSlot: m.winnerToSlot ?? null,
      loserToMatchId: m.loserToMatchId ?? null,
      loserToSlot: m.loserToSlot ?? null,
    })))

    return (
      <BracketRoutingProvider targets={routingTargets} routes={routes}>
      <div className="space-y-4">
        {/* Header bar */}
        <ManageHeader
          existingConfig={existingConfig}
          seededTeams={seededTeams}
          isOrgAdmin={isOrgAdmin}
          isPending={isPending}
          onEditTiers={() => setStep('tiers')}
          onRegenerate={handleRegenerate}
          onAwardMedals={handleAwardMedals}
          onDeleteConfig={handleDeleteConfig}
        />

        {genMsg && (
          <p className="text-sm text-green-700 bg-green-50 border border-green-100 rounded-lg px-4 py-2">{genMsg}</p>
        )}
        {err && <p role="alert" className="text-sm text-red-600">{err}</p>}

        {/* Per-tier bracket cards */}
        {existingConfig.tiers.map((tier) => (
          <TierBracketCard
            key={`${tier.id}-${refreshKey}`}
            tier={tier}
            leagueId={leagueId}
            sport={sport}
            timezone={timezone}
            allTeams={allTeams}
            isOrgAdmin={isOrgAdmin}
            onDeleted={() => setRefreshKey((k) => k + 1)}
            unsettledCount={unsettledCount}
            sourceTierName={tier.inflowFromTierId
              ? existingConfig.tiers.find((s) => s.id === tier.inflowFromTierId)?.name ?? null
              : null}
          />
        ))}
      </div>
      </BracketRoutingProvider>
    )
  }

  // ── TIERS STEP: edit the tier definitions table ───────────────────────────

  if (step === 'tiers' || (existingConfig && !hasBrackets)) {
    const maxSeed = seededTeams.length || 16

    return (
      <div className="space-y-5 max-w-3xl">
        {/* Info */}
        {seededTeams.length > 0 && (
          <div className="bg-blue-50 border border-blue-100 rounded-lg px-4 py-3 text-sm text-blue-800">
            <p className="font-semibold mb-0.5">
              {rosterIsActive(roster)
                ? `${rosterField.length} teams in the playoff field${roster.excluded.length > 0 ? ` · ${roster.excluded.length} sitting out` : ''}`
                : `${seededTeams.length} teams ranked by standings`}
            </p>
            <p className="text-xs">Assign seed ranges to each tier. Every team that falls in a tier&apos;s range will be placed in that bracket.</p>
          </div>
        )}

        {/* Tier table */}
        <div className="bg-white rounded-xl border overflow-hidden">
          <div className="px-4 py-3 bg-gray-50 border-b">
            <div className="hidden sm:grid grid-cols-[1fr_auto_auto_auto_auto_auto] gap-2 text-xs font-semibold text-gray-500 uppercase tracking-wide">
              <span>Tier Name</span>
              <span>Seed Range</span>
              <span>Format</span>
              <span>3rd Place</span>
              <span>Teams</span>
              <span />
            </div>
          </div>
          <div className="px-4">
            {tiers.map((tier, i) => (
              <TierRow
                key={i}
                tier={tier}
                index={i}
                totalTeams={maxSeed}
                onChange={(upd) => updateTier(i, upd)}
                onRemove={() => removeTier(i)}
                canRemove={tiers.length > 1}
                canDoubleElimination={canDoubleElimination}
                allTiers={tiers}
              />
            ))}
          </div>
          <div className="px-4 py-2 border-t flex items-center justify-between">
            <button
              onClick={addTier}
              className="text-sm text-gray-500 hover:text-gray-700 flex items-center gap-1"
            >
              <span className="text-lg leading-none">+</span> Add tier
            </button>
            <button
              onClick={() => { setTemplateName(''); setTemplateNameOpen(true) }}
              disabled={isPending}
              className="press min-h-10 text-xs text-gray-600 hover:text-gray-800 disabled:opacity-50"
              title="Save this tier layout as a reusable format template"
            >
              Save as template…
            </button>
            <Overlay
              open={templateNameOpen}
              onClose={() => setTemplateNameOpen(false)}
              variant="sheet"
              labelledBy="save-template-title"
              panelClassName="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl shadow-xl p-5"
            >
              <form onSubmit={handleSaveAsTemplate} className="space-y-3">
                <h2 id="save-template-title" className="text-base font-semibold text-gray-900">Save as template</h2>
                <label className="block text-xs font-medium text-gray-600">
                  Template name
                  <input
                    data-autofocus
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder='e.g. "10-team Gold/Silver drop-down"'
                    maxLength={80}
                    enterKeyHint="done"
                    className="mt-1 w-full min-h-11 border rounded-md px-3 text-base sm:text-sm"
                  />
                </label>
                <div className="flex gap-2 pt-1">
                  <button type="submit" disabled={!templateName.trim() || isPending} className="press flex-1 min-h-11 rounded-lg text-sm font-semibold bg-brand-primary text-on-brand disabled:opacity-50">
                    Save template
                  </button>
                  <button type="button" onClick={() => setTemplateNameOpen(false)} className="press min-h-11 px-4 rounded-lg border text-sm text-gray-700 hover:bg-gray-50">
                    Cancel
                  </button>
                </div>
              </form>
            </Overlay>
          </div>
        </div>

        {/* Playoff roster — the field and its order (Phase A) */}
        {seededTeams.length > 0 && (
          <PlayoffRosterPanel
            teams={seededTeams}
            roster={roster}
            onChange={setRoster}
            seedsNeeded={Math.max(...tiers.map((t) => t.seedTo), 0)}
            disabled={isPending}
          />
        )}

        {/* Team preview */}
        {seededTeams.length > 0 && (
          <div className="bg-white rounded-xl border overflow-hidden">
            <div className="px-4 py-3 bg-gray-50 border-b">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Team Assignments Preview</p>
            </div>
            <div className="divide-y">
              {tiers.map((tier, i) => {
                const tierTeams = rosterField.filter(
                  (t, idx) => idx + 1 >= tier.seedFrom && idx + 1 <= tier.seedTo
                )
                return (
                  <div key={i} className="px-4 py-3 flex gap-4">
                    <span className="text-xs font-semibold text-gray-700 w-20 shrink-0">{tier.name || `Tier ${i + 1}`}</span>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {isLosersOnlyTier(tier) && tier.inflowFromTierIndex !== null && tier.inflowFromTierIndex !== undefined ? (
                        <span className="text-xs text-gray-500">
                          First-round losers of {tiers[tier.inflowFromTierIndex]?.name || 'the tier above'}
                        </span>
                      ) : tierTeams.length === 0 ? (
                        <span className="text-xs text-gray-500">No teams in this range</span>
                      ) : tierTeams.map((t, ti) => (
                        <span key={t.teamId} className="text-xs text-gray-600">
                          <span className="text-gray-500">{tier.seedFrom + ti}.</span> {t.teamName}
                        </span>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Seeding method */}
        <div className="bg-white rounded-xl border p-4 space-y-3">
          <p className="text-sm font-semibold text-gray-700">Seeding Method</p>

          {/* Top-level method buttons */}
          <div className="flex gap-3 flex-wrap">
            {(['standings', ...(pools.length >= 2 ? ['pool_results'] : []), 'manual'] as const).map((m) => {
              const isPoolMethod = ['pool_results', 'pool_results_alternating', 'pool_tiers', 'pool_results_flat', 'pool_places'].includes(seedingMethod)
              const isActive = m === 'standings' ? seedingMethod === 'standings'
                : m === 'pool_results' ? isPoolMethod
                : seedingMethod === 'manual'
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    if (m === 'pool_results') setSeedingMethod('pool_results')
                    else setSeedingMethod(m as PoolSeedingMethod)
                  }}
                  className={`flex-1 min-w-[140px] px-3 py-2.5 rounded-lg border text-sm font-medium text-left transition-colors ${
                    isActive
                      ? 'border-blue-500 bg-blue-50 text-blue-800'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <p className="font-semibold">
                    {m === 'standings' ? 'Auto (standings)' : m === 'pool_results' ? 'Pool play results' : 'Manual'}
                  </p>
                  <p className="text-xs font-normal mt-0.5 text-gray-500">
                    {m === 'standings'
                      ? 'Seeds assigned by W-L record + point differential'
                      : m === 'pool_results'
                        ? `Seed from pool play standings — choose order below`
                        : 'Start from standings, then order the field yourself in the Playoff Roster below'}
                  </p>
                </button>
              )
            })}
          </div>

          {/* Pool play sub-options */}
          {['pool_results', 'pool_results_alternating', 'pool_tiers', 'pool_results_flat', 'pool_places'].includes(seedingMethod) && pools.length >= 2 && (
            <div className="border rounded-lg p-3 bg-gray-50 space-y-3">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Pool seeding order</p>
              <div className="flex gap-2 flex-wrap">
                {([
                  { value: 'pool_places', label: 'Places + best record', desc: `Every pool winner, then every runner-up, then 3rds… Best record decides within a place, so the best 3rd places take any spots left` },
                  { value: 'pool_results_flat', label: 'Overall ranking', desc: `All teams ranked together by pool-play record` },
                  { value: 'pool_results', label: 'Block', desc: `${pools.map(p => p.name).join(', ')} fill seeds in order` },
                  { value: 'pool_results_alternating', label: 'Alternating', desc: `A1, B1, A2, B2 — pools interleaved by rank` },
                  { value: 'pool_tiers', label: 'Split tiers', desc: `Each pool gets its own playoff bracket` },
                ] as { value: PoolSeedingMethod; label: string; desc: string }[]).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setSeedingMethod(opt.value)
                      if (opt.value === 'pool_tiers') {
                        setTiers(buildTiersFromPools())
                      }
                    }}
                    className={`flex-1 min-w-[120px] px-3 py-2 rounded-lg border text-sm text-left transition-colors ${
                      seedingMethod === opt.value
                        ? 'border-blue-500 bg-white text-blue-800'
                        : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    <p className="font-semibold text-xs">{opt.label}</p>
                    <p className="text-xs font-normal text-gray-500 mt-0.5 leading-snug">{opt.desc}</p>
                  </button>
                ))}
              </div>

              {/* Per-pool advance counts (Block + Alternating only — not needed for overall ranking) */}
              {(seedingMethod === 'pool_results' || seedingMethod === 'pool_results_alternating') && (
                <div className="space-y-1.5 pt-1 border-t border-gray-200">
                  <p className="text-xs text-gray-500 font-medium">Teams advancing from each pool</p>
                  <div className="flex flex-wrap gap-3">
                    {pools.map((pool, i) => (
                      <label key={pool.id} className="flex items-center gap-2 text-sm">
                        <span className="text-gray-600 font-medium">{pool.name}</span>
                        <input
                          type="number" inputMode="numeric"
                          min={1}
                          max={16}
                          value={advancePerPool[i] ?? ''}
                          onChange={(e) => {
                            const v = parseInt(e.target.value) || 1
                            setAdvancePerPool((prev) => {
                              const next = [...prev]
                              next[i] = v
                              return next
                            })
                          }}
                          className="w-14 border rounded px-2 py-1 text-sm text-center"
                        />
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500">
                    Total advancing: {advancePerPool.reduce((a, b) => a + (b || 0), 0)} teams
                  </p>
                </div>
              )}

              {/* Places + best record: say exactly who each tier gets */}
              {seedingMethod === 'pool_places' && (
                <div className="pt-1 border-t border-gray-200 text-xs text-gray-600 space-y-1">
                  {describePlaceTiers(pools.map((p) => p.teamCount ?? 0), tiers).map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                  <p className="text-gray-500">
                    Within a place the standings tiebreakers decide (win % first if pools played different numbers of games).
                    First-round games between teams from the same pool are avoided where a same-place swap allows it.
                  </p>
                </div>
              )}

              {/* Split tiers explanation */}
              {seedingMethod === 'pool_tiers' && (
                <div className="pt-1 border-t border-gray-200 text-xs text-gray-500 space-y-1">
                  <p>Tiers have been auto-configured — one per pool. Adjust advance counts in the tier table below.</p>
                  <p className="font-medium text-gray-700">
                    {pools.map((p, i) => `${p.name} → ${tiers[i]?.name ?? TIER_PRESETS[pools.length]?.[i] ?? `Tier ${i+1}`}`).join(' · ')}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {err && <p role="alert" className="text-sm text-red-600">{err}</p>}

        <div className="flex gap-3 flex-wrap">
          {/* Generate = save config + create all bracket draws in one click */}
          <button
            onClick={() => handleSaveConfig(true)}
            disabled={isPending || tiers.length === 0}
            className="px-6 py-2.5 rounded-lg font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            {isPending ? 'Generating…' : 'Save & Generate Brackets →'}
          </button>
          {/* Save tier definitions without building bracket draws yet */}
          <button
            onClick={() => handleSaveConfig(false)}
            disabled={isPending}
            className="px-5 py-2.5 rounded-lg font-medium border text-gray-600 hover:bg-gray-50 disabled:opacity-60"
          >
            {isPending ? '…' : 'Save Tiers Only'}
          </button>
          {/* Go back: returns to bracket view when brackets exist (manage mode
              triggers on any step !== 'tiers'), otherwise to setup picker */}
          <button
            onClick={() => setStep('setup')}
            className="px-4 py-2.5 rounded-lg font-medium text-gray-500 hover:bg-gray-50"
          >
            {hasBrackets ? '← View Brackets' : '← Back'}
          </button>
          {existingConfig && (
            <button
              onClick={handleDeleteConfig}
              disabled={isPending}
              className="ml-auto text-xs text-red-400 hover:text-red-600 disabled:opacity-50"
            >
              Remove config
            </button>
          )}
        </div>
      </div>
    )
  }

  // ── SETUP STEP: choose total teams + tier count ───────────────────────────

  const teamCountOptions = [2, 4, 6, 8, 10, 12, 16].filter((n) => n <= (seededTeams.length || 16) || seededTeams.length === 0)
  if (seededTeams.length > 0 && !teamCountOptions.includes(seededTeams.length)) {
    teamCountOptions.push(seededTeams.length)
    teamCountOptions.sort((a, b) => a - b)
  }

  const tierCountOptions = [1, 2, 3, 4].filter((n) => n <= (totalTeams / 2))

  return (
    <div className="space-y-6 max-w-xl">
      {seededTeams.length >= 2 ? (
        <div className="bg-blue-50 border border-blue-100 rounded-lg p-4 text-sm text-blue-800">
          <p className="font-semibold mb-0.5">Recommended: {recommendation.reason}</p>
          <p className="text-xs text-blue-600 mt-1">
            {seededTeams.length} teams registered · You can include all of them across multiple playoff tiers so everyone plays.
          </p>
        </div>
      ) : (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-900">
          <p className="font-semibold mb-1">No teams registered yet</p>
          <p>You can configure the playoff structure now. Brackets will be generated once teams are registered.</p>
        </div>
      )}

      <div className="bg-white rounded-xl border p-5 space-y-5">
        {/* How many teams advance */}
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-2">
            How many teams make the playoffs?
          </label>
          <div className="flex flex-wrap gap-2">
            {teamCountOptions.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  setTotalTeams(n)
                  if (tierCount > Math.floor(n / 2)) setTierCount(Math.max(1, Math.floor(n / 2)))
                }}
                className={`px-4 py-2 rounded-lg border text-sm font-medium transition-colors ${
                  totalTeams === n
                    ? 'border-blue-500 bg-blue-50 text-blue-800'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                {n === seededTeams.length && n !== recommendation.teamsAdvancing ? `All ${n}` : n}
              </button>
            ))}
          </div>
          {totalTeams > 0 && seededTeams.length > 0 && totalTeams < seededTeams.length && (
            <p className="text-xs text-gray-500 mt-1.5">
              {seededTeams.length - totalTeams} team{seededTeams.length - totalTeams !== 1 ? 's' : ''} will not participate in playoffs
            </p>
          )}
        </div>

        {/* How many tiers */}
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-2">
            How many playoff divisions (tiers)?
          </label>
          <div className="flex flex-wrap gap-2">
            {tierCountOptions.map((n) => (
              <button
                aria-pressed={tierCount === n}
                key={n}
                type="button"
                onClick={() => setTierCount(n)}
                className={`px-4 py-2 rounded-lg border text-sm font-medium transition-colors ${
                  tierCount === n
                    ? 'border-blue-500 bg-blue-50 text-blue-800'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                {n === 1 ? '1 — Championship only' : n === 2 ? `2 — ${TIER_PRESETS[2].join(' + ')}` : n === 3 ? `3 — ${TIER_PRESETS[3].join(' / ')}` : `${n} tiers`}
              </button>
            ))}
          </div>
          {tierCount > 1 && (
            <p className="text-xs text-gray-500 mt-1.5">
              All {totalTeams} teams are split across {tierCount} separate brackets — every team plays in a meaningful playoff.
            </p>
          )}
        </div>
      </div>

      <button
        onClick={handlePreviewSplit}
        className="px-6 py-2.5 rounded-lg font-semibold text-white"
        style={{ backgroundColor: 'var(--brand-primary)' }}
      >
        Preview Tier Split →
      </button>

      {/* ── Format templates (flexible brackets Phase 3) ────────────────── */}
      {totalTeams >= 2 && (
        <div className="bg-white rounded-xl border p-5">
          <p className="text-sm font-semibold text-gray-700 mb-1">Or start from a format</p>
          <p className="text-xs text-gray-500 mb-3">
            Ready-made playoff shapes for {totalTeams} teams — including cross-tier drop-downs. You can fine-tune everything on the next step.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {applicableTemplates(totalTeams).map(({ template, tiers: tmplTiers }) => (
              <button
                key={template.id}
                type="button"
                onClick={() => applyTemplate(tmplTiers)}
                className="text-left border rounded-lg px-3.5 py-3 hover:border-blue-400 hover:bg-blue-50/40 transition-colors"
              >
                <p className="text-sm font-semibold text-gray-800">{template.name}</p>
                <p className="text-xs text-gray-500 mt-0.5">{template.description}</p>
                <p className="text-xs font-medium text-blue-700 mt-1.5">{describeTiers(tmplTiers)}</p>
              </button>
            ))}
            {savedTemplates.map((t) => (
              <div
                key={t.id}
                className="relative text-left border rounded-lg px-3.5 py-3 hover:border-blue-400 hover:bg-blue-50/40 transition-colors"
              >
                <button type="button" onClick={() => applyTemplate(t.tiers)} className="text-left w-full">
                  <p className="text-sm font-semibold text-gray-800">{t.name}</p>
                  <p className="text-xs text-gray-500 mt-0.5">Saved template · built for {t.teamCount} teams</p>
                  <p className="text-xs font-medium text-blue-700 mt-1.5">{describeTiers(t.tiers)}</p>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteTemplate(t.id, t.name)}
                  className="press absolute top-0 right-0 w-10 h-10 inline-flex items-center justify-center rounded-md text-gray-500 hover:text-red-600 text-lg leading-none"
                  aria-label={`Delete template ${t.name}`}
                >×</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
