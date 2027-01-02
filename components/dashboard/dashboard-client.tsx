'use client'

import { useState, useTransition } from 'react'
import { MedalCase, type MedalView } from '@/components/medals/medal-case'
import { EventAvatar } from '@/components/ui/event-avatar'
import { BioFlipCard } from '@/components/bios/bio-flip-card'
import { CardNudge } from '@/components/bios/card-nudge'
import { useRouter } from 'next/navigation'
import { ShowCardPrompt } from '@/components/bios/show-card-prompt'
import { ShareCardButton } from '@/components/bios/share-card-button'
import { CopyLinkButton } from '@/components/bios/copy-link-button'
import { MilestoneStrip } from '@/components/milestones/milestone-strip'
import { describeGaps, type CardGap } from '@/lib/player-card-gaps'
import { AlertsNudge } from '@/components/pwa/alerts-nudge'
import type { BioCardData } from '@/components/bios/player-bio-card'
import type { PlayerCareer } from '@/lib/career'
import Link from 'next/link'
import { CalendarDays, Clock, MapPin, Trophy, Shirt, Ticket, ShoppingBag, ClipboardList, Calendar, ChevronRight, BarChart3, Users, AlertCircle } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { upsertRsvp } from '@/actions/rsvp'
import { RsvpChoice } from '@/components/schedule/rsvp-choice'
import { streakLine, type AttendanceStreak } from '@/lib/attendance-streak'
import { BirthdayBanner } from '@/components/dashboard/birthday-banner'
import Image from 'next/image'
import { ExhibitionBadge } from '@/components/schedule/game-kind-badge'
import { toast } from 'sonner'
import { EmptyState } from '@/components/ui/empty-state'
import { readableTextOn } from '@/lib/contrast'
import { lastSeason } from '@/lib/season-start'

// ── Types ─────────────────────────────────────────────────────────────────────

/** The soonest upcoming team game across all the player's teams */
/** A game of the player's that was called off soon — shown above the hero. */
export type CallOffItem = {
  id: string
  scheduledAt: string
  status: 'cancelled' | 'postponed'
  reason: string | null
  opponentName: string
  leagueName: string
}

export type NextGameItem = {
  kind: 'game'
  teamId: string
  teamName: string
  teamColor: string | null
  teamLogoUrl: string | null
  // Game details
  id: string
  scheduledAt: string
  court: string | null
  weekNumber: number | null
  opponentName: string
  /** Null for an unseeded playoff slot (no team yet) — the name is then a placeholder. */
  opponentId: string | null
  opponentColor: string | null
  opponentLogoUrl: string | null
  isHome: boolean
  leagueName: string
  rsvpIn: number
  rsvpOut: number
  myRsvp: 'in' | 'out' | null
  /** Read-only playoff bracket game — no RSVP; shows a Playoff badge. */
  isPlayoff?: boolean
  playoffLabel?: string | null
  /** Played and scored but excluded from the standings. */
  isExhibition?: boolean
}

/** The soonest upcoming pickup / drop-in / session event */
export type NextSessionItem = {
  kind: 'session'
  id: string
  /** The event this session belongs to — one NextSessionItem per event. */
  leagueId: string
  scheduledAt: string
  leagueName: string
  leagueSlug: string
  leagueSport: string | null
  leagueLogoUrl: string | null
  eventType: string   // 'pickup' | 'drop_in' | 'league' etc.
  duration: number | null
  location: string | null
}

export type NextItem = NextGameItem | NextSessionItem | null

export type RecentResult = {
  gameId: string
  scheduledAt: string
  opponentName: string
  homeScore: number
  awayScore: number
  isHome: boolean
  outcome: 'W' | 'L' | 'T'
  /** Played and scored but excluded from the standings. */
  isExhibition?: boolean
}

/** Stats + recent results for a single team — drives the tabs section */
export type DashboardTeam = {
  teamId: string
  teamName: string
  teamColor: string | null
  teamLogoUrl: string | null
  role: string
  leagueId: string
  leagueName: string
  leagueSlug: string
  leagueSport: string | null
  record: {
    wins: number
    losses: number
    ties: number
    played: number
    points: number
    pointsLabel: string
    pointsHint: string
    standing: number | null
    totalTeams: number | null
  }
  recentResults: RecentResult[]
}

export type PendingAction = {
  type: 'waiver' | 'pending_registration' | 'pending_payment' | 'jersey'
  label: string
  sublabel: string
  href: string
  /** Offline payments: where to send it (event's, else org's instructions). */
  instructions?: string | null
  /** Offline payments with no instructions: the organizer's email, if set. */
  contactEmail?: string | null
}

/** An event the player is in that hasn't started and has nothing scheduled yet. */
export type SeasonStart = {
  name: string
  slug: string
  /** "Starts Friday, Jan 8", worded on the server. */
  line: string
}

interface Props {
  seasonStarts?: SeasonStart[]
  /** The org has the shop — otherwise the Shop tile would 404. */
  showShop?: boolean
  firstName: string
  /** Org name for the phone-alerts nudge copy. */
  orgName?: string
  timezone: string
  nextItem: NextItem
  /** Cancelled / postponed games in the next ~36h. */
  callOffs?: CallOffItem[]
  /** Events this player keeps score for (volunteer scorekeeper). */
  scorekeeping?: string[]
  /** Each active event's next session, soonest first. */
  nextSessions?: NextSessionItem[]
  /** Other games on the same day as the next game (RSVP-able, shown below the hero). */
  sameDayGames?: NextGameItem[]
  teams: DashboardTeam[]
  pendingActions: PendingAction[]
  logoUrl: string | null
  /** Trophy case: the player's medals, newest first. */
  medals?: MedalView[]
  /** My card (flip): bio front + career back. */
  myCardBio?: BioCardData | null
  myCareer?: PlayerCareer | null
  /** Milestones already celebrated, from the server (null = unavailable). */
  milestonesSeen?: string[] | null
  /** Shareable card page for the signed-in player. */
  myCardHref?: string | null
  /** The player has a player_bios row (else the card is only name + avatar). */
  hasCardBio?: boolean
  /** What the card is missing (lib/player-card-gaps); empty when complete or admin-hidden. */
  myCardGaps?: CardGap[]
  /** Card filled in but not shown on event screens: ask once (one tap). */
  askToShowCard?: boolean
  /** Weeks in a row played (lib/attendance-streak). */
  streak?: AttendanceStreak | null
  /** Weekday of the next game when it's later this week ("Friday", "tonight"). */
  streakNextDay?: string | null
  /** Today (org time) is the player's birthday. */
  birthdayToday?: boolean
  /** A recent game still open for kudos that the player hasn't given any for. */
  kudosPrompt?: { gameId: string; when: string; opponent: string } | null
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(iso: string, tz: string) {
  return new Date(iso).toLocaleDateString('en-CA', {
    weekday: 'long', month: 'short', day: 'numeric', timeZone: tz,
  })
}

function formatTime(iso: string, tz: string) {
  return new Date(iso).toLocaleTimeString('en-CA', {
    hour: 'numeric', minute: '2-digit', timeZone: tz,
  })
}

function formatShortDate(iso: string, tz: string) {
  // Org timezone: without it a 9pm game was dated the next day on the server
  // and the phone disagreed (React then re-renders the whole dashboard).
  return new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: tz })
}

function daysUntil(iso: string, tz: string): string {
  // Compare calendar days in the org timezone — not raw elapsed time, which
  // mislabels a game later *today* as "Tomorrow" (and shifts across timezones).
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz })  // → YYYY-MM-DD
  const toDays = (d: Date) => {
    const [y, m, day] = fmt.format(d).split('-').map(Number)
    return Math.floor(Date.UTC(y, m - 1, day) / 86_400_000)
  }
  const diff = toDays(new Date(iso)) - toDays(new Date())
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff < 0) return 'Past'
  return `In ${diff} day${diff !== 1 ? 's' : ''}`
}

// Both run on the server (UTC) and again on the phone. Pinned to the org's
// timezone so the two agree — a mismatch makes React throw away the server
// HTML and re-render the whole dashboard on the phone.
// A game whose start time has passed (kept as the hero until it's scored).
function hasStarted(iso: string): boolean {
  return Date.parse(iso) <= Date.now()
}

function greeting(timeZone: string): string {
  const h = Number(new Intl.DateTimeFormat('en-CA', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(new Date()))
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

function todayLabel(timeZone: string): string {
  return new Date().toLocaleDateString('en-CA', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone,
  })
}

function formatEventType(et: string): string {
  return et.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return s[(v - 20) % 10] ?? s[v] ?? s[0]
}

// ── TeamCircle ────────────────────────────────────────────────────────────────

function TeamCircle({
  name, color, logoUrl, size = 56,
}: { name: string; color: string | null; logoUrl: string | null; size?: number }) {
  const initials = name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
  const bg = color ?? '#6b7280'
  return (
    <div
      className="rounded-full flex items-center justify-center text-white font-bold shrink-0 select-none overflow-hidden"
      style={{ width: size, height: size, backgroundColor: bg, fontSize: size * 0.3 }}
    >
      {logoUrl ? (
        <Image src={logoUrl} alt="" width={size} height={size} className="w-full h-full object-cover" />
      ) : initials}
    </div>
  )
}

// ── GameHero ─────────────────────────────────────────────────────────────────

/**
 * Wraps an opponent's crest + name in a link to their season stats. Falls back
 * to a plain wrapper when there is no team yet (an unseeded playoff slot), so
 * the layout is identical either way.
 */
function TeamLink({
  teamId, className, children,
}: {
  teamId: string | null
  className?: string
  children: React.ReactNode
}) {
  if (!teamId) return <div className={className}>{children}</div>
  return (
    <Link href={`/teams/${teamId}/stats`} className={`${className ?? ''} rounded-lg hover:opacity-80 transition-opacity`} title="Season stats">
      {children}
    </Link>
  )
}

function GameHero({
  item, timezone, rsvpIn, rsvpOut, myRsvp, onRsvp,
}: {
  item: NextGameItem
  timezone: string
  rsvpIn: number
  rsvpOut: number
  myRsvp: 'in' | 'out' | null
  onRsvp: (status: 'in' | 'out') => void
}) {
  return (
    <div className="bg-white rounded-2xl border overflow-hidden shadow-sm">
      {/* Dark header */}
      <div className="flex items-center justify-between px-5 py-2.5" style={{ backgroundColor: 'var(--brand-secondary)' }}>
        <span className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold uppercase tracking-widest text-white/75 truncate">
            {item.isPlayoff
              ? <><InlineIcon icon={Trophy} />{[item.leagueName, item.playoffLabel].filter(Boolean).join(' · ')}</>
              : item.weekNumber ? `Week ${item.weekNumber} · ${item.leagueName}` : item.leagueName}
          </span>
          <ExhibitionBadge isExhibition={item.isExhibition} className="shrink-0" />
        </span>
        <span suppressHydrationWarning className="text-xs font-semibold px-2.5 py-0.5 rounded-full text-emerald-400 bg-emerald-400/10 border border-emerald-400/20">
          {hasStarted(item.scheduledAt) ? 'Now' : daysUntil(item.scheduledAt, timezone)}
        </span>
      </div>

      {/* Matchup */}
      <div className="px-6 pt-6 pb-4">
        <div className="flex items-center justify-center gap-4">
          {/* My team */}
          <div className="flex-1 flex flex-col items-center gap-2 text-center max-w-[160px]">
            <TeamCircle name={item.teamName} color={item.teamColor} logoUrl={item.teamLogoUrl} size={64} />
            <div>
              <p className="font-bold text-gray-900 text-sm leading-tight">{item.teamName}</p>
              <span
                className="inline-block mt-1 text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full"
                style={{ backgroundColor: 'color-mix(in srgb, var(--brand-primary) 15%, transparent)', color: 'var(--brand-primary-ink, var(--brand-primary))' }}
              >
                You
              </span>
            </div>
          </div>

          <span className="text-lg font-bold text-gray-200 shrink-0 w-8 text-center">vs</span>

          {/* Opponent — tap through to their season stats (nothing to show for
              an unseeded playoff slot, so that stays plain text) */}
          <TeamLink
            teamId={item.opponentId}
            className="flex-1 flex flex-col items-center gap-2 text-center max-w-[160px]"
          >
            <TeamCircle
              name={item.opponentName}
              color={item.opponentColor}
              logoUrl={item.opponentLogoUrl}
              size={64}
            />
            <div>
              <p className="font-bold text-gray-900 text-sm leading-tight">{item.opponentName}</p>
              <p className="text-xs text-gray-500 mt-0.5">{item.leagueName}</p>
            </div>
          </TeamLink>
        </div>

        {/* Game meta */}
        <div className="flex items-center justify-center gap-4 mt-5 pt-4 border-t border-gray-100 flex-wrap">
          <div className="flex items-center gap-1.5 text-sm text-gray-600">
            <CalendarDays className="w-4 h-4 text-gray-400 shrink-0" />
            <span className="font-semibold text-gray-900">{formatDate(item.scheduledAt, timezone)}</span>
          </div>
          <div className="flex items-center gap-1.5 text-sm text-gray-600">
            <Clock className="w-4 h-4 text-gray-400 shrink-0" />
            <span className="font-semibold text-gray-900">{formatTime(item.scheduledAt, timezone)}</span>
          </div>
          {item.court && (
            <div className="flex items-center gap-1.5 text-sm text-gray-600">
              <MapPin className="w-4 h-4 text-gray-400 shrink-0" />
              <span>{item.court}</span>
            </div>
          )}
        </div>
        {/* The game page: score entry for captains, who's coming, head-to-head. */}
        {!item.isPlayoff && (
          <div className="mt-3 text-center">
            <Link href={`/games/${item.id}`} prefetch={false} className="inline-flex items-center min-h-10 px-3 text-sm font-semibold text-brand-ink">
              Game details →
            </Link>
          </div>
        )}
      </div>

      {/* RSVP footer — playoff matches too (their RSVPs: migration 212) */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-3 bg-gray-50 border-t border-gray-100">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-gray-500">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            {rsvpIn} in
          </div>
          <div className="flex items-center gap-1.5 text-xs text-gray-500">
            <span className="w-2 h-2 rounded-full bg-red-400 shrink-0" />
            {rsvpOut} out
          </div>
        </div>
        <RsvpChoice value={myRsvp} onChange={onRsvp} size="md" />
      </div>
    </div>
  )
}

// ── StreakLine ─────────────────────────────────────────────────────────────
// "You've played 8 weeks in a row 🔥 Keep it going: you in for Friday?" — the
// question is answered by the RSVP buttons on the next-game card right below.
function StreakLine({ text }: { text: string }) {
  return (
    <p className="mt-2 inline-flex items-center rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-sm font-medium text-orange-900">
      {text}
    </p>
  )
}

// ── KudosPromptLine ──────────────────────────────────────────────────────────
// "👏 Give kudos from last night's game vs Net Results →" — shown until the
// player gives one for that game, or the 3-day kudos window closes.
function KudosPromptLine({ prompt }: { prompt: { gameId: string; when: string; opponent: string } }) {
  return (
    <p className="mt-2">
      <Link
        href={`/games/${prompt.gameId}#kudos`}
        className="press inline-flex items-center min-h-10 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-sm font-medium text-sky-900 hover:bg-sky-100"
      >
        👏 Give kudos from {prompt.when} vs {prompt.opponent} →
      </Link>
    </p>
  )
}

// ── SameDayGameRow ────────────────────────────────────────────────────────────
// A compact RSVP row for a game later the same day. Controlled by the parent so
// the hero can cascade its status to every same-day game at once.

function SameDayGameRow({
  item, timezone, myRsvp, rsvpIn, rsvpOut, onRsvp,
}: {
  item: NextGameItem
  timezone: string
  myRsvp: 'in' | 'out' | null
  rsvpIn: number
  rsvpOut: number
  onRsvp: (status: 'in' | 'out') => void
}) {
  return (
    <div className="bg-white rounded-xl border px-4 py-2.5 flex items-center gap-3">
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        {/* Crest and name both tap through to the opponent's season stats. */}
        <TeamLink teamId={item.opponentId} className="shrink-0">
          <TeamCircle name={item.opponentName} color={item.opponentColor} logoUrl={item.opponentLogoUrl} size={32} />
        </TeamLink>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900 truncate">
            vs{' '}
            {item.opponentId ? (
              <Link href={`/teams/${item.opponentId}/stats`} className="hover:underline" title="Season stats">
                {item.opponentName}
              </Link>
            ) : item.opponentName}
          </p>
          <p className="text-xs text-gray-500">
            {formatTime(item.scheduledAt, timezone)}{item.court ? ` · ${item.court}` : ''}
            {item.isExhibition && <ExhibitionBadge isExhibition className="ml-1.5 align-middle" />}
            {item.isPlayoff && item.playoffLabel && <><span className="text-gray-300"> · </span>{item.playoffLabel}</>}
            <span className="text-gray-300"> · </span>
            <span className="text-emerald-700">{rsvpIn} in</span>
            <span className="text-gray-300"> / </span>
            <span className="text-red-400">{rsvpOut} out</span>
          </p>
        </div>
      </div>
      <div className="shrink-0">
        <RsvpChoice value={myRsvp} onChange={onRsvp} />
      </div>
    </div>
  )
}

// ── SessionHero ───────────────────────────────────────────────────────────────

function SessionHero({ item, timezone }: { item: NextSessionItem; timezone: string }) {
  return (
    <Link href={`/events/${item.leagueSlug}`} className="block bg-white rounded-2xl border overflow-hidden shadow-sm hover:shadow-md transition-shadow">
      {/* Dark header */}
      <div className="flex items-center justify-between px-5 py-2.5" style={{ backgroundColor: 'var(--brand-secondary)' }}>
        <span className="text-xs font-bold uppercase tracking-widest text-white/75">
          {formatEventType(item.eventType)}
        </span>
        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full text-emerald-400 bg-emerald-400/10 border border-emerald-400/20">
          {daysUntil(item.scheduledAt, timezone)}
        </span>
      </div>

      <div className="px-6 pt-6 pb-5">
        {/* Event name */}
        <div className="flex flex-col items-center gap-3 text-center mb-5">
          {item.leagueLogoUrl ? (
            <EventAvatar
              logoUrl={item.leagueLogoUrl}
              name={item.leagueName}
              sport={item.leagueSport}
              size="lg"
              className="border border-gray-100"
            />
          ) : (
            <div
              className="w-16 h-16 rounded-2xl flex items-center justify-center"
              style={{ backgroundColor: 'color-mix(in srgb, var(--brand-primary) 12%, transparent)' }}
            >
              <CalendarDays className="w-8 h-8" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }} />
            </div>
          )}
          <div>
            <p className="font-bold text-gray-900 text-lg leading-tight">{item.leagueName}</p>
            {item.leagueSport && (
              <p className="text-sm text-gray-500 mt-0.5">
                {item.leagueSport.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
              </p>
            )}
          </div>
        </div>

        {/* Session meta */}
        <div className="flex items-center justify-center gap-4 pt-4 border-t border-gray-100 flex-wrap">
          <div className="flex items-center gap-1.5 text-sm text-gray-600">
            <CalendarDays className="w-4 h-4 text-gray-400 shrink-0" />
            <span className="font-semibold text-gray-900">{formatDate(item.scheduledAt, timezone)}</span>
          </div>
          <div className="flex items-center gap-1.5 text-sm text-gray-600">
            <Clock className="w-4 h-4 text-gray-400 shrink-0" />
            <span className="font-semibold text-gray-900">{formatTime(item.scheduledAt, timezone)}</span>
          </div>
          {item.location && (
            <div className="flex items-center gap-1.5 text-sm text-gray-600">
              <MapPin className="w-4 h-4 text-gray-400 shrink-0" />
              <span>{item.location}</span>
            </div>
          )}
          {item.duration && (
            <div className="flex items-center gap-1.5 text-sm text-gray-500">
              <Clock className="w-3.5 h-3.5 text-gray-300 shrink-0" />
              <span>{item.duration} min</span>
            </div>
          )}
        </div>
      </div>

      <div className="px-5 py-3 bg-gray-50 border-t border-gray-100 flex items-center justify-end">
        <span className="text-xs font-semibold flex items-center gap-1" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
          View event details <ChevronRight className="w-3.5 h-3.5" />
        </span>
      </div>
    </Link>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

/** The dashboard's "My card" strip: the flip card with Edit / Copy link
 *  and a Share card button (the card as a picture, straight to the share sheet), or — when the player has no bio yet — a setup prompt naming what
 *  to add. An incomplete card gets one line saying what's missing. Both can
 *  be waved off ("Not now", 60 days on this device). */
function MyCardSection({ myCardBio, myCareer, myCardHref, hasCardBio, myCardGaps, askToShowCard }: {
  myCardBio: Props['myCardBio']
  myCareer: Props['myCareer']
  myCardHref: Props['myCardHref']
  hasCardBio: boolean
  myCardGaps: CardGap[]
  askToShowCard: boolean
}) {
  const router = useRouter()
  if (!myCardBio) return null
  if (!hasCardBio) {
    return (
      <CardNudge storageKey="fd-card-setup-dismissed" className="max-w-md rounded-xl border-2 border-dashed border-gray-300 bg-white/60 px-5 py-4">
        <Link href="/profile?tab=card" className="block">
          <p className="text-sm font-semibold text-gray-700">Set up your player card →</p>
          <p className="mt-1 text-xs text-gray-500">
            Add {describeGaps(myCardGaps) || 'your number and position'}. It takes about 30 seconds, and teammates see it when they tap your name.
          </p>
        </Link>
      </CardNudge>
    )
  }
  return (
    <div className="max-w-md">
      <div className="mb-2 flex items-baseline justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">My card</p>
        <span className="flex items-center gap-3">
          <Link href="/profile?tab=card" className="inline-flex items-center min-h-10 -my-3 text-xs font-medium text-gray-600 hover:text-gray-800">
            Edit →
          </Link>
          {/* The card is right here, so no "View": the link is for sending. */}
          {myCardHref && <CopyLinkButton href={myCardHref} variant="text" />}
        </span>
      </div>
      {myCardGaps.length > 0 && (
        <CardNudge storageKey="fd-card-finish-dismissed" className="mb-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5">
          <Link href="/profile?tab=card" className="inline-flex items-center min-h-8 text-xs font-medium text-amber-900 hover:underline">
            Your card is missing {describeGaps(myCardGaps)}. Finish it →
          </Link>
        </CardNudge>
      )}
      {/* One prompt at a time: finish the card first, then offer to show it. */}
      {myCardGaps.length === 0 && askToShowCard && (
        <ShowCardPrompt className="mb-2" onShown={() => router.refresh()} />
      )}
      <BioFlipCard bio={myCardBio} career={myCareer ?? null} />
      {/* Straight to the share sheet — no trip to the card page first. */}
      {myCardHref && <ShareCardButton cardHref={myCardHref} name={myCardBio.name} className="mt-3" />}
    </div>
  )
}

export function DashboardClient({ firstName, orgName = 'this site', timezone, nextItem, seasonStarts = [], callOffs = [], scorekeeping = [], nextSessions = [], sameDayGames = [], teams, pendingActions, medals = [], myCardBio = null, myCareer = null, milestonesSeen = null, myCardHref = null, hasCardBio = false, myCardGaps = [], askToShowCard = false, showShop = false, streak = null, streakNextDay = null, birthdayToday = false, kudosPrompt = null }: Props) {
  // The medal celebration nudges a photo onto the card the medal now sits on.
  const milestoneStrip = myCareer?.milestoneStats
    ? <MilestoneStrip stats={myCareer.milestoneStats} orgName={orgName} storageKey={`fd-milestones-seen:${orgName}`} serverSeen={milestonesSeen} />
    : null
  const medalCardNudge = myCardGaps.includes('photo')
    ? { text: "It's on your player card now. Add a photo?", href: '/profile?tab=card' }
    : null
  const [activeIdx, setActiveIdx] = useState(0)
  // Which event's next session is showing. Defaults to the soonest (index 0);
  // clamped so a refresh that drops an event can't leave it pointing past the end.
  const [sessionIdx, setSessionIdx] = useState(0)
  const selectedSessionIdx = Math.min(sessionIdx, Math.max(0, nextSessions.length - 1))
  const selectedSession = nextSessions[selectedSessionIdx] ?? null

  // RSVP state — only relevant when nextItem is a game
  const initialRsvp = nextItem?.kind === 'game' ? nextItem.myRsvp : null
  const initialIn   = nextItem?.kind === 'game' ? nextItem.rsvpIn  : 0
  const initialOut  = nextItem?.kind === 'game' ? nextItem.rsvpOut : 0
  const [myRsvp, setMyRsvp] = useState<'in' | 'out' | null>(initialRsvp)
  const [rsvpIn,  setRsvpIn]  = useState(initialIn)
  const [rsvpOut, setRsvpOut] = useState(initialOut)
  const streakText = streak
    ? streakLine(streak, { nextDay: streakNextDay, rsvpIn: myRsvp === 'in' })
    : null
  const [, startTransition] = useTransition()

  // Controlled RSVP state for the same-day games (so the hero can cascade to them).
  type RsvpState = { myRsvp: 'in' | 'out' | null; in: number; out: number }
  const [sameDayRsvp, setSameDayRsvp] = useState<Record<string, RsvpState>>(
    () => Object.fromEntries(sameDayGames.map((g) => [g.id, { myRsvp: g.myRsvp, in: g.rsvpIn, out: g.rsvpOut }]))
  )

  const team = teams[activeIdx] ?? null
  // Before the first game every box would read 0: show last season instead,
  // and bring the medals and card up.
  const beforeFirstGame = !!team && team.record.played === 0 && team.recentResults.length === 0
  const last = beforeFirstGame ? lastSeason(myCareer?.seasons ?? [], teams.map((t) => t.leagueId)) : null

  function transitionRsvp(s: RsvpState, status: 'in' | 'out'): RsvpState {
    const prev = s.myRsvp
    return {
      myRsvp: status,
      in:  status === 'in'  ? s.in + 1  : prev === 'in'  ? Math.max(0, s.in - 1)  : s.in,
      out: status === 'out' ? s.out + 1 : prev === 'out' ? Math.max(0, s.out - 1) : s.out,
    }
  }

  function handleRsvp(gameId: string, teamId: string, status: 'in' | 'out') {
    if (myRsvp === status) return
    const prev = myRsvp
    // Optimistic update
    setMyRsvp(status)
    setRsvpIn((n)  => status === 'in'  ? n + 1 : prev === 'in'  ? Math.max(0, n - 1) : n)
    setRsvpOut((n) => status === 'out' ? n + 1 : prev === 'out' ? Math.max(0, n - 1) : n)
    startTransition(async () => {
      const result = await upsertRsvp(gameId, teamId, status)
      if (result.error) {
        toast.error("Couldn't save your RSVP. Check your connection and try again.", { id: 'rsvp-error' })
        setMyRsvp(prev)
        setRsvpIn((n)  => status === 'in'  ? Math.max(0, n - 1) : prev === 'in'  ? n + 1 : n)
        setRsvpOut((n) => status === 'out' ? Math.max(0, n - 1) : prev === 'out' ? n + 1 : n)
      }
    })
  }

  // Set RSVP for one same-day game (optimistic + persist, revert on error).
  function rsvpSameDayGame(game: NextGameItem, status: 'in' | 'out') {
    const cur = sameDayRsvp[game.id] ?? { myRsvp: game.myRsvp, in: game.rsvpIn, out: game.rsvpOut }
    if (cur.myRsvp === status) return
    setSameDayRsvp((s) => ({ ...s, [game.id]: transitionRsvp(cur, status) }))
    startTransition(async () => {
      const res = await upsertRsvp(game.id, game.teamId, status)
      if (res.error) {
        setSameDayRsvp((s) => ({ ...s, [game.id]: cur }))
        // Same id as the hero's error, so a cascade failure shows one toast.
        toast.error("Couldn't save your RSVP. Check your connection and try again.", { id: 'rsvp-error' })
      }
    })
  }

  // Hero RSVP — also cascades the same status to every game later that day.
  function handleHeroRsvp(status: 'in' | 'out') {
    if (!nextItem || nextItem.kind !== 'game') return
    handleRsvp(nextItem.id, nextItem.teamId, status)
    for (const g of sameDayGames) rsvpSameDayGame(g, status)
  }

  // ── Empty state (no active teams AND no upcoming sessions) ────────────────
  // "Nothing scheduled" describes the SCHEDULE, not the player: the greeting,
  // trophy case, and card stay — the off-season is when the career is the
  // whole dashboard.
  // Off-season only when there is genuinely nothing coming up. Sessions now
  // travel separately from nextItem (which carries games only), so a drop-in
  // player with no team must still get the normal dashboard.
  // Volunteer scorekeepers often have no team of their own, so this shows on
  // the off-season dashboard too (it used to be drawn only further down).
  const scorekeepingCard = scorekeeping.length > 0 ? (
        <Link href="/scorekeeping"
          className="press flex items-center gap-3 rounded-xl border bg-white px-4 py-3.5 hover:bg-gray-50">
          <ClipboardList className="w-5 h-5 text-gray-500 shrink-0" aria-hidden />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-gray-900">Scorekeeping</p>
            <p className="text-xs text-gray-500 mt-0.5 truncate">{scorekeeping.join(' · ')}</p>
          </div>
          <span className="text-xs font-bold text-brand-ink shrink-0 flex items-center gap-0.5">
            Enter scores <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </Link>
  ) : null

  // Side by side on a computer, stacked on a phone.
  const hasAwards = medals.length > 0 || !!milestoneStrip
  const careerSection = (
    <section className={hasAwards ? 'grid gap-6 md:grid-cols-2 [&>*]:min-w-0' : undefined}>
      {hasAwards && (
        <div>
          {medals.length > 0 && <MedalCase medals={medals} isOwner title="Your trophy case" cardNudge={medalCardNudge} />}
          {milestoneStrip}
        </div>
      )}
      <MyCardSection myCardBio={myCardBio} myCareer={myCareer} myCardHref={myCardHref} hasCardBio={hasCardBio} myCardGaps={myCardGaps} askToShowCard={askToShowCard} />
    </section>
  )
  const seasonStartCards = seasonStarts.length > 0 ? (
    <section>
      <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500 mb-3">Coming up</h2>
      <div className="space-y-2">
        {seasonStarts.map((ev) => (
          <Link key={ev.slug} href={`/events/${ev.slug}`} className="press flex items-center gap-4 rounded-xl border bg-white px-5 py-4 hover:bg-gray-50">
            <CalendarDays className="w-6 h-6 shrink-0 text-gray-400" aria-hidden />
            <div className="flex-1 min-w-0">
              <p className="text-lg font-bold leading-snug text-gray-900">{ev.line}</p>
              <p className="text-sm text-gray-700">{ev.name}</p>
              <p className="text-sm text-gray-500 mt-1">Your schedule will show here once it&rsquo;s posted.</p>
            </div>
            <ChevronRight className="w-4 h-4 shrink-0 text-gray-400" aria-hidden />
          </Link>
        ))}
      </div>
    </section>
  ) : null

  if (teams.length === 0 && !nextItem && nextSessions.length === 0) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-gray-500 mb-1" suppressHydrationWarning>{todayLabel(timezone)}</p>
          <h1 className="text-2xl font-bold tracking-tight" style={{ fontFamily: 'var(--brand-heading-font)' }}>
            <span suppressHydrationWarning>{greeting(timezone)}</span>, {firstName}
          </h1>
          {streakText && <StreakLine text={streakText} />}
        {birthdayToday && <BirthdayBanner firstName={firstName} orgName={orgName} storageKey={`fd-birthday:${orgName}`} />}
        {kudosPrompt && <KudosPromptLine prompt={kudosPrompt} />}
        </div>

        {seasonStartCards}

        {careerSection}

        {scorekeepingCard}

        {!seasonStartCards && (
        <div className="rounded-xl border bg-white px-6 py-12 text-center">
          <div className="w-16 h-16 rounded-2xl mx-auto mb-4 flex items-center justify-center bg-gray-100">
            <Trophy className="w-8 h-8 text-gray-400" />
          </div>
          <h2 className="text-xl font-bold text-gray-800 mb-2">Nothing on your schedule yet</h2>
          <p className="text-gray-500 text-sm mb-6">Register for an event to get started.</p>
          <Link
            href="/events"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            Browse Events
            <ChevronRight className="w-4 h-4" />
          </Link>
        </div>
        )}
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-8">

      {/* ── Greeting ── */}
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-gray-500 mb-1" suppressHydrationWarning>{todayLabel(timezone)}</p>
        <h1 className="text-2xl font-bold tracking-tight" style={{ fontFamily: 'var(--brand-heading-font)' }}>
          <span suppressHydrationWarning>{greeting(timezone)}</span>, {firstName}
        </h1>
        {streakText && <StreakLine text={streakText} />}
        {birthdayToday && <BirthdayBanner firstName={firstName} orgName={orgName} storageKey={`fd-birthday:${orgName}`} />}
        {kudosPrompt && <KudosPromptLine prompt={kudosPrompt} />}
      </div>

      {/* Order = what a player needs first: to-dos, then the next game/session
          (RSVP above the fold on a phone), then stats; the trophy case and card
          follow — they're the career, not this week. */}

      {/* ── Action banners ── */}
      {pendingActions.map((action) => (
        <div key={`${action.type}:${action.href}`} className="bg-amber-50 border border-amber-200 rounded-xl overflow-hidden">
        <Link
          href={action.href}
          className="flex items-center gap-3 px-4 py-3.5 hover:bg-amber-100 transition-colors"
        >
          {action.type === 'jersey' ? <Shirt className="w-5 h-5 text-amber-500 shrink-0" />
            : action.type === 'pending_payment'
            ? <AlertCircle className="w-5 h-5 text-amber-500 shrink-0" />
            : <ClipboardList className="w-5 h-5 text-amber-500 shrink-0" />
          }
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-amber-900">{action.label}</p>
            <p className="text-xs text-amber-700 mt-0.5">{action.sublabel}</p>
          </div>
          <span className="text-xs font-bold text-amber-700 shrink-0 flex items-center gap-0.5">
            {action.type === 'pending_payment' || action.type === 'jersey' ? 'View' : 'Complete'} <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </Link>
        {/* Outside the link so an e-transfer address can be selected and copied. */}
        {action.type === 'pending_payment' && (
          <div className="border-t border-amber-200 px-4 py-3 text-xs text-amber-800">
            <p className="font-semibold text-amber-900">How to pay</p>
            {action.instructions ? (
              <p className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere] select-text">{action.instructions}</p>
            ) : action.contactEmail ? (
              <p className="mt-0.5 [overflow-wrap:anywhere]">
                Contact {orgName} at{' '}
                <a href={`mailto:${action.contactEmail}`} className="font-semibold underline">{action.contactEmail}</a>{' '}
                for where to send it.
              </p>
            ) : (
              <p className="mt-0.5">Contact the organizer for where to send it.</p>
            )}
          </div>
        )}
        </div>
      ))}

      {/* ── Scorekeeping: the volunteer's way into the day's games ── */}
      {scorekeepingCard}

      {/* ── Called off: announced, not silently replaced by next week ── */}
      {callOffs.map((c) => (
        <Link key={c.id} href={`/games/${c.id}`} prefetch={false}
          className={`press block rounded-xl border px-4 py-3 ${c.status === 'cancelled' ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'}`}>
          <p className={`text-sm font-semibold ${c.status === 'cancelled' ? 'text-red-800' : 'text-amber-900'}`}>
            {c.status === 'cancelled' ? 'Cancelled' : 'Postponed'} · {formatDate(c.scheduledAt, timezone)} {formatTime(c.scheduledAt, timezone)} vs {c.opponentName}
          </p>
          <p className={`text-xs mt-0.5 ${c.status === 'cancelled' ? 'text-red-700' : 'text-amber-800'}`}>
            {c.reason ? c.reason : c.leagueName}
          </p>
        </Link>
      ))}

      {/* ── Next game ── */}
      {nextItem?.kind === 'game' && (
        <section>
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500">Next Game</h2>
            <Link href="/schedule" className="inline-flex items-center min-h-10 -my-3 text-xs font-semibold" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
              Full schedule →
            </Link>
          </div>
          <GameHero
            item={nextItem}
            timezone={timezone}
            rsvpIn={rsvpIn}
            rsvpOut={rsvpOut}
            myRsvp={myRsvp}
            onRsvp={handleHeroRsvp}
          />
          {sameDayGames.length > 0 && (
            <div className="mt-3 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-gray-500 px-1">
                Later that day <span className="text-gray-500 normal-case font-medium tracking-normal">· your RSVP above applies to these too</span>
              </p>
              {sameDayGames.map((g) => {
                const st = sameDayRsvp[g.id] ?? { myRsvp: g.myRsvp, in: g.rsvpIn, out: g.rsvpOut }
                return (
                  <SameDayGameRow
                    key={g.id}
                    item={g}
                    timezone={timezone}
                    myRsvp={st.myRsvp}
                    rsvpIn={st.in}
                    rsvpOut={st.out}
                    onRsvp={(status) => rsvpSameDayGame(g, status)}
                  />
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* ── Next session, one per event ──────────────────────────────────────
          Its own section rather than competing with games for one hero: a
          player on a team league who also plays drop-ins would otherwise rarely
          see a session, because the game is usually sooner. */}
      {selectedSession && (
        <section>
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500">Next Session</h2>
            {nextItem?.kind !== 'game' && (
              <Link href="/schedule" className="inline-flex items-center min-h-10 -my-3 text-xs font-semibold" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
                Full schedule →
              </Link>
            )}
          </div>

          {/* One pill per event, same look as the team tabs below. Hidden when
              there is only one event. Toggle buttons with aria-pressed rather
              than a tablist, so they need no extra keyboard wiring. */}
          {nextSessions.length > 1 && (
            <div role="group" aria-label="Your events" className="flex gap-1.5 flex-wrap mb-3">
              {nextSessions.map((sess, i) => {
                const on = i === selectedSessionIdx
                return (
                  <button
                    key={sess.leagueId || sess.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSessionIdx(i)}
                    className={`press max-w-full min-h-10 px-3.5 rounded-full text-sm font-semibold ${
                      on
                        ? 'text-white shadow-sm'
                        : 'bg-white border text-gray-500 hover:text-gray-700 hover:border-gray-300'
                    }`}
                    style={on ? { backgroundColor: 'var(--brand-primary)' } : undefined}
                  >
                    <span className="block truncate max-w-[14rem]">{sess.leagueName}</span>
                  </button>
                )
              })}
            </div>
          )}

          <SessionHero item={selectedSession} timezone={timezone} />
        </section>
      )}

      {seasonStartCards}

      {/* ── Phone alerts nudge (mobile, from 2nd visit; install → enable push) ── */}
      <AlertsNudge orgName={orgName} />

      {/* ── Nothing coming up ── */}
      {nextItem?.kind !== 'game' && !selectedSession && !seasonStartCards && (
        <section>
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500">Next Game</h2>
            <Link href="/schedule" className="inline-flex items-center min-h-10 -my-3 text-xs font-semibold" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
              Full schedule →
            </Link>
          </div>
            <EmptyState
              icon={Calendar}
              title="No upcoming games or sessions"
              hint="Your schedule appears here as soon as games are set — or find something new to play."
              action={{ href: '/events', label: 'Browse events' }}
            />
        </section>
      )}

      {beforeFirstGame && careerSection}

      {/* ── Team tabs (only when multiple active teams) ── */}
      {teams.length > 1 && (
        <div className="flex gap-1.5 flex-wrap">
          {teams.map((t, i) => (
            <button
              key={t.teamId}
              onClick={() => setActiveIdx(i)}
              aria-pressed={i === activeIdx}
              className={`press flex items-center gap-2 min-h-10 px-3.5 rounded-full text-sm font-semibold ${
                i === activeIdx
                  ? 'shadow-sm'
                  : 'bg-white border text-gray-600 hover:text-gray-800 hover:border-gray-300'
              }`}
              // Text colour follows the team colour: white on a yellow or
              // white team was unreadable.
              style={i === activeIdx
                ? (t.teamColor
                  ? { backgroundColor: t.teamColor, color: readableTextOn(t.teamColor) }
                  : { backgroundColor: 'var(--brand-primary)', color: 'var(--brand-on-primary)' })
                : undefined}
            >
              <TeamCircle name={t.teamName} color={t.teamColor} logoUrl={t.teamLogoUrl} size={20} />
              {t.teamName}
            </button>
          ))}
        </div>
      )}

      {/* ── Per-team stats + results (only when user has active teams) ── */}
      {team && (
        <>
          {beforeFirstGame ? last && (
            <section>
              <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500 mb-3">Last season</h2>
              <div className="flex items-center gap-4 rounded-xl border bg-white px-5 py-4">
                <p className="text-2xl font-extrabold tracking-tight tabular-nums shrink-0" style={{ color: 'var(--brand-secondary)' }}>
                  <span className="sr-only">Record </span>{last.record?.replace(/-/g, '–')}
                </p>
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900 truncate">{last.teamName} {last.medal}</p>
                  <p className="text-sm text-gray-500 truncate">{last.leagueName}</p>
                </div>
              </div>
            </section>
          ) : (
          <section>
            <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500 mb-3">
              Season Stats · {team.teamName}
            </h2>
            <div className="grid grid-cols-3 gap-3">
              <Link href={`/teams/${team.teamId}/stats`} className="bg-white rounded-xl border p-4 hover:shadow-sm transition-shadow block">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">Record</p>
                <p className="text-2xl font-extrabold tracking-tight leading-none" style={{ color: 'var(--brand-secondary)' }}>
                  <span>{team.record.wins}</span>
                  <span className="text-sm font-bold text-gray-500 ml-0.5">W</span>
                  {' '}
                  <span>{team.record.losses}</span>
                  <span className="text-sm font-bold text-gray-500 ml-0.5">L</span>
                  {team.record.ties > 0 && (
                    <>
                      {' '}
                      <span>{team.record.ties}</span>
                      <span className="text-sm font-bold text-gray-500 ml-0.5">T</span>
                    </>
                  )}
                </p>
                <p className="text-xs text-gray-500 mt-1.5">{team.record.played} played</p>
              </Link>

              <Link href={`/teams/${team.teamId}/stats`} className="bg-white rounded-xl border p-4 hover:shadow-sm transition-shadow block">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">Standing</p>
                {team.record.standing !== null ? (
                  <>
                    <p className="text-2xl font-extrabold tracking-tight leading-none">
                      <span style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
                        {team.record.standing}{ordinal(team.record.standing)}
                      </span>
                      {team.record.totalTeams !== null && (
                        <span className="text-sm font-semibold text-gray-500 ml-0.5"> / {team.record.totalTeams}</span>
                      )}
                    </p>
                    <p className="text-xs text-gray-500 mt-1.5 truncate">{team.leagueName}</p>
                  </>
                ) : (
                  <p className="text-sm text-gray-500 mt-1">—</p>
                )}
              </Link>

              <Link href={`/teams/${team.teamId}/stats`} className="bg-white rounded-xl border p-4 hover:shadow-sm transition-shadow block">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">{team.record.pointsLabel}</p>
                <p className="text-2xl font-extrabold tracking-tight leading-none" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
                  {team.record.points}
                </p>
                <p className="text-xs text-gray-500 mt-1.5">{team.record.pointsHint}</p>
              </Link>
            </div>
          </section>
          )}

          {/* Two-column: Recent results + team card + quick links */}
          <div className={beforeFirstGame ? undefined : 'grid grid-cols-1 sm:grid-cols-2 gap-6'}>

            {/* Recent Results */}
            {!beforeFirstGame && <section>
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500">Recent Results</h2>
                <Link href="/schedule" className="inline-flex items-center min-h-10 -my-3 text-xs font-semibold" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
                  See all →
                </Link>
              </div>

              {team.recentResults.length === 0 ? (
                <div className="bg-white rounded-xl border p-6 text-center text-sm text-gray-500">
                  No results yet this season
                </div>
              ) : (
                <div className="space-y-2">
                  {team.recentResults.map((r) => (
                    <Link key={r.gameId} href={`/games/${r.gameId}`} prefetch={false} className="press flex items-center gap-3 bg-white border rounded-xl px-4 py-3 hover:bg-gray-50">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0 ${
                        r.outcome === 'W' ? 'bg-emerald-50 text-emerald-700' :
                        r.outcome === 'L' ? 'bg-red-50 text-red-600' :
                        'bg-amber-50 text-amber-700'
                      }`}>
                        {r.outcome}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-900 truncate">
                          {r.isHome
                            ? `${team.teamName} vs ${r.opponentName}`
                            : `${r.opponentName} vs ${team.teamName}`}
                        </p>
                        <p className="text-xs text-gray-500">
                          {r.isHome ? `${r.homeScore} – ${r.awayScore}` : `${r.awayScore} – ${r.homeScore}`}
                          {r.isExhibition && <ExhibitionBadge isExhibition className="ml-1.5 align-middle" />}
                        </p>
                      </div>
                      <span className="text-xs text-gray-500 shrink-0">{formatShortDate(r.scheduledAt, timezone)}</span>
                    </Link>
                  ))}
                </div>
              )}
            </section>}

            {/* Team card + quick links */}
            <section>
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500">My Team</h2>
                {teams.length > 1 && (
                  <Link href="/my-teams" className="inline-flex items-center min-h-10 -my-3 text-xs font-semibold" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>
                    All teams →
                  </Link>
                )}
              </div>

              <Link
                href={`/teams/${team.teamId}`}
                className="flex items-center gap-4 bg-white border rounded-xl px-4 py-4 hover:shadow-md transition-shadow group mb-3"
              >
                <TeamCircle name={team.teamName} color={team.teamColor} logoUrl={team.teamLogoUrl} size={48} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-bold text-gray-900">{team.teamName}</p>
                    {team.role === 'captain' && (
                      <span
                        className="text-xs font-bold uppercase tracking-wide px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: 'color-mix(in srgb, var(--brand-primary) 12%, transparent)', color: 'var(--brand-primary-ink, var(--brand-primary))' }}
                      >
                        Captain
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5 truncate">{team.leagueName}</p>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-gray-400 transition-colors shrink-0" />
              </Link>

              <div className={`grid grid-cols-2 gap-2 ${beforeFirstGame ? 'md:grid-cols-4' : ''}`}>
                {([
                  { href: '/events',    Icon: Ticket,       label: 'Browse Events' },
                  { href: '/standings', Icon: BarChart3,    label: 'Standings'     },
                  { href: '/schedule',  Icon: CalendarDays, label: 'Schedule'      },
                  ...(showShop ? [{ href: '/shop',      Icon: ShoppingBag,  label: 'Shop'          }] as const : []),
                ] as const).map(({ href, Icon, label }) => (
                  <Link
                    key={href}
                    href={href}
                    className="flex items-center gap-2.5 bg-white border rounded-xl px-3 py-3 hover:shadow-sm transition-shadow group"
                  >
                    <Icon className="w-4 h-4 shrink-0 text-gray-400 group-hover:text-gray-600 transition-colors" />
                    <span className="text-sm font-medium text-gray-600 group-hover:text-gray-900 transition-colors">{label}</span>
                  </Link>
                ))}
              </div>
            </section>

          </div>
        </>
      )}

      {/* ── Trophy case + player card ── */}
      {!beforeFirstGame && careerSection}

      {/* ── Quick links for session-only players (no active team) ── */}
      {!team && nextItem && (
        <section>
          <h2 className="text-xs font-bold uppercase tracking-widest text-gray-500 mb-3">Explore</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {([
              { href: '/events',    Icon: Ticket,       label: 'Browse Events' },
              { href: '/standings', Icon: BarChart3,    label: 'Standings'     },
              { href: '/my-events', Icon: Users,        label: 'My Events'     },
              ...(showShop ? [{ href: '/shop',      Icon: ShoppingBag,  label: 'Shop'          }] as const : []),
            ] as const).map(({ href, Icon, label }) => (
              <Link
                key={href}
                href={href}
                className="flex items-center gap-2.5 bg-white border rounded-xl px-3 py-3.5 hover:shadow-sm transition-shadow group"
              >
                <Icon className="w-4 h-4 shrink-0 text-gray-400 group-hover:text-gray-600 transition-colors" />
                <span className="text-sm font-medium text-gray-600 group-hover:text-gray-900 transition-colors">{label}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

    </div>
  )
}
