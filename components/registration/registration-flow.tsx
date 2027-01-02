'use client'

import { CircleCheck, Handshake, Ticket, Trophy, UserPlus } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Step0RoleSelect } from './step0-role-select'
import { Step1PlayerDetails } from './step1-player-details'
import { Step2Waiver } from './step2-waiver'
import { Step3Payment } from './step3-payment'
import { StepAddons } from './step-addons'
import { StepCaptainTeam } from './step-captain-team'
import type { PastTeam } from '@/lib/team-carryover'
import { StepTeamJoin } from './step-team-join'
import type { TeamOption } from './step-team-join'
import type { MerchItemForStep, MerchSelection } from './step-addons'
import { activateRegistration } from '@/actions/registrations'
import type { Database } from '@/types/database'
import type { PaymentMethod } from '@/lib/payment-methods'
import { formatDollars } from '@/lib/money'
import { chooseFreeAgent } from '@/actions/free-agents'
import { safeAction } from '@/lib/action-errors'

type League = Database['public']['Tables']['leagues']['Row']
type Waiver = Database['public']['Tables']['waivers']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']
type PlayerDetails = Database['public']['Tables']['player_details']['Row']

interface Props {
  org: { id: string; name: string; slug: string }
  league: League
  waiver: Waiver | null
  profile: Profile | null
  playerDetails: PlayerDetails | null
  userId: string
  initialStep?: number
  initialRegistrationId?: string | null
  /** A current-year waiver signature to reuse (drop-in) — skips the waiver step */
  priorWaiverSignatureId?: string | null
  /** Player already consented to the current Privacy Policy version — skip re-consent */
  privacyAlreadyAccepted?: boolean
  hasOnlinePayments?: boolean
  positions?: string[]
  isDropIn?: boolean
  dropInPriceCents?: number | null
  /** Season-pass quote for drop-in events (prorated when enabled). Null for non-drop-in. */
  seasonPassQuote?: { priceCents: number; fullPriceCents: number; totalSessions: number; remainingSessions: number; prorated: boolean } | null
  /** Drop-in session picker only: where "Get a Season Pass" goes when the event
   *  also sells a season pass and the player isn't enrolled yet. */
  seasonPassHref?: string | null
  /** e.g. "+ HST 13%" — named on the payment step so checkout holds no surprise. */
  taxSuffix?: string
  earlyBirdPriceCents?: number | null
  earlyBirdDeadline?: string | null
  captainTeamId?: string | null
  /** Per-team events: the team's fee is already settled — don't bill the captain again. */
  teamAlreadyPaid?: boolean
  captainTeamName?: string | null
  /** Teams the player captained/coached in other events — "Bring back a team". */
  pastTeams?: PastTeam[]
  /** The organizer set this player to play free (org_free_players). */
  freePlay?: boolean
  /** Set when user is already on a team as a non-captain (e.g. accepted a team invite) */
  playerTeamId?: string | null
  playerTeamName?: string | null
  /** True when max_teams is reached — captain path is disabled, player path remains open */
  teamsAtCapacity?: boolean
  leagueTeams?: TeamOption[]
  /** Merchandise items available for this league. When empty, the add-ons step is skipped. */
  leagueMerch?: MerchItemForStep[]
  /** Pre-filled team code from the invite link (?code=XXXXXX) */
  initialTeamCode?: string | null
  /**
   * Manual payment instructions from org settings. When set and the event has a
   * price but no online (Stripe) payments, the registration flow shows an info
   * step with these instructions before completing the registration.
   */
  manualPaymentInstructions?: string | null
  /** Per-league accepted payment methods (resolved). When set, the payment step
   *  lets the player choose; offline methods reserve the spot + create a pending payment. */
  acceptedMethods?: PaymentMethod[]
  /** Offline payment instructions (per-league, falling back to org). */
  offlineInstructions?: string | null
  /** Upcoming sessions for drop-in registration — player picks one before step 1 */
  dropInSessions?: { id: string; scheduled_at: string; capacity: number | null; registered_count: number }[]
  /** Org timezone — used to render drop-in session dates/times correctly */
  timezone?: string
  /** Session pre-selected from the event page "Register to join" button — skips the picker */
  preselectedSessionId?: string | null
  /** Payment plan configured for this league (Club tier only). */
  paymentPlan?: { id: string; name: string; installments: number; interval_days: number; upfront_percent: number } | null
  /** Per-team events that take free agents: their own fee, before tax. */
  freeAgentPriceCents?: number
  /** This player's registration is already a free agent's. */
  isFreeAgentReg?: boolean
  /** …and already active: paying must not re-send the registration emails. */
  alreadyActive?: boolean
  /** Invite-only event, no invite: only a free agent may sign up. */
  freeAgentOnly?: boolean
}

// Steps used in the progress bar (step 0 = role select, shown separately; never in bar)
const PLAYER_STEPS = ['Player Details', 'Waiver', 'Join a Team']
const FREE_AGENT_STEPS = ['Player Details', 'Waiver', 'Join a Team', 'Payment']
const CAPTAIN_STEPS = ['Player Details', 'Waiver', 'Create Team']
const CAPTAIN_PAYMENT_STEPS = ['Player Details', 'Waiver', 'Payment']
const PAYMENT_STEPS = ['Player Details', 'Waiver', 'Payment']
const PAYMENT_STEPS_WITH_MERCH = ['Player Details', 'Waiver', 'Add-ons', 'Payment']
const MANUAL_PAYMENT_STEPS = ['Player Details', 'Waiver', 'Payment Info']

type Role = 'captain' | 'player' | 'free_agent'

export function RegistrationFlow({
  org,
  league,
  waiver,
  profile,
  playerDetails,
  userId,
  initialStep = 1,
  initialRegistrationId = null,
  priorWaiverSignatureId = null,
  privacyAlreadyAccepted = false,
  hasOnlinePayments = false,
  positions = [],
  isDropIn = false,
  dropInPriceCents = null,
  seasonPassQuote = null,
  seasonPassHref = null,
  taxSuffix = '',
  earlyBirdPriceCents = null,
  earlyBirdDeadline = null,
  captainTeamId = null,
  teamAlreadyPaid = false,
  captainTeamName = null,
  pastTeams = [],
  freePlay = false,
  playerTeamId = null,
  playerTeamName = null,
  teamsAtCapacity = false,
  leagueTeams = [],
  leagueMerch = [],
  initialTeamCode = null,
  manualPaymentInstructions = null,
  acceptedMethods = [],
  offlineInstructions = null,
  dropInSessions = [],
  timezone = 'America/Toronto',
  preselectedSessionId = null,
  paymentPlan = null,
  freeAgentPriceCents = 0,
  isFreeAgentReg = false,
  alreadyActive = false,
  freeAgentOnly = false,
}: Props) {
  const router = useRouter()

  const earlyBirdActive = !isDropIn && earlyBirdPriceCents != null && earlyBirdDeadline != null && new Date() < new Date(earlyBirdDeadline)
  const isPerTeam = (league as unknown as { payment_mode?: string }).payment_mode === 'per_team'
  // A free-play player's own registration costs nothing (the server agrees:
  // registrationBasePriceCents). A team fee is the team's, so it still shows.
  const offersFreeAgent = isPerTeam && freeAgentPriceCents > 0
  // For per-team events, the role-select screen (captain, player or free
  // agent?) shows until the registrant is on a team. Skip it when they're
  // already on one, or teams are full (force player). Resuming is NOT a reason
  // to guess: a new captain who left before naming their team came back as a
  // "player" with a join-by-code box — choosing again keeps the step.
  // An event that takes free agents always asks (being on a team doesn't say
  // who pays), unless it's already known.
  const inferredRole: Role | null = !isPerTeam ? null
    : captainTeamId ? 'captain'
    : isFreeAgentReg ? 'free_agent'
    : offersFreeAgent ? null
    : (playerTeamId || teamsAtCapacity) ? 'player' : null
  const [role, setRole] = useState<Role | null>(inferredRole)
  const [showRoleSelect, setShowRoleSelect] = useState(isPerTeam && inferredRole === null)
  const isCaptain = role === 'captain'
  const isPlayer = role === 'player'
  const isFreeAgent = role === 'free_agent'
  // Whose team they were on when they arrived: joining one at step 3 refreshes
  // the props, and the steps must not renumber under them.
  const [arrivedOnTeam] = useState(playerTeamId !== null)

  const playsFree = freePlay && (!isPerTeam || isFreeAgent)
  const effectivePriceCents = playsFree
    ? 0
    : isFreeAgent
      ? freeAgentPriceCents
    : isDropIn
      ? (dropInPriceCents ?? 0)
      : seasonPassQuote
        ? seasonPassQuote.priceCents
        : (earlyBirdActive ? earlyBirdPriceCents! : league.price_cents)

  // The role screen quotes the TEAM's fee whatever is picked.
  const captainPriceCents = earlyBirdActive ? earlyBirdPriceCents! : league.price_cents

  // Per-league method choice. When acceptedMethods is set, the unified Step3Payment
  // handles all methods (card + offline). Otherwise fall back to the legacy split
  // between a Stripe step and a manual-instructions step.
  const hasMethodChoice = acceptedMethods.length > 0
  const hasCard = hasMethodChoice ? acceptedMethods.includes('card') : hasOnlinePayments

  const showPaymentStep =
    effectivePriceCents > 0 && (!isPerTeam || isFreeAgent) && (hasMethodChoice ? acceptedMethods.length > 0 : hasOnlinePayments)
  // Legacy manual step — only when there's no explicit per-league method config.
  const showManualPaymentStep =
    effectivePriceCents > 0 && (!isPerTeam || isFreeAgent) && !hasMethodChoice && !hasOnlinePayments
  // Add-ons (merch) require online card payment.
  const showAddOnsStep = leagueMerch.length > 0 && !isPerTeam && hasCard

  // When an admin pre-assigns a captain to a team (captainTeamId is already set),
  // the team fee usually hasn't been paid yet. Route through an inline payment step so
  // the captain can pay — Stripe or manual payment depending on org settings.
  // Step3Payment handles both: Stripe redirects to checkout; manual returns instructions inline.
  // Unless the TEAM has already settled (an admin took payment before anyone
  // registered), in which case the captain is activated like a free registration.
  const showCaptainPaymentStep =
    isPerTeam && !isFreeAgent && captainTeamId !== null && effectivePriceCents > 0 && !teamAlreadyPaid

  // A free agent without a team is offered the team step first; payment is last
  // (card checkout leaves the flow, so nothing can come after it).
  const freeAgentTeamStep = isFreeAgent && !arrivedOnTeam
  const paymentStepNo = showAddOnsStep || freeAgentTeamStep ? 4 : 3
  // Session picker: shown before step 1 for fresh drop-in registrations with sessions available.
  // Skipped when a session was already chosen on the event page (preselectedSessionId).
  const showSessionPicker = isDropIn && dropInSessions.length > 0 && !initialRegistrationId && !preselectedSessionId
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(preselectedSessionId ?? null)
  const [step, setStep] = useState(initialStep)
  const [registrationId, setRegistrationId] = useState<string | null>(initialRegistrationId)
  const [completing, setCompleting] = useState(false)
  // Track the captain's newly-created team so we can redirect after waiver
  const [newCaptainTeamId, setNewCaptainTeamId] = useState<string | null>(captainTeamId)
  const [newCaptainTeamName, setNewCaptainTeamName] = useState<string | null>(captainTeamName)
  // For per-player events: team ID joined via team code in Step 1
  const [step1TeamId, setStep1TeamId] = useState<string | null>(null)
  // Merchandise selections from add-ons step
  const [merchSelections, setMerchSelections] = useState<MerchSelection[]>([])

  // Choose the right step labels for the progress bar
  const steps = freeAgentTeamStep
    ? FREE_AGENT_STEPS.filter((s) => s !== 'Payment' || showPaymentStep || showManualPaymentStep)
    : (showPaymentStep || showAddOnsStep)
    ? (showAddOnsStep ? PAYMENT_STEPS_WITH_MERCH : PAYMENT_STEPS)
    : showManualPaymentStep
      ? MANUAL_PAYMENT_STEPS
      : showCaptainPaymentStep
        ? CAPTAIN_PAYMENT_STEPS
        : isPerTeam && isCaptain
          ? CAPTAIN_STEPS
          : isPerTeam && isPlayer
            ? PLAYER_STEPS
            : PAYMENT_STEPS.filter((s) => s !== 'Payment')

  // No waiver to sign — none configured, or a current-year signature is reused
  // (drop-in) — so step 2 is skipped outright rather than shown as a
  // "nothing to sign, tap Continue" screen. Backs skip it too.
  const skipsWaiver = !!priorWaiverSignatureId || !waiver

  // Progress bar entries carry their internal step number, so leaving the
  // waiver out never shifts which segment is lit.
  const progress = steps
    .map((label, i) => ({ label, step: i + 1 }))
    .filter((p) => !(skipsWaiver && p.label === 'Waiver'))
  const progressIndex = Math.max(0, progress.findIndex((p) => p.step === step))
  // What step 1's button promises: the next real step, or completion.
  const afterDetails = progress.find((p) => p.step > 1)?.label ?? null

  function advanceStep(n: number) {
    setStep(n)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  // Activation can be refused ("Payment is required…") or fail on a dropped
  // connection. Both used to be ignored: the refusal still routed to success,
  // and a thrown error left "Completing registration…" up forever. Now the
  // reason shows and the step's button can be tapped again.
  const [completeError, setCompleteError] = useState<string | null>(null)
  async function activate(rid: string | null | undefined): Promise<boolean> {
    // An organizer already registered this free agent; they only came to pay.
    if (!rid || (isFreeAgent && alreadyActive)) return true
    setCompleteError(null)
    try {
      const res = await activateRegistration(rid)
      if (res?.error) { setCompleteError(res.error); setCompleting(false); return false }
      return true
    } catch {
      setCompleteError("Couldn't reach the server — check your connection and try again.")
      setCompleting(false)
      return false
    }
  }

  // A registration that already exists changes with the choice (a new one
  // carries it from step 1). Refused once they've started paying.
  const [savingRole, setSavingRole] = useState(false)
  const [roleError, setRoleError] = useState<string | null>(null)
  async function chooseRole(r: Role) {
    setRoleError(null)
    if (offersFreeAgent && registrationId) {
      setSavingRole(true)
      const res = await safeAction(chooseFreeAgent({ registrationId, on: r === 'free_agent' }))
      setSavingRole(false)
      if (res.error) { setRoleError(res.error); return }
    }
    setRole(r)
    setShowRoleSelect(false)
  }

  async function completeRegistration(regId: string | null) {
    setCompleting(true)
    if (!(await activate(regId))) return
    // If the player joined a team via code in Step 1, land on that team page
    if (step1TeamId) {
      router.push(`/teams/${step1TeamId}`)
    } else {
      router.push(`/register/${league.slug}/success`)
    }
  }

  async function afterWaiver(regIdParam?: string | null) {
    const rid = regIdParam ?? registrationId
    if (freeAgentTeamStep) {
      advanceStep(3)
    } else if (isFreeAgent && !showPaymentStep && !showManualPaymentStep) {
      await completeRegistration(rid) // plays free
    } else if (showAddOnsStep) {
      // go to add-ons step (step 3), then payment is step 4
      advanceStep(3)
    } else if (showPaymentStep) {
      advanceStep(3)
    } else if (showManualPaymentStep) {
      // Show the offline payment instructions before completing registration
      advanceStep(3)
    } else if (isPerTeam) {
      if (isPlayer && playerTeamId) {
        // Player already on a team via invite — activate and skip team-join.
        // Show "Completing registration…" during the round trip (taps repeated).
        setCompleting(true)
        if (!(await activate(rid))) return
        // If they arrived via an invite link, land on their team page
        if (initialTeamCode) {
          router.push(`/teams/${playerTeamId}`)
        } else {
          router.push(`/register/${league.slug}/success`)
        }
      } else if (isCaptain) {
        if (showCaptainPaymentStep) {
          // Admin-invited captain: team exists but fee hasn't been paid yet.
          // Route through the inline payment step — Stripe webhook activates
          // the registration after payment, same as per-player flow.
          advanceStep(3)
        } else {
          // New captain creating their own team (no pre-assigned team), or free league.
          // Activate now; team page handles team creation / any team-level payment.
          setCompleting(true)
          if (!(await activate(rid))) return
          setCompleting(false)
          advanceStep(3)
        }
      } else {
        // Player not yet on a team: go to team-join step first.
        // Registration is activated inside StepTeamJoin's onComplete, after they join.
        advanceStep(3)
      }
    } else {
      await completeRegistration(rid)
    }
  }

  // ── Session picker (step 0 for drop-in registrations with sessions) ─────────
  if (showSessionPicker && !selectedSessionId) {
    return (
      <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
        <div className="max-w-xl mx-auto px-4 py-8">
          <h1 className="text-2xl font-bold uppercase mb-2" style={{ fontFamily: 'var(--brand-heading-font)' }}>
            Drop-in — {league.name}
          </h1>
          <p className="text-sm text-gray-500 mb-6">Choose the session you&apos;re registering for.</p>

          {seasonPassHref && (
            <div className="mb-6">
              <Link
                href={seasonPassHref}
                className="block w-full text-center px-6 py-4 rounded-lg font-bold text-lg uppercase tracking-wide text-white transition-opacity hover:opacity-90 active:opacity-75"
                style={{ backgroundColor: 'var(--brand-primary)', fontFamily: 'var(--brand-heading-font)' }}
              >
                Get a Season Pass
              </Link>
              {seasonPassQuote && (
                <p className="text-center text-sm text-gray-500 mt-2">
                  {seasonPassQuote.prorated ? (
                    <>
                      <s>{formatDollars(seasonPassQuote.fullPriceCents)}</s>{' '}
                      <span className="font-semibold text-gray-900">{formatDollars(seasonPassQuote.priceCents)}</span>
                      {' — covers the remaining '}{seasonPassQuote.remainingSessions} of {seasonPassQuote.totalSessions} sessions
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-gray-900">{formatDollars(seasonPassQuote.fullPriceCents)}</span>
                      {seasonPassQuote.totalSessions > 0 && <>{' — covers all '}{seasonPassQuote.totalSessions} sessions</>}
                    </>
                  )}
                  {taxSuffix ? ` · ${taxSuffix}` : ''}
                </p>
              )}
              <div className="flex items-center gap-3 mt-5">
                <div className="flex-1 border-t border-gray-200" />
                <span className="text-xs uppercase tracking-wide text-gray-500">or drop in for one session</span>
                <div className="flex-1 border-t border-gray-200" />
              </div>
            </div>
          )}

          {/* Every session full: say so (and where to go) instead of a list of
              greyed-out cards with no explanation. */}
          {dropInSessions.length > 0 && dropInSessions.every((sess) => sess.capacity !== null && sess.registered_count >= sess.capacity) && (
            <div role="status" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-semibold">All upcoming sessions are full</p>
              <p className="mt-0.5 text-amber-800">Spots open up when players leave — check back, or contact the organizer.</p>
            </div>
          )}
          <div className="space-y-3">
            {dropInSessions.map(session => {
              const date = new Date(session.scheduled_at)
              const isFull = session.capacity !== null && session.registered_count >= session.capacity
              const spotsLeft = session.capacity !== null ? session.capacity - session.registered_count : null
              return (
                <button
                  key={session.id}
                  type="button"
                  disabled={isFull}
                  onClick={() => setSelectedSessionId(session.id)}
                  className={`w-full text-left bg-white border rounded-lg px-5 py-4 transition-colors ${
                    isFull
                      ? 'opacity-50 cursor-not-allowed border-gray-200'
                      : 'hover:border-gray-400 hover:shadow-sm border-gray-200'
                  }`}
                >
                  <p className="font-semibold text-gray-900">
                    {date.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: timezone })}
                  </p>
                  <p className="text-sm text-gray-500 mt-0.5">
                    {date.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: timezone })}
                    {spotsLeft !== null && (
                      <span className={`ml-2 ${spotsLeft <= 3 ? 'text-amber-700 font-medium' : ''}`}>
                        · {isFull ? 'Full' : `${spotsLeft} spot${spotsLeft !== 1 ? 's' : ''} left`}
                      </span>
                    )}
                  </p>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  // ── Role select screen (step 0 for per-team events) ───────────────────────
  if (showRoleSelect) {
    return (
      <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
        <div className="max-w-xl mx-auto px-4 py-8">
          <h1 className="text-2xl font-bold uppercase mb-6" style={{ fontFamily: 'var(--brand-heading-font)' }}>
            Register — {league.name}
          </h1>
          <Step0RoleSelect
            leagueName={league.name}
            priceCents={captainPriceCents}
            teamsAtCapacity={teamsAtCapacity}
            freeAgentPrice={offersFreeAgent
              ? (freePlay ? 'free' : `${formatDollars(freeAgentPriceCents)}${taxSuffix ? ` ${taxSuffix}` : ''}`)
              : null}
            hideCaptain={playerTeamId !== null}
            freeAgentOnly={freeAgentOnly}
            busy={savingRole}
            onSelect={chooseRole}
          />
          {roleError && (
            <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{roleError}</p>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <div className="max-w-xl mx-auto px-4 py-8">
        {/* Progress indicator */}
        <div className="mb-8">
          {/* Back names where it goes (role / session choice on step 1, else the previous step). */}
          {(() => {
            const prev = progress[progressIndex - 1]
            const back =
              step === 1 && isPerTeam ? { label: 'Choose role', go: () => { setShowRoleSelect(true); setStep(1) } }
              : step === 1 && showSessionPicker ? { label: 'Choose session', go: () => setSelectedSessionId(null) }
              : step > 1 && prev ? { label: prev.label, go: () => advanceStep(prev.step) }
              : null
            return back ? (
              <button
                type="button"
                onClick={back.go}
                className="press inline-flex items-center gap-1 min-h-11 -ml-1 pr-2 mb-1 text-sm font-medium text-gray-500 hover:text-gray-800"
              >
                <span aria-hidden="true">←</span> {back.label}
              </button>
            ) : null
          })()}
          <h1 className="text-2xl font-bold uppercase mb-4" style={{ fontFamily: 'var(--brand-heading-font)' }}>
            {isDropIn ? 'Drop-in — ' : 'Register — '}{league.name}
          </h1>
          {/* Role badge */}
          {isPerTeam && role && (
            <div className="mb-3">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-gray-100 text-gray-600">
                {isCaptain ? <><InlineIcon icon={Trophy} alone />Registering as captain</> : isFreeAgent ? <><InlineIcon icon={Handshake} alone />Registering as a free agent</> : <><InlineIcon icon={UserPlus} alone />Registering as player</>}
              </span>
            </div>
          )}
          {progress.length > 1 && (
            <>
              <p className="text-xs font-semibold text-gray-500 mb-2" aria-live="polite">
                Step {progressIndex + 1} of {progress.length} · <span className="text-gray-900">{progress[progressIndex]?.label}</span>
              </p>
              {/* One column per step: its bar fills from the left (250ms), its label sits under it. */}
              <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${progress.length}, minmax(0, 1fr))` }}>
                {progress.map((p, i) => {
                  const reached = i <= progressIndex
                  return (
                    <li key={p.label} aria-current={i === progressIndex ? 'step' : undefined}>
                      <div className="h-1.5 rounded-full bg-gray-200 overflow-hidden">
                        <div
                          className={`h-full bg-brand-primary origin-left transition-transform duration-[250ms] ease-snap ${reached ? 'scale-x-100' : 'scale-x-0'}`}
                        />
                      </div>
                      <p className={`mt-1.5 text-xs truncate ${reached ? 'text-brand-ink font-medium' : 'text-gray-500'}`}>{p.label}</p>
                    </li>
                  )
                })}
              </ol>
            </>
          )}
        </div>

        {playsFree && (
          <p className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
            <InlineIcon icon={Ticket} /><span className="font-semibold">You play free here.</span> No payment needed.
          </p>
        )}

        {/* Each step eases in as it arrives (fd-step-in) instead of swapping abruptly. */}
        <div key={step} className="fd-step-in">
        {/* Step 1 — Player details */}
        {step === 1 && (
          <Step1PlayerDetails
            org={org}
            profile={profile}
            playerDetails={playerDetails}
            league={league}
            userId={userId}
            positions={positions}
            registrationType={isDropIn ? 'drop_in' : 'season'}
            freeAgent={offersFreeAgent ? isFreeAgent : undefined}
            sessionId={selectedSessionId}
            showTeamCode={!isPerTeam && !isDropIn}
            initialTeamCode={!isPerTeam && !isDropIn ? initialTeamCode : null}
            waiverSignatureId={priorWaiverSignatureId}
            privacyAlreadyAccepted={privacyAlreadyAccepted}
            nextStepLabel={afterDetails}
            onComplete={(regId, teamId) => {
              setRegistrationId(regId)
              if (teamId) setStep1TeamId(teamId)
              // Already signed this year (drop-in) — the registration was created
              // with that signature linked, so skip the waiver step entirely.
              if (skipsWaiver) {
                afterWaiver(regId)
              } else {
                advanceStep(2)
              }
            }}
          />
        )}

        {/* Step 2 — Waiver */}
        {step === 2 && (
          <Step2Waiver
            org={org}
            waiver={waiver}
            userId={userId}
            leagueId={league.id}
            leagueName={league.name}
            registrationId={registrationId}
            playerName={profile?.full_name ?? ''}
            onComplete={async () => {
              afterWaiver()
            }}
            onSkip={afterWaiver}
          />
        )}

        {completing && (
          <div className="bg-white rounded-lg border p-8 text-center text-gray-500" role="status">
            Completing registration…
          </div>
        )}
        {completeError && !completing && (
          <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {completeError}
          </div>
        )}

        {/* Step 3 — Add-ons (merchandise), only when merch is configured */}
        {step === 3 && showAddOnsStep && !completing && (
          <StepAddons
            items={leagueMerch}
            onContinue={(sels) => {
              setMerchSelections(sels)
              // Nothing picked on a free event: step 4 (payment) has nothing to
              // show, so finish here — same as Skip — instead of a blank step.
              if (sels.length === 0 && !showPaymentStep) {
                completeRegistration(registrationId)
              } else {
                advanceStep(4)
              }
            }}
            onSkip={() => {
              setMerchSelections([])
              if (showPaymentStep) {
                advanceStep(4)
              } else {
                completeRegistration(registrationId)
              }
            }}
          />
        )}

        {/* Step 3 — Manual / offline payment instructions */}
        {step === paymentStepNo && showManualPaymentStep && !completing && (
          <div className="bg-white rounded-lg border p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Payment Required</h2>
              <p className="text-sm text-gray-500 mt-1">
                Your registration fee is{' '}
                <strong className="text-gray-800">
                  ${(effectivePriceCents / 100).toFixed(2)}
                </strong>
                . Payment is collected offline — please follow the instructions below.
              </p>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              {manualPaymentInstructions ? (
                <p className="text-sm text-gray-700 whitespace-pre-wrap">{manualPaymentInstructions}</p>
              ) : (
                <p className="text-sm text-gray-500 italic">
                  Please contact the organizer for payment instructions.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => completeRegistration(registrationId)}
              disabled={completing}
              className="w-full py-3 rounded-lg font-semibold text-white text-sm disabled:opacity-50 transition-opacity hover:opacity-90 active:opacity-75"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              Complete Registration →
            </button>
          </div>
        )}

        {/* Step 3 (no merch) or Step 4 (with merch) — Per-player payment */}
        {/* Also step 3 for admin-invited captains on per-team paid leagues */}
        {((step === paymentStepNo && showPaymentStep && !showAddOnsStep) || (step === 4 && showAddOnsStep && (showPaymentStep || merchSelections.length > 0)) || (step === 3 && showCaptainPaymentStep)) && !completing && (
          <Step3Payment
            taxSuffix={taxSuffix}
            org={org}
            league={league}
            userId={userId}
            registrationId={registrationId!}
            priceCents={effectivePriceCents}
            merchSelections={merchSelections}
            leagueMerch={leagueMerch}
            acceptedMethods={acceptedMethods}
            offlineInstructions={offlineInstructions}
            onComplete={() => completeRegistration(registrationId)}
            onPendingDone={() => router.push(`/register/${league.slug}/success`)}
            teamId={showCaptainPaymentStep ? newCaptainTeamId : null}
            paymentPlan={paymentPlan}
          />
        )}

        {/* Step 3 — Captain: create/name team (only when no inline payment step) */}
        {step === 3 && isPerTeam && isCaptain && !showCaptainPaymentStep && !completing && (
          <StepCaptainTeam
            leagueId={league.id}
            captainTeamId={newCaptainTeamId}
            captainTeamName={newCaptainTeamName}
            pastTeams={pastTeams}
          />
        )}

        {/* Step 3 — Player already on a team (accepted an invite before registering) */}
        {step === 3 && isPerTeam && isPlayer && playerTeamId && !completing && (
          <div className="bg-white rounded-lg border p-6 space-y-4 text-center">
            <div className="w-14 h-14 rounded-full bg-green-50 flex items-center justify-center mx-auto text-2xl"><InlineIcon icon={CircleCheck} alone className="text-green-600" /></div>
            <div>
              <h2 className="font-semibold text-lg">You&apos;re on the team!</h2>
              <p className="text-sm text-gray-500 mt-1">
                You&apos;re already on <strong>{playerTeamName}</strong>. Your registration is complete.
              </p>
            </div>
            <button
              type="button"
              onClick={() => router.push(`/register/${league.slug}/success`)}
              className="block w-full py-3 rounded-md font-semibold text-white text-center"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              Finish →
            </button>
          </div>
        )}

        {/* Step 3 — Player: team code or browse */}
        {step === 3 && isPerTeam && ((isPlayer && !playerTeamId) || freeAgentTeamStep) && !completing && (
          <StepTeamJoin
            teams={leagueTeams}
            initialTeamCode={initialTeamCode}
            freeAgent={isFreeAgent}
            onComplete={async (teamId?: string) => {
              if (freeAgentTeamStep) {
                if (showPaymentStep || showManualPaymentStep) advanceStep(4)
                else await completeRegistration(registrationId) // plays free
                return
              }
              // Activate registration now that the player has joined (or skipped) team selection
              setCompleting(true)
              if (!(await activate(registrationId))) return
              // If the player arrived via an invite link and we know the team, send them there
              if (teamId && initialTeamCode) {
                router.push(`/teams/${teamId}`)
              } else {
                router.push(`/register/${league.slug}/success`)
              }
            }}
          />
        )}
        </div>
      </div>
    </div>
  )
}
