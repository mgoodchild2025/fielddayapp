'use client'

import { Mail, MessageSquare } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { useState, useMemo, useTransition } from 'react'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { sendAnnouncement } from '@/actions/messages'
import { UpgradeBadge } from '@/components/ui/upgrade-prompt'

interface League {
  id: string
  name: string
}

interface Team {
  id: string
  name: string
  leagueId: string | null
  leagueName: string | null
}

interface Player {
  userId: string
  name: string
  email: string
}

type Channel = 'email' | 'sms' | 'both'
type AudienceType = 'org' | 'league' | 'team' | 'players'
type MessageClass = 'transactional' | 'commercial'

const CHANNEL_WORDS: Record<string, string> = { email: 'by email', sms: 'by text', both: 'by email and text' }

export function ComposeMessageForm({
  everyone = true,
  leagues,
  teams = [],
  players = [],
  canSms = false,
  timeZone = 'America/Toronto',
}: {
  /** Org admins may write to all members; league admins start from an event. */
  everyone?: boolean
  leagues: League[]
  teams?: Team[]
  players?: Player[]
  canSms?: boolean
  /** The org's timezone — the schedule field is read in it, not the phone's. */
  timeZone?: string
}) {
  const [isPending, startTransition] = useTransition()
  const [audienceType, setAudienceType] = useState<AudienceType>(everyone ? 'org' : 'league')
  const [channel, setChannel] = useState<Channel>('email')
  const [messageClass, setMessageClass] = useState<MessageClass>('transactional')
  const [teamLeagueFilter, setTeamLeagueFilter] = useState('')
  const [selectedPlayers, setSelectedPlayers] = useState<Set<string>>(new Set())
  const [playerSearch, setPlayerSearch] = useState('')
  const [result, setResult] = useState<{ error?: string; success?: boolean; scheduledFor?: string } | null>(null)

  // Teams shown in the picker, narrowed by the selected league filter
  const filteredTeams = useMemo(() => {
    if (!teamLeagueFilter) return teams
    return teams.filter((t) => t.leagueId === teamLeagueFilter)
  }, [teams, teamLeagueFilter])

  const filteredPlayers = useMemo(() => {
    const q = playerSearch.trim().toLowerCase()
    if (!q) return players
    return players.filter((p) =>
      p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)
    )
  }, [players, playerSearch])

  function togglePlayer(userId: string) {
    setSelectedPlayers((prev) => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    // Inject the selected player IDs as a JSON-encoded field
    if (audienceType === 'players') {
      fd.set('user_ids', JSON.stringify([...selectedPlayers]))
    }
    // Emails/texts people — can't be unsent. (Go on a phone keyboard in the
    // subject field used to send the blast on the spot.)
    const who = audienceType === 'org' ? 'all members'
      : audienceType === 'league' ? 'everyone in the selected event'
      : audienceType === 'team' ? 'the selected team'
      : `${selectedPlayers.size} player${selectedPlayers.size === 1 ? '' : 's'}`
    const scheduled = !!String(fd.get('scheduled_for') ?? '').trim()
    if (!(await confirmAction({
      title: scheduled ? `Schedule this message to ${who}?` : `Send this message to ${who} now?`,
      message: `It goes out ${CHANNEL_WORDS[channel] ?? 'by email'}${scheduled ? ' at the scheduled time' : ''}.`,
      confirmLabel: scheduled ? 'Schedule' : 'Send',
    }))) return
    setResult(null)

    startTransition(async () => {
      const res = await sendAnnouncement(fd)
      if (res.error) {
        setResult({ error: res.error })
      } else {
        // "Sent" for a scheduled message was wrong — say when it will go.
        const when = String(fd.get('scheduled_for') ?? '').trim()
        setResult({ success: true, scheduledFor: when || undefined })
        ;form.reset()
        setAudienceType(everyone ? 'org' : 'league')
        setChannel('email')
        setMessageClass('transactional')
        setTeamLeagueFilter('')
        setSelectedPlayers(new Set())
        setPlayerSearch('')
      }
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Audience */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Send To</label>
          <select aria-label="Send To"
            name="audience_type"
            value={audienceType}
            onChange={(e) => setAudienceType(e.target.value as AudienceType)}
            className="w-full border rounded-md px-3 py-2 text-sm"
          >
            {everyone && <option value="org">All Members</option>}
            <option value="league">Specific League</option>
            <option value="team">Specific Team</option>
            <option value="players">Individual Player(s)</option>
          </select>
        </div>
        {audienceType === 'league' && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Event</label>
            <select aria-label="Event" name="league_id" required className="w-full border rounded-md px-3 py-2 text-sm">
              <option value="">Select league…</option>
              {leagues.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
        )}
        {audienceType === 'team' && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Filter by League <span className="text-gray-500 font-normal">(optional)</span>
            </label>
            <select aria-label="Filter by League (optional)"
              value={teamLeagueFilter}
              onChange={(e) => setTeamLeagueFilter(e.target.value)}
              className="w-full border rounded-md px-3 py-2 text-sm"
            >
              <option value="">All leagues</option>
              {leagues.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Team picker — narrowed by the league filter above */}
      {audienceType === 'team' && (
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Team</label>
          <select aria-label="Team" name="team_id" required key={teamLeagueFilter} className="w-full border rounded-md px-3 py-2 text-sm">
            <option value="">Select team…</option>
            {filteredTeams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}{!teamLeagueFilter && t.leagueName ? ` — ${t.leagueName}` : ''}
              </option>
            ))}
          </select>
          {filteredTeams.length === 0 && (
            <p className="text-xs text-gray-500 mt-1">No active teams in this league.</p>
          )}
        </div>
      )}

      {/* Player multi-select */}
      {audienceType === 'players' && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-sm font-medium text-gray-700">Players</label>
            <span className="text-xs text-gray-500">
              {selectedPlayers.size} selected
            </span>
          </div>
          <input
            type="text"
            value={playerSearch}
            onChange={(e) => setPlayerSearch(e.target.value)}
            // A search box inside the form: Enter/Go must not submit (send).
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
            enterKeyHint="search"
            placeholder="Search by name or email…"
            className="w-full border rounded-md px-3 py-2 text-sm mb-2"
          />
          <div className="border rounded-md max-h-64 overflow-y-auto divide-y">
            {filteredPlayers.length === 0 ? (
              <p className="text-sm text-gray-500 text-center py-6">No players found.</p>
            ) : (
              filteredPlayers.map((p) => (
                <label
                  key={p.userId}
                  className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-gray-50 select-none"
                >
                  <input
                    type="checkbox"
                    checked={selectedPlayers.has(p.userId)}
                    onChange={() => togglePlayer(p.userId)}
                    className="rounded border-gray-300"
                  />
                  <span className="flex-1 min-w-0">
                    <span className="text-sm font-medium text-gray-800 block truncate">{p.name}</span>
                    {p.email && <span className="text-xs text-gray-500 block truncate">{p.email}</span>}
                  </span>
                </label>
              ))
            )}
          </div>
          {selectedPlayers.size > 0 && (
            <button
              type="button"
              onClick={() => setSelectedPlayers(new Set())}
              className="mt-1.5 text-xs text-gray-500 hover:text-gray-700"
            >
              Clear selection
            </button>
          )}
        </div>
      )}

      {/* Subject */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Subject</label>
        <input aria-label="Subject"
          name="title"
          type="text"
          required
          placeholder="e.g. Schedule update for Week 4"
          className="w-full border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2"
        />
      </div>

      {/* Body */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Message</label>
        <textarea aria-label="Message"
          name="body"
          required
          rows={5}
          placeholder="Write your announcement here…"
          className="w-full border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2"
        />
      </div>

      {/* Message type (CASL) */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">Message type</label>
        <input aria-label="Message type" type="hidden" name="message_class" value={messageClass} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            aria-pressed={messageClass === 'transactional'}
            type="button"
            onClick={() => setMessageClass('transactional')}
            className={`text-left rounded-md border px-3 py-2.5 transition-colors ${
              messageClass === 'transactional'
                ? 'border-transparent ring-2'
                : 'border-gray-200 hover:bg-gray-50'
            }`}
            style={messageClass === 'transactional' ? { boxShadow: '0 0 0 2px var(--brand-primary)' } : {}}
          >
            <span className="block text-sm font-medium text-gray-800">Transactional</span>
            <span className="block text-xs text-gray-500 mt-0.5">
              Operational updates — schedules, results, account notices. Sent to all recipients.
            </span>
          </button>
          <button
            aria-pressed={messageClass === 'commercial'}
            type="button"
            onClick={() => setMessageClass('commercial')}
            className={`text-left rounded-md border px-3 py-2.5 transition-colors ${
              messageClass === 'commercial'
                ? 'border-transparent ring-2'
                : 'border-gray-200 hover:bg-gray-50'
            }`}
            style={messageClass === 'commercial' ? { boxShadow: '0 0 0 2px var(--brand-primary)' } : {}}
          >
            <span className="block text-sm font-medium text-gray-800">Promotional</span>
            <span className="block text-xs text-gray-500 mt-0.5">
              Marketing &amp; offers. Sent only to recipients who opted in, with an unsubscribe link (CASL).
            </span>
          </button>
        </div>
        {messageClass === 'commercial' && (
          <p className="text-xs text-amber-700 mt-1.5">
            Promotional messages are delivered only to members who have opted in to marketing. Recipients
            without consent are automatically skipped.
          </p>
        )}
      </div>

      {/* Delivery channel */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <label className="block text-sm font-medium text-gray-700">Send via</label>
          {!canSms && <UpgradeBadge requiredTier="pro" />}
        </div>
        <div className="flex gap-2 flex-wrap">
          {/* Email — always available */}
          <label
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-sm cursor-pointer select-none transition-colors ${
              channel === 'email' ? 'border-transparent text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'
            } has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--brand-primary)]`}
            style={channel === 'email' ? { backgroundColor: 'var(--brand-primary)' } : {}}
          >
            <input type="radio" name="channel" value="email" checked={channel === 'email'} onChange={() => setChannel('email')} className="sr-only" />
            <InlineIcon icon={Mail} />Email
          </label>

          {/* SMS — gated */}
          <label
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-sm select-none transition-colors ${
              !canSms
                ? 'border-gray-100 text-gray-300 cursor-not-allowed bg-gray-50'
                : channel === 'sms'
                ? 'border-transparent text-white cursor-pointer'
                : 'border-gray-200 text-gray-600 hover:bg-gray-50 cursor-pointer'
            } has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--brand-primary)]`}
            style={canSms && channel === 'sms' ? { backgroundColor: 'var(--brand-primary)' } : {}}
          >
            <input
              type="radio"
              name="channel"
              value="sms"
              checked={channel === 'sms'}
              onChange={() => canSms && setChannel('sms')}
              disabled={!canSms}
              className="sr-only"
            />
            <InlineIcon icon={MessageSquare} />SMS
          </label>

          {/* Both — gated */}
          <label
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-sm select-none transition-colors ${
              !canSms
                ? 'border-gray-100 text-gray-300 cursor-not-allowed bg-gray-50'
                : channel === 'both'
                ? 'border-transparent text-white cursor-pointer'
                : 'border-gray-200 text-gray-600 hover:bg-gray-50 cursor-pointer'
            } has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--brand-primary)]`}
            style={canSms && channel === 'both' ? { backgroundColor: 'var(--brand-primary)' } : {}}
          >
            <input
              type="radio"
              name="channel"
              value="both"
              checked={channel === 'both'}
              onChange={() => canSms && setChannel('both')}
              disabled={!canSms}
              className="sr-only"
            />
            <InlineIcon icon={Mail} /><InlineIcon icon={MessageSquare} />Both
          </label>
        </div>
        {(channel === 'sms' || channel === 'both') && canSms ? (
          <p className="text-xs text-gray-500 mt-1.5">SMS is sent only to members who have opted in and have a phone number on file.</p>
        ) : null}
        {!canSms && (
          <p className="text-xs text-gray-500 mt-1.5">Upgrade to Pro to send SMS notifications.</p>
        )}
      </div>

      {/* CC options */}
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
          <input type="checkbox" name="cc_self" className="rounded border-gray-300" />
          Also send to myself
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
          <input type="checkbox" name="cc_admins" className="rounded border-gray-300" />
          Also send to event admins
        </label>
      </div>

      {/* Schedule */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Schedule (optional)</label>
        <input aria-label="Schedule (optional)"
          name="scheduled_for"
          type="datetime-local"
          aria-describedby="scheduled-for-hint"
          className="w-full sm:w-auto min-h-10 border rounded-md px-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary"
        />
        <p id="scheduled-for-hint" className="text-xs text-gray-500 mt-1">
          Leave blank to send now. Times are in {timeZone.replace(/_/g, ' ')}.
        </p>
      </div>

      {/* Result right above the button that caused it. */}
      {result?.error && <p role="alert" className="fd-fade-in text-sm text-red-600">{result.error}</p>}
      {result?.success && (
        <p role="status" className="fd-fade-in text-sm text-green-700">
          {result.scheduledFor
            // The field's value is the org's wall-clock time: format it as-is (UTC in, UTC out).
            ? <>Scheduled for {new Date(`${result.scheduledFor}:00Z`).toLocaleString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ({timeZone.replace(/_/g, ' ')}).</>
            : 'Message sent.'}
        </p>
      )}

      <button
        type="submit"
        disabled={isPending}
        className="press min-h-11 px-6 rounded-md font-semibold bg-brand-primary text-on-brand disabled:opacity-60"
      >
        {isPending ? 'Sending…' : 'Send / Schedule'}
      </button>
    </form>
  )
}
