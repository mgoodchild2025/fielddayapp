'use client'

import { Handshake, Lock, Trophy, UserPlus } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { formatDollars } from '@/lib/money'

interface Props {
  leagueName: string
  priceCents: number
  teamsAtCapacity?: boolean
  /** Set when the event takes free agents: what one pays ("$90 + HST 13%", or "free"). */
  freeAgentPrice?: string | null
  /** Already on a team (accepted an invite): they can't also be starting one. */
  hideCaptain?: boolean
  /** Invite-only event reached without an invite: signing up as a free agent is the only way in. */
  freeAgentOnly?: boolean
  /** A choice is being saved. */
  busy?: boolean
  onSelect: (role: 'captain' | 'player' | 'free_agent') => void
}

export function Step0RoleSelect({ leagueName, priceCents, teamsAtCapacity = false, freeAgentPrice = null, hideCaptain = false, freeAgentOnly = false, busy = false, onSelect }: Props) {
  const price = priceCents > 0 ? formatDollars(priceCents) : null

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg border p-5">
        <h2 className="font-semibold text-lg mb-1">How are you registering?</h2>
        <p className="text-sm text-gray-500 mb-5">
          {price
            ? `This event charges ${price} per team. Captains handle payment for their whole roster.`
            : 'Tell us your role so we can guide you through the right steps.'}
        </p>

        <div className="space-y-3">
          {!hideCaptain && !freeAgentOnly && <div
            className={`w-full text-left rounded-lg border-2 p-4 transition-colors ${
              teamsAtCapacity
                ? 'border-gray-200 bg-gray-50 opacity-60 cursor-not-allowed'
                : 'hover:border-current cursor-pointer'
            }`}
            style={teamsAtCapacity ? undefined : { borderColor: 'var(--brand-primary)' }}
            onClick={teamsAtCapacity ? undefined : () => onSelect('captain')}
            role="button"
            aria-disabled={teamsAtCapacity}
          >
            <div className="flex items-start gap-3">
              <div
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-white text-lg mt-0.5"
                style={{ backgroundColor: teamsAtCapacity ? '#9ca3af' : 'var(--brand-primary)' }}
              >
                <InlineIcon icon={Trophy} alone />
              </div>
              <div>
                <p className="font-semibold">I&apos;m a captain</p>
                {teamsAtCapacity ? (
                  <p className="text-sm text-amber-700 mt-0.5 font-medium">
                    <InlineIcon icon={Lock} />Teams are full — no new teams are being accepted
                  </p>
                ) : (
                  <p className="text-sm text-gray-500 mt-0.5">
                    I&apos;m registering my team.
                    {price && ` I'll pay the ${price} team fee after setting up my roster.`}
                  </p>
                )}
              </div>
            </div>
          </div>}

          {!freeAgentOnly && <button
            type="button"
            disabled={busy}
            onClick={() => onSelect('player')}
            className="w-full text-left rounded-lg border-2 border-gray-200 p-4 hover:border-gray-400 transition-colors"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center shrink-0 text-lg mt-0.5">
                <InlineIcon icon={UserPlus} alone className="text-brand-ink" />
              </div>
              <div>
                <p className="font-semibold">I&apos;m a player</p>
                <p className="text-sm text-gray-500 mt-0.5">
                  {hideCaptain
                    ? 'I’m part of the team. My team’s fee covers me.'
                    : freeAgentPrice
                      ? 'I have a team, and my team’s fee covers me.'
                      : <>I have a team code, want to request to join a team, or I&apos;ll find one later.</>}
                </p>
              </div>
            </div>
          </button>}

          {freeAgentPrice && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSelect('free_agent')}
              className="w-full text-left rounded-lg border-2 border-gray-200 p-4 hover:border-gray-400 transition-colors"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center shrink-0 text-lg mt-0.5">
                  <InlineIcon icon={Handshake} alone className="text-brand-ink" />
                </div>
                <div>
                  <p className="font-semibold">I&apos;m a free agent <span className="font-normal text-gray-600">· {freeAgentPrice}</span></p>
                  <p className="text-sm text-gray-500 mt-0.5">
                    {hideCaptain
                      ? 'I’m joining this team on my own and pay my own fee.'
                      : 'I’m signing up on my own and pay my own fee. I’ll be placed on a team, or join one with a code.'}
                  </p>
                </div>
              </div>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
