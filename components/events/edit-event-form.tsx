'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { useUnsavedChanges } from '@/components/ui/use-unsaved-changes'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { updateLeague } from '@/actions/events'
import { RichTextEditor } from '@/components/ui/rich-text-editor'
import { PaymentMethodsField } from '@/components/events/payment-methods-field'
import { sanitizeMethods, type PaymentMethod } from '@/lib/payment-methods'
import { utcToLocalInput } from '@/lib/format-time'

interface League {
  id: string
  name: string
  slug: string
  description: string | null
  sport: string | null
  event_type: string
  registration_mode: string
  season_pass_prorate?: boolean
  price_cents: number
  drop_in_price_cents: number | null
  payment_methods: string[] | null
  payment_instructions: string | null
  currency: string
  payment_mode: string
  min_team_size: number | null
  max_team_size: number | null
  max_teams: number | null
  max_participants: number | null
  season_start_date: string | null
  season_end_date: string | null
  registration_opens_at: string | null
  registration_closes_at: string | null
  waiver_version_id: string | null
  rule_template_id: string | null
  rules_content: string | null
  format_content: string | null
  age_group: string | null
  venue_name: string | null
  venue_address: string | null
  venue_type: 'indoor' | 'outdoor' | 'both' | null
  venue_surface: string | null
  organizer_name: string | null
  organizer_email: string | null
  organizer_phone: string | null
  team_join_policy: string
  schedule_visibility: string
  standings_visibility: string
  bracket_visibility: string
  documents_visibility: string
  days_of_week: string[] | null
  game_start_time: string | null
  game_end_time: string | null
  skill_level: string | null
  officiated: string | null
  checkin_enabled: boolean
  early_bird_price_cents: number | null
  free_agent_price_cents?: number | null
  early_bird_deadline: string | null
  standings_pts_method: string | null
  volleyball_standings_mode: string | null
  advertised: boolean | null
  featured: boolean | null
  teaser_text: string | null
  notify_on_open: boolean | null
}

interface Waiver {
  id: string
  title: string
  version: number
}

interface RuleTemplate {
  id: string
  title: string
  content: string
}

interface Props {
  league: League
  waivers: Waiver[]
  ruleTemplates: RuleTemplate[]
  hasEarlyBird?: boolean
  /** Org display timezone — the datetime fields are org wall-clock time. */
  timeZone: string
}

const SPORTS = [
  { value: 'baseball', label: 'Baseball' },
  { value: 'beach_volleyball', label: 'Beach Volleyball' },
  { value: 'basketball', label: 'Basketball' },
  { value: 'dodgeball', label: 'Dodgeball' },
  { value: 'flag_football', label: 'Flag Football' },
  { value: 'hockey', label: 'Hockey' },
  { value: 'kickball', label: 'Kickball' },
  { value: 'pickleball', label: 'Pickleball' },
  { value: 'soccer', label: 'Soccer' },
  { value: 'softball', label: 'Softball' },
  { value: 'tennis', label: 'Tennis' },
  { value: 'ultimate_frisbee', label: 'Ultimate Frisbee' },
  { value: 'volleyball', label: 'Volleyball' },
  { value: 'other', label: 'Other' },
]

function toDateInput(iso: string | null) {
  return iso ? iso.slice(0, 10) : ''
}

// datetime-local fields show the ORG's wall-clock time (the save converts them
// back from org time). iso.slice(0,16) showed UTC, so every save — even one that
// only changed the price — moved these times by the UTC offset.
function toDateTimeInput(iso: string | null, timeZone: string) {
  return utcToLocalInput(iso, timeZone)
}

const DAYS = [
  { value: 'mon', label: 'Mon' },
  { value: 'tue', label: 'Tue' },
  { value: 'wed', label: 'Wed' },
  { value: 'thu', label: 'Thu' },
  { value: 'fri', label: 'Fri' },
  { value: 'sat', label: 'Sat' },
  { value: 'sun', label: 'Sun' },
] as const

const SKILL_LEVELS = [
  { value: 'recreational', label: 'Recreational' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'competitive', label: 'Competitive' },
] as const

const OFFICIATED_OPTIONS = [
  { value: 'self_officiated', label: 'Self-officiated' },
  { value: 'referee', label: 'Referee' },
] as const

export function EditEventForm({ league, waivers, ruleTemplates, hasEarlyBird = false, timeZone }: Props) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Edited since opening? Drives the save bar and the leave/cancel guards.
  // Set from real user input bubbling to the <form> (typing, selects,
  // checkboxes, contenteditable, toggle buttons) — never from the editors'
  // programmatic syncs.
  const [dirty, setDirty] = useState(false)
  // Tab close AND in-app links (the event's admin tabs, the sidebar) ask first.
  useUnsavedChanges(open && dirty)

  async function cancelEdit() {
    if (dirty && !(await confirmAction({ title: 'Discard your changes?', message: 'Edits to this event haven’t been saved.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', destructive: true }))) return
    setDirty(false)
    setOpen(false)
  }
  const [descriptionContent, setDescriptionContent] = useState(league.description ?? '')
  // Controlled: the highlight was bound to the SERVER value, so clicking a
  // mode visibly did nothing (the hidden radio changed, the border didn't).
  const [registrationMode, setRegistrationMode] = useState(league.registration_mode)
  const [rulesContent, setRulesContent] = useState(league.rules_content ?? '')
  const [formatContent, setFormatContent] = useState(league.format_content ?? '')
  const [formatExpanded, setFormatExpanded] = useState(!!league.format_content)
  const [rulesExpanded, setRulesExpanded] = useState(!!league.rules_content)
  const [selectedDays, setSelectedDays] = useState<string[]>(league.days_of_week ?? [])
  // HH:MM strings for the time inputs; trimmed to HH:MM from the DB's HH:MM:SS
  const [gameStartTime, setGameStartTime] = useState<string>(league.game_start_time?.slice(0, 5) ?? '')
  const [gameEndTime, setGameEndTime] = useState<string>(league.game_end_time?.slice(0, 5) ?? '')
  const [selectedSkill, setSelectedSkill] = useState<string>(league.skill_level ?? '')
  const [selectedOfficiated, setSelectedOfficiated] = useState<string>(league.officiated ?? '')
  const [checkinEnabled, setCheckinEnabled] = useState<boolean>(league.checkin_enabled)
  const [paymentMode, setPaymentMode] = useState<string>(league.payment_mode)
  const [selectedSport, setSelectedSport] = useState<string>(league.sport ?? '')
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(sanitizeMethods(league.payment_methods))
  const [paymentInstructions, setPaymentInstructions] = useState<string>(league.payment_instructions ?? '')
  const [volleyballMode, setVolleyballMode] = useState<string>(league.volleyball_standings_mode ?? 'match_based')
  const [ptsMethod, setPtsMethod] = useState<string>(league.standings_pts_method ?? 'wins')


  const VOLLEYBALL_SPORTS_SET = new Set(['volleyball', 'beach_volleyball'])
  const isVolleyballSport = VOLLEYBALL_SPORTS_SET.has(selectedSport)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    const fd = new FormData(e.currentTarget)
    const waiverVal = fd.get('waiver_version_id') as string
    const ruleTemplateVal = fd.get('rule_template_id') as string

    const result = await updateLeague(league.id, {
      name: fd.get('name') as string,
      description: descriptionContent || undefined,
      sport: fd.get('sport') as string,

      price_cents: Math.round(Number(fd.get('price_cents') || 0) * 100),
      payment_mode: (fd.get('payment_mode') as 'per_player' | 'per_team') || 'per_player',
      payment_methods: paymentMethods,
      payment_instructions: paymentInstructions,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      drop_in_price_cents: fd.get('drop_in_price_cents') ? Math.round(Number(fd.get('drop_in_price_cents')) * 100) : null as any,
      min_team_size: Number(fd.get('min_team_size')),
      max_team_size: Number(fd.get('max_team_size')),
      max_teams: fd.get('max_teams') ? Number(fd.get('max_teams')) : undefined,
      max_participants: fd.get('max_participants') ? Number(fd.get('max_participants')) : undefined,
      // Send null (not undefined) when cleared — Supabase .update() drops
      // undefined keys, which would leave the old date in place.
      season_start_date: (fd.get('season_start_date') as string) || null,
      season_end_date: (fd.get('season_end_date') as string) || null,
      registration_opens_at: (fd.get('registration_opens_at') as string) || null,
      registration_closes_at: (fd.get('registration_closes_at') as string) || null,
      waiver_version_id: waiverVal || undefined,
      rule_template_id: ruleTemplateVal || undefined,
      rules_content: rulesContent || undefined,
      format_content: formatContent || null,
      age_group: (fd.get('age_group') as string) || undefined,
      venue_name: (fd.get('venue_name') as string) || undefined,
      venue_address: (fd.get('venue_address') as string) || undefined,
      venue_type: (fd.get('venue_type') as 'indoor' | 'outdoor' | 'both') || undefined,
      venue_surface: (fd.get('venue_surface') as string) || undefined,
      organizer_name: (fd.get('organizer_name') as string) || undefined,
      organizer_email: (fd.get('organizer_email') as string) || undefined,
      organizer_phone: (fd.get('organizer_phone') as string) || undefined,
      team_join_policy: (fd.get('team_join_policy') as 'open' | 'captain_invite' | 'admin_only') || 'open',

      registration_mode: (fd.get('registration_mode') as string) || 'session',
      season_pass_prorate: fd.get('season_pass_prorate') === 'on',
      schedule_visibility: (fd.get('schedule_visibility') as 'public' | 'participants') || 'public',
      standings_visibility: (fd.get('standings_visibility') as 'public' | 'participants') || 'public',
      bracket_visibility: (fd.get('bracket_visibility') as 'public' | 'participants') || 'public',
      documents_visibility: (fd.get('documents_visibility') as 'public' | 'participants') || 'public',
      standings_pts_method: (fd.get('standings_pts_method') as string) || 'wins',
      volleyball_standings_mode: volleyballMode,
      // Only present for drop-in/pickup events; undefined for team events.
      pickup_join_policy: (fd.get('pickup_join_policy') as 'public' | 'link' | 'private') || undefined,
      days_of_week: selectedDays.length ? selectedDays : undefined,
      game_start_time: gameStartTime || undefined,
      game_end_time: gameEndTime || undefined,
      skill_level: (selectedSkill as 'recreational' | 'intermediate' | 'competitive') || undefined,
      officiated: (selectedOfficiated as 'self_officiated' | 'referee') || undefined,
      checkin_enabled: checkinEnabled,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      early_bird_price_cents: fd.get('early_bird_price_cents') ? Math.round(Number(fd.get('early_bird_price_cents')) * 100) : null as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      early_bird_deadline: (fd.get('early_bird_deadline') as string) || null as any,
      // Only shown (and only changed) in per-team mode.
      ...(fd.has('free_agent_price_cents') ? { free_agent_price_cents: Math.round(Number(fd.get('free_agent_price_cents') || 0) * 100) || null } : {}),
      advertised: fd.get('advertised') === 'on',
      featured: fd.get('featured') === 'on',
      teaser_text: (fd.get('teaser_text') as string) || null,
      notify_on_open: fd.get('notify_on_open') === 'on',
    } as any)

    setLoading(false)

    if (result.error) {
      setError(result.error)
    } else {
      setDirty(false)
      setOpen(false)
      // The form closes on save, so the confirmation can't sit beside the button.
      toast.success('Event saved')
    }
  }

  if (!open) {
    const activeWaiver = waivers.find((w) => w.id === league.waiver_version_id)
    const activeTemplate = ruleTemplates.find((t) => t.id === league.rule_template_id)
    return (
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="font-semibold">Event Details</h2>
          {activeWaiver && (
            <p className="text-xs text-gray-500 mt-0.5">Waiver: {activeWaiver.title}</p>
          )}
          {(activeTemplate || league.rules_content) && (
            <p className="text-xs text-gray-500 mt-0.5">
              Rules: {activeTemplate ? activeTemplate.title : 'Custom'}
            </p>
          )}
        </div>
        <button
          onClick={() => { setOpen(true); setDirty(false) }}
          className="press min-h-9 px-2 -mr-2 text-sm text-brand-ink hover:opacity-80 font-medium"
        >
          Edit
        </button>
      </div>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold">Edit Event Details</h2>
        <button onClick={cancelEdit} className="press min-h-9 px-2 -mr-2 text-sm text-gray-500 hover:text-gray-700">
          Cancel
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        onInput={() => setDirty(true)}
        onChange={() => setDirty(true)}
        onClick={(e) => { if ((e.target as Element).closest('button[type="button"]:not([data-no-dirty])')) setDirty(true) }}
        className="space-y-4"
      >
        <SectionTitle first>Basics</SectionTitle>
        <Field label="Name">
          <input name="name" defaultValue={league.name} required className="input" />
        </Field>

        <Field label="Description">
          <RichTextEditor
            content={descriptionContent}
            onChange={setDescriptionContent}
            placeholder="Describe this event…"
            minHeight="96px"
          />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Sport">
            <select
              name="sport"
              defaultValue={league.sport ?? 'beach_volleyball'}
              className="input"
              onChange={(e) => setSelectedSport(e.target.value)}
            >
              {SPORTS.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </Field>
        </div>

        {league.event_type === 'drop_in' && (
          <div className="rounded-lg border border-blue-100 bg-blue-50 p-4 space-y-3">
            <p className="text-xs font-semibold text-blue-800 uppercase tracking-wide">Registration Mode</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {[
                { value: 'session', label: 'Per session', desc: 'Players join individual sessions' },
                { value: 'season', label: 'Season pass', desc: 'Register once, attend all sessions' },
                { value: 'both', label: 'Both', desc: 'Players pick: a pass for the season, or single sessions' },
              ].map((opt) => (
                <label key={opt.value} className={`flex flex-col gap-0.5 p-3 rounded-md border cursor-pointer transition-colors ${registrationMode === opt.value ? 'border-brand-primary bg-brand-primary/10 ring-1 ring-brand-primary' : 'border-gray-200 bg-white hover:bg-gray-50'} has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-primary`}>
                  <input type="radio" name="registration_mode" value={opt.value} checked={registrationMode === opt.value} onChange={() => setRegistrationMode(opt.value)} className="sr-only" />
                  <span className="text-sm font-semibold">{opt.label}</span>
                  <span className="text-xs text-gray-500">{opt.desc}</span>
                </label>
              ))}
            </div>
            {registrationMode !== 'session' && (
            <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                name="season_pass_prorate"
                defaultChecked={league.season_pass_prorate ?? false}
                className="mt-0.5 rounded"
              />
              <span>
                <span className="font-medium">Prorate the season pass</span>
                <span className="block text-xs text-gray-500">
                  The pass price drops as sessions are played — full price × remaining ÷ total, rounded up to the
                  dollar, never below the drop-in price. Applies at purchase; sold passes never change.
                </span>
              </span>
            </label>
            )}
          </div>
        )}
        {league.event_type === 'pickup' && (
          <input type="hidden" name="registration_mode" value="season" />
        )}

        {(league.event_type === 'pickup' || league.event_type === 'drop_in') && (
          <Field label="Join Policy">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <select name="pickup_join_policy" defaultValue={(league as any).pickup_join_policy ?? 'public'} className="input">
              <option value="public">Public — anyone can register</option>
              <option value="link">Group link — only people with the link</option>
              <option value="private">Invite only — individual invites</option>
            </select>
            <p className="text-xs text-gray-500 mt-1.5">
              <strong>Group link</strong>: share one link with a group — only people who have it can register (get it from the Sessions page).
              {' '}<strong>Invite only</strong>: send individual invites from the Invites page.
            </p>
          </Field>
        )}

        <SectionTitle>Pricing &amp; payment</SectionTitle>
        {(league.event_type === 'pickup' || league.event_type === 'drop_in') ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Season fee">
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm pointer-events-none">$</span>
                <input name="price_cents" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00"
                  defaultValue={(league.price_cents / 100).toFixed(2)} className="input" style={{ paddingLeft: '1.75rem' }} />
              </div>
            </Field>
            <Field label="Drop-in fee (blank = none)">
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm pointer-events-none">$</span>
                <input name="drop_in_price_cents" type="number" inputMode="decimal" min="0" step="0.01"
                  defaultValue={league.drop_in_price_cents != null ? (league.drop_in_price_cents / 100).toFixed(2) : ''}
                  placeholder="Leave blank" className="input" style={{ paddingLeft: '1.75rem' }} />
              </div>
            </Field>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Price">
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm pointer-events-none">$</span>
                <input name="price_cents" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00"
                  defaultValue={(league.price_cents / 100).toFixed(2)} className="input" style={{ paddingLeft: '1.75rem' }} />
              </div>
            </Field>
            <Field label="Payment Mode">
              <select name="payment_mode" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="input">
                <option value="per_player">Per Player</option>
                <option value="per_team">Per Team</option>
              </select>
            </Field>
            {paymentMode === 'per_team' && (
              <Field label="Free agent fee (optional)">
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm pointer-events-none">$</span>
                  <input name="free_agent_price_cents" type="number" inputMode="decimal" min="0" step="0.01" placeholder="Leave blank for none"
                    defaultValue={league.free_agent_price_cents ? (league.free_agent_price_cents / 100).toFixed(2) : ''} className="input" style={{ paddingLeft: '1.75rem' }} />
                </div>
                <p className="mt-1 text-xs text-gray-500">A player without a team pays this themselves. It&apos;s on top of the team fee.</p>
              </Field>
            )}
          </div>
        )}

        {/* Accepted payment methods — available for any event (season fee,
            drop-in fee, or none). Org admins can always choose the methods. */}
        <PaymentMethodsField
          value={paymentMethods}
          onChange={setPaymentMethods}
          instructions={paymentInstructions}
          onInstructionsChange={setPaymentInstructions}
        />

        {/* Early bird pricing — feature-gated, not shown for pickup/drop-in */}
        {hasEarlyBird && league.event_type !== 'pickup' && league.event_type !== 'drop_in' && (
          <div className="rounded-lg border border-amber-100 bg-amber-50 p-4 space-y-3">
            <div>
              <p className="text-sm font-semibold text-amber-800">Early Bird Pricing</p>
              <p className="text-xs text-amber-600 mt-0.5">Offer a discounted price until the deadline. Leave blank to disable.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Early bird price">
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm pointer-events-none">$</span>
                  <input
                    name="early_bird_price_cents"
                    type="number" inputMode="decimal"
                    min="0"
                    step="0.01"
                    placeholder="Leave blank to disable"
                    defaultValue={league.early_bird_price_cents != null ? (league.early_bird_price_cents / 100).toFixed(2) : ''}
                    className="input w-full"
                    style={{ paddingLeft: '1.75rem' }}
                  />
                </div>
              </Field>
              <Field label="Deadline">
                <input
                  name="early_bird_deadline"
                  type="datetime-local"
                  defaultValue={toDateTimeInput(league.early_bird_deadline, timeZone)}
                  className="input w-full"
                />
              </Field>
            </div>
          </div>
        )}

        <SectionTitle>Teams &amp; capacity</SectionTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Age Group">
            <select name="age_group" defaultValue={league.age_group ?? ''} className="input">
              <option value="">All ages</option>
              <option value="Youth (U18)">Youth (U18)</option>
              <option value="Adult 18+">Adult 18+</option>
              <option value="Adult 19+">Adult 19+</option>
              <option value="Adult 25+">Adult 25+</option>
              <option value="Adult 35+">Adult 35+</option>
              <option value="Seniors 55+">Seniors 55+</option>
            </select>
          </Field>
          {league.event_type !== 'pickup' && league.event_type !== 'drop_in' && (
            <Field label="Team Join Policy">
              <select name="team_join_policy" defaultValue={league.team_join_policy ?? 'open'} className="input">
                <option value="open">Open (anyone can join)</option>
                <option value="captain_invite">Captain invite only</option>
                <option value="admin_only">Admin managed</option>
              </select>
            </Field>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Field label="Min Team Size">
            <input name="min_team_size" type="number" inputMode="numeric" min="1" defaultValue={league.min_team_size ?? 1} className="input" />
          </Field>
          <Field label="Max Team Size">
            <input name="max_team_size" type="number" inputMode="numeric" min="1" defaultValue={league.max_team_size ?? 8} className="input" />
          </Field>
          {league.payment_mode === 'per_team' ? (
            <Field label="Max Teams">
              <input name="max_teams" type="number" inputMode="numeric" min="1" defaultValue={league.max_teams ?? ''} placeholder="Unlimited" className="input" />
            </Field>
          ) : (
            <Field label="Max Players">
              <input name="max_participants" type="number" inputMode="numeric" min="1" defaultValue={league.max_participants ?? ''} placeholder="Unlimited" className="input" />
            </Field>
          )}
          {/* Keep the hidden field for the mode that isn't shown so the submit handler always has both values */}
          {league.payment_mode === 'per_team'
            ? <input type="hidden" name="max_participants" value={league.max_participants ?? ''} />
            : <input type="hidden" name="max_teams" value={league.max_teams ?? ''} />}
        </div>

        {/* Event Details */}
        <div className="border-t pt-3">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Event Details</p>
          <div className="space-y-4">

            {/* Days of week */}
            <Field label="Days of Week">
              <div className="flex flex-wrap gap-2 mt-1">
                {DAYS.map((day) => {
                  const active = selectedDays.includes(day.value)
                  return (
                    <button
                      key={day.value}
                      type="button"
                      onClick={() =>
                        setSelectedDays((prev) =>
                          active ? prev.filter((d) => d !== day.value) : [...prev, day.value]
                        )
                      }
                      className={`press min-h-10 px-3.5 rounded-full text-xs font-semibold ${
                        active ? 'text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                      style={active ? { backgroundColor: 'var(--brand-primary)' } : {}}
                    >
                      {day.label}
                    </button>
                  )
                })}
              </div>
            </Field>

            {/* Game time window */}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Game Start Time">
                <input
                  type="time"
                  value={gameStartTime}
                  onChange={(e) => setGameStartTime(e.target.value)}
                  className="input w-full"
                />
              </Field>
              <Field label="Game End Time">
                <input
                  type="time"
                  value={gameEndTime}
                  onChange={(e) => setGameEndTime(e.target.value)}
                  className="input w-full"
                />
              </Field>
            </div>

            {/* Skill level */}
            <Field label="Skill Level">
              <div className="flex flex-wrap gap-2 mt-1">
                {SKILL_LEVELS.map((opt) => {
                  const active = selectedSkill === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSelectedSkill(active ? '' : opt.value)}
                      className={`press min-h-10 px-3.5 rounded-full text-xs font-semibold ${
                        active ? 'text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                      style={active ? { backgroundColor: 'var(--brand-primary)' } : {}}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </Field>

            {/* Officiated */}
            <Field label="Officiated">
              <div className="flex flex-wrap gap-2 mt-1">
                {OFFICIATED_OPTIONS.map((opt) => {
                  const active = selectedOfficiated === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSelectedOfficiated(active ? '' : opt.value)}
                      className={`press min-h-10 px-3.5 rounded-full text-xs font-semibold ${
                        active ? 'text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                      style={active ? { backgroundColor: 'var(--brand-primary)' } : {}}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </Field>

          </div>
        </div>

        {/* Venue */}
        <div className="border-t pt-3">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Venue</p>
          <div className="space-y-3">
            <Field label="Venue Name">
              <input name="venue_name" type="text" defaultValue={league.venue_name ?? ''} placeholder="e.g. Ashbridges Bay" className="input" />
            </Field>
            <Field label="Address">
              <input name="venue_address" type="text" defaultValue={league.venue_address ?? ''} placeholder="123 Main St, Toronto, ON" className="input" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Surface">
                <input name="venue_surface" type="text" defaultValue={league.venue_surface ?? ''} placeholder="Sand, Hardwood…" className="input" />
              </Field>
              <Field label="Type">
                <select name="venue_type" defaultValue={league.venue_type ?? ''} className="input">
                  <option value="">Select…</option>
                  <option value="outdoor">Outdoor</option>
                  <option value="indoor">Indoor</option>
                  <option value="both">Both</option>
                </select>
              </Field>
            </div>
          </div>
        </div>

        <SectionTitle>Dates</SectionTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Season Start">
            <input name="season_start_date" type="date" defaultValue={toDateInput(league.season_start_date)} className="input w-full" />
          </Field>
          <Field label="Season End">
            <input name="season_end_date" type="date" defaultValue={toDateInput(league.season_end_date)} className="input w-full" />
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Registration opens">
            <input name="registration_opens_at" type="datetime-local" defaultValue={toDateTimeInput(league.registration_opens_at, timeZone)} className="input w-full" />
          </Field>
          <Field label="Registration closes">
            <input name="registration_closes_at" type="datetime-local" defaultValue={toDateTimeInput(league.registration_closes_at, timeZone)} className="input w-full" />
          </Field>
        </div>

        <SectionTitle>Promotion &amp; check-in</SectionTitle>
        {/* Advertising — promote the event before registration opens */}
        <div className="rounded-lg border border-gray-200 p-4 space-y-3">
          <p className="text-sm font-semibold text-gray-900">Advertising</p>
          <label className="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" name="advertised" defaultChecked={!!league.advertised} className="w-4 h-4 mt-0.5 rounded border-gray-300" />
            <span className="text-sm text-gray-700">
              Advertise as “Coming Soon”
              <span className="block text-xs text-gray-500">Show a public teaser with a “Notify me” signup before registration opens. Set <em>Reg Opens</em> above to a future date.</span>
            </span>
          </label>
          <label className="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" name="featured" defaultChecked={!!league.featured} className="w-4 h-4 mt-0.5 rounded border-gray-300" />
            <span className="text-sm text-gray-700">
              Feature on homepage
              <span className="block text-xs text-gray-500">Highlight this event at the top of your public homepage and events list.</span>
            </span>
          </label>
          <Field label="Teaser blurb">
            <textarea name="teaser_text" defaultValue={league.teaser_text ?? ''} rows={2} maxLength={400} placeholder="Short pitch shown on the Coming Soon card…" className="input w-full" />
          </Field>
          <label className="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" name="notify_on_open" defaultChecked={league.notify_on_open ?? true} className="w-4 h-4 mt-0.5 rounded border-gray-300" />
            <span className="text-sm text-gray-700">
              Email the notify-me list when registration opens
              <span className="block text-xs text-gray-500">Turn off to collect interest now and send a promotion yourself later from the Promote tab.</span>
            </span>
          </label>
        </div>

        <div>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={checkinEnabled}
              onChange={(e) => setCheckinEnabled(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300"
            />
            <span className="text-sm text-gray-700">Enable QR code check-in</span>
          </label>
          <p className="text-xs text-gray-500 mt-1">
            Players will receive a QR code in their confirmation email and can show it for check-in.
          </p>
        </div>

        {/* Tab visibility */}
        <div className="border-t pt-3">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Tab Visibility</p>
          <p className="text-xs text-gray-500 mb-3">Control who can see each tab on the public event page.</p>
          <div className="space-y-2">
            {[
              { name: 'schedule_visibility', label: 'Schedule', default: league.schedule_visibility ?? 'public' },
              { name: 'standings_visibility', label: 'Standings', default: league.standings_visibility ?? 'public' },
              { name: 'bracket_visibility', label: 'Bracket', default: league.bracket_visibility ?? 'public' },
              { name: 'documents_visibility', label: 'Event Info', default: league.documents_visibility ?? 'public' },
            ].map((tab) => (
              <div key={tab.name} className="flex items-center justify-between gap-4">
                <label className="text-sm text-gray-700 w-20 shrink-0">{tab.label}</label>
                <select name={tab.name} defaultValue={tab.default} className="input flex-1">
                  <option value="public">Public</option>
                  <option value="participants">Participants only</option>
                </select>
              </div>
            ))}
          </div>
        </div>

        {/* Standings mode — volleyball-specific */}
        {isVolleyballSport && (
          <div className="border-t pt-3 space-y-3">
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Standings Mode</p>
              <p className="text-xs text-gray-500 mb-3">Choose how standings are ranked and which columns are displayed.</p>
              <div className="grid grid-cols-2 gap-2">
                {([
                  {
                    value: 'match_based',
                    label: 'Match-based',
                    desc: 'MP · W · L · SW · SL · PF · PA · PD · PTS',
                  },
                  {
                    value: 'set_based',
                    label: 'Set-based',
                    desc: 'MP · SW · SL · SPF · SPA · PD',
                  },
                ] as const).map((opt) => (
                  <button
                    aria-pressed={volleyballMode === opt.value}
                    key={opt.value}
                    type="button"
                    onClick={() => setVolleyballMode(opt.value)}
                    className={`flex flex-col gap-0.5 p-3 rounded-md border text-left w-full transition-colors ${
                      volleyballMode === opt.value
                        ? 'border-blue-500 bg-blue-50'
                        : 'border-gray-200 bg-white hover:bg-gray-50'
                    }`}
                  >
                    <span className="text-sm font-semibold">{opt.label}</span>
                    <span className="text-xs text-gray-500">{opt.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* PTS method — available for both match-based and set-based */}
            <div>
              <p className="text-xs text-gray-500 font-medium mb-1">PTS column represents…</p>
              <select
                value={ptsMethod}
                onChange={e => setPtsMethod(e.target.value)}
                className="input"
              >
                <option value="wins">Match Wins (W)</option>
                <option value="set_wins">Set Wins (SW)</option>
                <option value="set_differential">Set Differential (SW − SL)</option>
                <option value="points_for">Points For (PF)</option>
              </select>
            </div>
          </div>
        )}
        {/* Hidden input always carries the pts method value for FormData */}
        <input type="hidden" name="standings_pts_method" value={ptsMethod} />

        {/* Waiver, Format, Rules — grouped */}
        <div className="border-t pt-3 space-y-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Registration & Content</p>

          {/* Waiver */}
          <Field label="Waiver">
            <select name="waiver_version_id" defaultValue={league.waiver_version_id ?? ''} className="input">
              <option value="">No waiver required</option>
              {waivers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title} (v{w.version})
                </option>
              ))}
            </select>
            {waivers.length === 0 && (
              <p className="text-xs text-amber-600 mt-1">
                No waivers set up.{' '}
                <a href="/admin/settings/waivers" className="underline">Create one in Settings → Waiver text</a>.
              </p>
            )}
          </Field>

          {/* Event Format — collapsible */}
          <div className="border rounded-md overflow-hidden">
            <button
              aria-expanded={formatExpanded}
              type="button"
              onClick={() => setFormatExpanded((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-2.5 bg-gray-50 hover:bg-gray-100 transition-colors text-left"
            >
              <span className="text-xs font-medium text-gray-600">Event Format</span>
              <svg
                className={`w-4 h-4 text-gray-400 transition-transform ${formatExpanded ? 'rotate-180' : ''}`}
                fill="none" stroke="currentColor" viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {formatExpanded && (
              <div className="p-3 space-y-2">
                <p className="text-xs text-gray-500">Describe how the event is structured — playoff format, set/period rules, tiebreakers, etc.</p>
                <input type="hidden" name="format_content" value={formatContent} />
                <RichTextEditor
                  content={formatContent}
                  onChange={setFormatContent}
                  minHeight="160px"
                />
              </div>
            )}
            {!formatExpanded && <input type="hidden" name="format_content" value={formatContent} />}
          </div>

          {/* Event Rules — collapsible */}
          <div className="border rounded-md overflow-hidden">
            <button
              aria-expanded={rulesExpanded}
              type="button"
              onClick={() => setRulesExpanded((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-2.5 bg-gray-50 hover:bg-gray-100 transition-colors text-left"
            >
              <span className="text-xs font-medium text-gray-600">Event Rules</span>
              <svg
                className={`w-4 h-4 text-gray-400 transition-transform ${rulesExpanded ? 'rotate-180' : ''}`}
                fill="none" stroke="currentColor" viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {rulesExpanded && (
              <div className="p-3 space-y-2">
                <select
                  name="rule_template_id"
                  defaultValue={league.rule_template_id ?? ''}
                  className="input w-full"
                  onChange={(e) => {
                    const tpl = ruleTemplates.find((t) => t.id === e.target.value)
                    if (tpl) setRulesContent(tpl.content)
                  }}
                >
                  <option value="">No template / custom</option>
                  {ruleTemplates.map((t) => (
                    <option key={t.id} value={t.id}>{t.title}</option>
                  ))}
                </select>
                <input type="hidden" name="rules_content" value={rulesContent} />
                <RichTextEditor
                  content={rulesContent}
                  onChange={setRulesContent}
                  minHeight="200px"
                />
                {ruleTemplates.length === 0 && (
                  <p className="text-xs text-amber-600">
                    No rule templates set up.{' '}
                    <a href="/admin/settings/event-rules" className="underline">Create one in Settings → Event Rules</a>.
                  </p>
                )}
                {rulesContent && (
                  <p className="text-xs text-gray-500">
                    Editing the content here only affects this event — the template is not modified.
                  </p>
                )}
              </div>
            )}
            {!rulesExpanded && <input type="hidden" name="rules_content" value={rulesContent} />}
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

        {/* Save bar — stays in view while scrolling a long form (the admin
            <main> is the scroller), and says when there's something to save. */}
        <div className="sticky bottom-0 z-10 -mx-5 -mb-5 mt-6 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white/95 backdrop-blur border-t flex items-center gap-3 rounded-b-lg">
          <p className="flex-1 min-w-0 text-xs text-gray-500" aria-live="polite">
            {dirty ? <span className="fd-fade-in font-medium text-amber-700">Unsaved changes</span> : 'No changes yet'}
          </p>
          <button type="button" data-no-dirty onClick={cancelEdit} className="press min-h-10 px-4 rounded-md text-sm font-medium border border-gray-300 text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading}
            className="press min-h-10 px-5 rounded-md text-sm font-semibold bg-brand-primary text-on-brand disabled:opacity-50 hover:opacity-90"
          >
            {loading ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  )
}

function SectionTitle({ children, first }: { children: React.ReactNode; first?: boolean }) {
  return (
    <h3 className={`text-sm font-semibold text-gray-900 ${first ? '' : 'pt-4 mt-2 border-t'}`}>{children}</h3>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label className="block text-xs font-medium text-gray-500 mb-1">{label}</label>
      {children}
    </div>
  )
}
