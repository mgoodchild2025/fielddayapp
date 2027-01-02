'use client'

import { Hourglass } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { CheckinResultIcon, type CheckinIcon } from '@/components/checkin/checkin-result-icon'
import { useState, useTransition } from 'react'
import Link from 'next/link'
import { checkInSelfForSession } from '@/actions/checkin'
import { unlockAudio, playCheckinSound } from '@/lib/audio'

type State =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'done'; icon: CheckinIcon; heading: string; body: string; success: boolean; retry?: boolean }

interface Props {
  sessionId: string
  leagueName: string
  sessionLabel: string
  playerName: string
  timezone: string
  checkinSound: string | null
}

export function SelfCheckinSessionClient({
  sessionId,
  leagueName,
  sessionLabel,
  playerName,
  timezone,
  checkinSound,
}: Props) {
  const [state, setState] = useState<State>({ phase: 'idle' })
  const [, startTransition] = useTransition()

  function handleCheckin() {
    unlockAudio()
    setState({ phase: 'loading' })

    startTransition(async () => {
      // A dropped connection at the door used to leave the spinner up for good
      // — show the failure and let them try again.
      let result: Awaited<ReturnType<typeof checkInSelfForSession>>
      try {
        result = await checkInSelfForSession(sessionId)
      } catch {
        setState({ phase: 'done', icon: 'offline', heading: "Couldn't reach the server", body: 'Check your connection and try again.', success: false, retry: true })
        return
      }

      let icon: CheckinIcon
      let heading: string
      let body: string
      let success = false
      let retry = false

      if (result.status === 'success') {
        icon = 'done'
        heading = "You're checked in!"
        body = `Welcome, ${result.playerName}. See you out there!`
        success = true
        playCheckinSound(checkinSound)
      } else if (result.status === 'already_checked_in') {
        const time = new Date(result.checkedInAt).toLocaleTimeString('en-CA', {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: timezone,
        })
        icon = 'done'
        heading = 'Already checked in'
        body = `${result.playerName}, you checked in at ${time}. You're all set!`
      } else if (result.status === 'not_registered') {
        icon = 'refused'
        heading = 'Not registered for this session'
        body = result.playerName
          ? `${result.playerName}, you haven't joined this session yet. Register on the event page first.`
          : "You haven't joined this session yet. Register on the event page first."
      } else {
        icon = 'problem'
        heading = 'Something went wrong'
        body = 'Try again, or see the event staff.'
        retry = true
      }

      setState({ phase: 'done', icon, heading, body, success, retry })
    })
  }

  return (
    <div className="w-full max-w-sm">
      {/* Always mounted, so the outcome is announced. */}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {state.phase === 'loading' ? 'Checking you in…' : state.phase === 'done' ? `${state.heading}. ${state.body}` : ''}
      </p>

      {/* Pre-tap: prompt card */}
      {state.phase === 'idle' && (
        <div className="bg-white rounded-2xl border shadow-sm p-8 text-center space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-gray-500 mb-1">{leagueName}</p>
            <p className="text-sm text-gray-500">{sessionLabel}</p>
            <p className="text-lg font-semibold text-gray-800 mt-2">Welcome, {playerName}</p>
          </div>
          <button
            onClick={handleCheckin}
            className="w-full py-4 rounded-xl text-lg font-bold text-white transition-opacity hover:opacity-90 active:opacity-75 active:opacity-75"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            ✓ Tap to Check In
          </button>
        </div>
      )}

      {/* Loading */}
      {state.phase === 'loading' && (
        <div className="bg-white rounded-2xl border shadow-sm p-8 text-center space-y-4">
          <div className="text-4xl motion-safe:animate-pulse"><InlineIcon icon={Hourglass} alone className="text-gray-400" /></div>
          <p className="text-sm text-gray-500">Checking you in…</p>
        </div>
      )}

      {/* Result */}
      {state.phase === 'done' && (
        <div className="fd-step-in bg-white rounded-2xl border shadow-sm p-8 text-center space-y-4">
          <div className="text-5xl"><span className={`inline-block ${state.success ? 'fd-check-pop' : ''}`}><CheckinResultIcon icon={state.icon} /></span></div>
          <div>
            <h1 className={`text-xl font-bold ${state.success ? 'text-green-700' : 'text-gray-800'}`}>
              {state.heading}
            </h1>
            <p className="text-sm text-gray-500 mt-1 leading-relaxed">{state.body}</p>
          </div>
          {state.retry && (
            <button
              type="button"
              onClick={handleCheckin}
              className="press w-full min-h-11 rounded-xl text-base font-semibold bg-brand-primary text-on-brand"
            >
              Try again
            </button>
          )}
          <div className="pt-2 border-t border-gray-100">
            <p className="text-xs font-medium text-gray-700">{leagueName}</p>
            <p className="text-xs text-gray-500 mt-0.5">{sessionLabel}</p>
          </div>
          <Link
            href="/schedule"
            className="inline-block mt-2 text-sm font-medium hover:underline"
            style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}
          >
            Go to My Games →
          </Link>
        </div>
      )}

    </div>
  )
}
