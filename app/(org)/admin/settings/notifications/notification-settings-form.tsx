'use client'

import { AlarmClock, ClipboardList, Mail, Sunrise } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { SaveBar } from '@/components/ui/save-bar'
import { useUnsavedChanges } from '@/components/ui/use-unsaved-changes'
import { saveNotificationSettings, sendCaptainPrepTestEmail, type NotificationSettings, type SmsReminder } from '@/actions/notification-settings'
import { TIMING_OPTIONS, DEFAULT_MESSAGES, MAX_MESSAGE_CHARS, EMAIL_TIMING_OPTIONS } from '@/lib/notification-settings-constants'

type ReminderDraft = Omit<SmsReminder, 'id'> & { key: number }

let nextKey = 1

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      // 24px track, 40px tap area (the ::before), brand focus ring from globals.
      className={`relative shrink-0 inline-flex h-6 w-11 items-center rounded-full transition-colors before:absolute before:-inset-2 before:content-[''] ${
        checked ? 'bg-[var(--brand-primary)]' : 'bg-gray-200'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  )
}

export function NotificationSettingsForm({ initial }: { initial: NotificationSettings }) {
  const [smsEnabled, setSmsEnabled] = useState(initial.smsGameRemindersEnabled)
  const [emailEnabled, setEmailEnabled] = useState(initial.emailGameRemindersEnabled)
  const [emailHoursBefore, setEmailHoursBefore] = useState(initial.emailReminderHoursBefore)
  const [captainPrepEnabled, setCaptainPrepEnabled] = useState(initial.captainPrepEmailEnabled)
  const [testState, setTestState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [testError, setTestError] = useState<string | null>(null)
  const [reminders, setReminders] = useState<ReminderDraft[]>(() =>
    initial.reminders.map((r) => ({ key: nextKey++, minutesBefore: r.minutesBefore, messageTemplate: r.messageTemplate, enabled: r.enabled }))
  )
  const [regNotifEnabled, setRegNotifEnabled] = useState(initial.registrationNotificationsEnabled)
  const [regNotifEmail, setRegNotifEmail] = useState(initial.registrationNotificationEmail ?? '')
  const [paymentFailEnabled, setPaymentFailEnabled] = useState(initial.paymentFailureNotificationsEnabled)
  const [merchOrderNotifEnabled, setMerchOrderNotifEnabled] = useState(initial.merchOrderNotificationsEnabled)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  // The switches only take effect on Save — the bar says so the moment one flips.
  const [dirty, setDirty] = useState(false)
  useUnsavedChanges(dirty && !isPending)

  const usedMinutes = new Set(reminders.map((r) => r.minutesBefore))
  const availableOptions = TIMING_OPTIONS.filter((o) => !usedMinutes.has(o.minutes))

  function addReminder() {
    const first = availableOptions[0]
    if (!first) return
    setReminders((prev) => [
      ...prev,
      { key: nextKey++, minutesBefore: first.minutes, messageTemplate: DEFAULT_MESSAGES[first.minutes] ?? '', enabled: true },
    ])
  }

  function updateReminder(key: number, patch: Partial<ReminderDraft>) {
    setReminders((prev) =>
      prev.map((r) => {
        if (r.key !== key) return r
        const next = { ...r, ...patch }
        // When timing changes, swap in default message if the old message was a default
        if (patch.minutesBefore !== undefined && patch.minutesBefore !== r.minutesBefore) {
          const wasDefault = r.messageTemplate === (DEFAULT_MESSAGES[r.minutesBefore] ?? '')
          if (wasDefault) next.messageTemplate = DEFAULT_MESSAGES[patch.minutesBefore] ?? ''
        }
        return next
      })
    )
  }

  function removeReminder(key: number) {
    setReminders((prev) => prev.filter((r) => r.key !== key))
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const res = await saveNotificationSettings({
        smsGameRemindersEnabled: smsEnabled,
        reminders: reminders.map(({ minutesBefore, messageTemplate, enabled }) => ({
          minutesBefore,
          messageTemplate,
          enabled,
        })),
        emailGameRemindersEnabled: emailEnabled,
        emailReminderHoursBefore: emailHoursBefore,
        captainPrepEmailEnabled: captainPrepEnabled,
        registrationNotificationsEnabled: regNotifEnabled,
        registrationNotificationEmail: regNotifEmail.trim() || null,
        paymentFailureNotificationsEnabled: paymentFailEnabled,
        merchOrderNotificationsEnabled: merchOrderNotifEnabled,
      })
      if (res.error) {
        setError(res.error)
      } else {
        setDirty(false)
        toast.success('Notification settings saved')
      }
    })
  }

  async function handleSendTest() {
    setTestState('sending')
    setTestError(null)
    const res = await sendCaptainPrepTestEmail()
    if (res.error) {
      setTestState('error')
      setTestError(res.error)
    } else {
      setTestState('sent')
      setTimeout(() => setTestState('idle'), 4000)
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      onInput={() => setDirty(true)}
      onChange={() => setDirty(true)}
      onClick={(e) => { if ((e.target as Element).closest('button[type="button"]:not([data-no-dirty])')) setDirty(true) }}
      className="space-y-5"
    >
      {/* ── Game-day morning SMS — informational, player-controlled ── */}
      <div className="bg-white rounded-lg border p-5 space-y-2">
        <div className="flex items-start gap-3">
          <span className="text-lg leading-none mt-0.5"><InlineIcon icon={Sunrise} alone className="text-amber-500" /></span>
          <div>
            <p className="font-medium text-gray-900">Game-Day Morning SMS</p>
            <p className="text-sm text-gray-500 mt-0.5">
              A single digest message is sent each morning to players who have games that day,
              listing all of their games in one text. Fires after 7 am local time.
            </p>
            <p className="text-xs text-gray-500 mt-2">
              Controlled by each player in their profile under <span className="italic">Notification Preferences → Game Day</span>. No configuration needed here.
            </p>
          </div>
        </div>
      </div>

      {/* ── Pre-game SMS reminders — org-configured ── */}
      <div className="bg-white rounded-lg border p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg leading-none"><InlineIcon icon={AlarmClock} alone className="text-gray-500" /></span>
              <p className="font-medium text-gray-900">Pre-Game SMS Reminders</p>
            </div>
            <p className="text-sm text-gray-500 mt-0.5">
              Send a separate SMS to players a set number of minutes before each individual game.
              One message is sent per game, per configured reminder window — players with
              multiple games in a day receive one reminder per game.
            </p>
          </div>
          <Toggle checked={smsEnabled} onChange={setSmsEnabled} label="Pre-game SMS reminders" />
        </div>
      </div>

      {/* Reminders list — only shown when master toggle is on */}
      {smsEnabled && (
        <>
          <div className="space-y-3">
            {reminders.length === 0 && (
              <div className="bg-white rounded-lg border border-dashed p-6 text-center text-sm text-gray-500">
                No reminders configured. Add one below.
              </div>
            )}

            {reminders.map((reminder) => {
              const charsLeft = MAX_MESSAGE_CHARS - reminder.messageTemplate.length
              const isOverLimit = charsLeft < 0
              const isNearLimit = charsLeft >= 0 && charsLeft <= 20

              // Build options: all timing options, marking used ones (except current)
              const timingOptions = TIMING_OPTIONS.map((o) => ({
                ...o,
                disabled: o.minutes !== reminder.minutesBefore && usedMinutes.has(o.minutes),
              }))

              return (
                <div
                  key={reminder.key}
                  className={`bg-white rounded-lg border divide-y ${!reminder.enabled ? 'opacity-60' : ''}`}
                >
                  {/* Header row: timing + per-reminder toggle + delete */}
                  <div className="flex items-center gap-3 px-4 py-3">
                    <select
                      value={reminder.minutesBefore}
                      onChange={(e) => updateReminder(reminder.key, { minutesBefore: Number(e.target.value) })}
                      className="flex-1 border rounded-md px-3 py-1.5 text-sm bg-white focus:outline-none focus:ring-2"
                    >
                      {timingOptions.map((o) => (
                        <option key={o.minutes} value={o.minutes} disabled={o.disabled}>
                          {o.label}{o.disabled ? ' (in use)' : ''}
                        </option>
                      ))}
                    </select>
                    <Toggle
                      label={`Reminder ${TIMING_OPTIONS.find((o) => o.minutes === reminder.minutesBefore)?.label ?? ''} before`}
                      checked={reminder.enabled}
                      onChange={(v) => updateReminder(reminder.key, { enabled: v })}
                    />
                    <button
                      type="button"
                      onClick={() => removeReminder(reminder.key)}
                      className="press shrink-0 inline-flex items-center justify-center w-10 h-10 -m-2 rounded-md text-gray-500 hover:text-red-600 hover:bg-red-50"
                      title="Remove reminder"
                      aria-label="Remove reminder"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>

                  {/* Message textarea */}
                  <div className="px-4 py-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-gray-500">Message</label>
                      <span className={`text-xs tabular-nums ${isOverLimit ? 'text-red-600 font-semibold' : isNearLimit ? 'text-amber-700' : 'text-gray-500'}`}>
                        {reminder.messageTemplate.length}/{MAX_MESSAGE_CHARS}
                      </span>
                    </div>
                    <textarea
                      value={reminder.messageTemplate}
                      onChange={(e) => updateReminder(reminder.key, { messageTemplate: e.target.value })}
                      rows={2}
                      maxLength={MAX_MESSAGE_CHARS}
                      className={`w-full border rounded-md px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 ${
                        isOverLimit ? 'border-red-300 focus:ring-red-200' : 'focus:ring-[var(--brand-primary)]/20'
                      }`}
                      placeholder="Message sent to players…"
                    />
                    <p className="text-xs text-gray-500 mt-1">
                      Sent as: <span className="text-gray-500 italic">Your Org – League Name · {reminder.messageTemplate || '…'} · Reply STOP to unsubscribe.</span>
                    </p>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Add reminder button */}
          {availableOptions.length > 0 && (
            <button
              type="button"
              onClick={addReminder}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-dashed text-sm font-medium text-gray-500 hover:text-gray-700 hover:border-gray-300 transition-colors bg-white"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              Add reminder
            </button>
          )}

          <p className="text-xs text-gray-500">
            Only sent to players who have opted in to SMS notifications on their profile.
          </p>
        </>
      )}

      {/* ── Email game reminders ─────────────────────────────────────────── */}
      <div className="bg-white rounded-lg border divide-y">
        <div className="flex items-start justify-between gap-4 p-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg leading-none"><InlineIcon icon={Mail} alone className="text-gray-500" /></span>
              <p className="font-medium text-gray-900">Email Game Reminders</p>
            </div>
            <p className="text-sm text-gray-500 mt-0.5">
              Send each player a digest email listing all their upcoming games for a given day.
              One email per player per game day — players with multiple games receive a single combined email.
            </p>
          </div>
          <Toggle checked={emailEnabled} onChange={setEmailEnabled} label="Email game reminders" />
        </div>

        {emailEnabled && (
          <div className="px-5 py-4 space-y-1.5">
            <label className="block text-sm font-medium text-gray-700">Send timing</label>
            <select aria-label="Send timing"
              value={emailHoursBefore}
              onChange={(e) => setEmailHoursBefore(Number(e.target.value))}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] focus:border-transparent bg-white"
            >
              {EMAIL_TIMING_OPTIONS.map((o) => (
                <option key={o.hours} value={o.hours}>{o.label}</option>
              ))}
            </select>
            <p className="text-xs text-gray-500">
              Players can opt out of email reminders in their profile under{' '}
              <span className="italic">Notification Preferences</span>.
            </p>
          </div>
        )}
      </div>

      {/* ── Captain/coach prep email (48h before event) ──────────────────── */}
      <div className="bg-white rounded-lg border divide-y">
        <div className="flex items-start justify-between gap-4 p-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg leading-none"><InlineIcon icon={ClipboardList} alone className="text-gray-500" /></span>
              <p className="font-medium text-gray-900">Captain Prep Email</p>
            </div>
            <p className="text-sm text-gray-500 mt-0.5">
              Sent to team captains and coaches <strong>48 hours before</strong> an event starts.
              Includes the event details and a roster status breakdown — who&apos;s registered,
              who still needs to sign the waiver, who hasn&apos;t registered, and who&apos;s been
              invited but hasn&apos;t joined — and warns the captain when the team is below the
              event&apos;s minimum team size, plus instructions for inviting players.
            </p>
          </div>
          <Toggle checked={captainPrepEnabled} onChange={setCaptainPrepEnabled} label="Captain prep email" />
        </div>

        <div className="px-5 py-4 flex items-center gap-3 flex-wrap">
          <button
            type="button"
            data-no-dirty
            onClick={handleSendTest}
            disabled={testState === 'sending'}
            className="press min-h-10 px-3 rounded-md text-sm font-medium border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            {testState === 'sending' ? 'Sending…' : 'Send test email to me'}
          </button>
          {testState === 'sent' && (
            <span className="text-sm text-green-700">✓ Sample sent — check your inbox</span>
          )}
          {testState === 'error' && (
            <span className="text-sm text-red-600">{testError ?? 'Failed to send'}</span>
          )}
          {testState === 'idle' && (
            <span className="text-xs text-gray-500">Sends a sample to your admin email address.</span>
          )}
        </div>
      </div>

      {/* ── Admin registration notifications ───────────────────────────── */}
      <div className="bg-white rounded-lg border divide-y">
        {/* Header row */}
        <div className="flex items-start justify-between gap-4 p-5">
          <div>
            <p className="font-medium text-gray-900">Registration Notifications</p>
            <p className="text-sm text-gray-500 mt-0.5">
              Send an email to admins whenever a player completes a registration.
            </p>
          </div>
          <Toggle checked={regNotifEnabled} onChange={setRegNotifEnabled} label="Registration notifications" />
        </div>

        {/* Recipient row — only when enabled */}
        {regNotifEnabled && (
          <div className="px-5 py-4 space-y-1.5">
            <label className="block text-sm font-medium text-gray-700">
              Recipient email
            </label>
            <input aria-label="Recipient email"
              type="email"
              value={regNotifEmail}
              onChange={(e) => setRegNotifEmail(e.target.value)}
              placeholder="Leave blank to notify all Org Admins"
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] focus:border-transparent"
            />
            <p className="text-xs text-gray-500">
              {regNotifEmail.trim()
                ? `Notifications will go to ${regNotifEmail.trim()}.`
                : 'Notifications will go to all Org Admin members.'}
            </p>
          </div>
        )}
      </div>

      {/* ── Payment failure alerts ─────────────────────────────────────── */}
      <div className="bg-white rounded-lg border">
        <div className="flex items-start justify-between gap-4 p-5">
          <div>
            <p className="font-medium text-gray-900">Payment Failure Alerts</p>
            <p className="text-sm text-gray-500 mt-0.5">
              Notify Org Admins (in-app and by email) whenever a player&apos;s or team&apos;s
              Stripe payment fails.
            </p>
          </div>
          <Toggle checked={paymentFailEnabled} onChange={setPaymentFailEnabled} label="Payment failure alerts" />
        </div>
      </div>

      {/* ── Merchandise order notifications ────────────────────────────── */}
      <div className="bg-white rounded-lg border">
        <div className="flex items-start justify-between gap-4 p-5">
          <div>
            <p className="font-medium text-gray-900">Merchandise Order Notifications</p>
            <p className="text-sm text-gray-500 mt-0.5">
              Send an email to admins whenever a merchandise order is paid — from the shop or
              during event registration — so orders can be fulfilled promptly. Uses the same
              recipient setting as Registration Notifications.
            </p>
          </div>
          <Toggle checked={merchOrderNotifEnabled} onChange={setMerchOrderNotifEnabled} label="Merchandise order notifications" />
        </div>
      </div>

      <SaveBar dirty={dirty} saving={isPending} error={error} label="Save" />
    </form>
  )
}
