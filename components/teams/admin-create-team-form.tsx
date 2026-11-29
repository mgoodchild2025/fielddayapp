'use client'

import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { adminCreateTeam } from '@/actions/teams'
import { toast } from 'sonner'
import { safeAction } from '@/lib/action-errors'
import type { PastTeam } from '@/lib/team-carryover'

const schema = z.object({
  name: z.string().min(2, 'Name required'),
  color: z.string().optional(),
})

type FormData = z.infer<typeof schema>

const PRESET_COLORS = [
  '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899',
  '#000000', '#6b7280',
]

interface RegisteredPlayer {
  userId: string
  name: string
  email: string
}

interface Props {
  leagueId: string
  registeredPlayers?: RegisteredPlayer[]
  /** Unmatched slot labels from template schedule (e.g. ["Team 1", "Team 2"]) */
  slotLabels?: string[]
  /** Called after a team is created (the phone sheet closes itself). */
  onCreated?: () => void
  /** Teams from the org's other events — "Copy from a past team". */
  pastTeams?: PastTeam[]
}

export function AdminCreateTeamForm({ leagueId, registeredPlayers = [], slotLabels = [], onCreated, pastTeams = [] }: Props) {
  const [fromTeamId, setFromTeamId] = useState('')
  const fromTeam = pastTeams.find((t) => t.id === fromTeamId) ?? null
  // Last time's captain, offered even if they haven't registered for this event yet.
  const pastCaptain = fromTeam?.captainUserId && !registeredPlayers.some((p) => p.userId === fromTeam.captainUserId)
    ? { userId: fromTeam.captainUserId, name: fromTeam.captainName ?? 'Last captain' }
    : null
  // Past teams grouped by event (newest event first), for the picker's optgroups.
  const pastByEvent: [string, PastTeam[]][] = []
  for (const t of pastTeams) {
    const group = pastByEvent.find(([e]) => e === t.eventName)
    if (group) group[1].push(t)
    else pastByEvent.push([t.eventName, [t]])
  }
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedColor, setSelectedColor] = useState<string>('')
  const [captainUserId, setCaptainUserId] = useState<string>('')
  const [slotLabel, setSlotLabel] = useState<string>('')

  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  async function onSubmit(data: FormData) {
    setLoading(true)
    setError(null)
    const result = await safeAction(adminCreateTeam({
      leagueId,
      ...data,
      color: selectedColor || undefined,
      captainUserId: captainUserId || undefined,
      slotLabel: slotLabel || undefined,
      fromTeamId: fromTeamId || undefined,
    }))
    if (result.error) {
      setError(result.error)
    } else {
      toast.success('Team created')
      reset()
      setSelectedColor('')
      setCaptainUserId('')
      setSlotLabel('')
      setFromTeamId('')
      onCreated?.()
    }
    setLoading(false)
  }

  return (
    <div className="bg-white rounded-lg border p-5">
      <h3 className="font-semibold text-sm mb-4">Add Team</h3>

      {error && <p role="alert" className="text-red-600 text-xs mb-3">{error}</p>}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
        {pastTeams.length > 0 && (
          <div>
            <label htmlFor={`copy-team-${leagueId}`} className="block text-xs font-medium text-gray-600 mb-1">
              Copy from a past team <span className="text-gray-500 font-normal">(optional)</span>
            </label>
            <select
              id={`copy-team-${leagueId}`}
              value={fromTeamId}
              onChange={(e) => {
                const t = pastTeams.find((p) => p.id === e.target.value) ?? null
                setFromTeamId(t?.id ?? '')
                if (t) {
                  setValue('name', t.name, { shouldValidate: true })
                  setSelectedColor(t.color ?? '')
                  if (t.captainUserId) setCaptainUserId(t.captainUserId)
                }
              }}
              className="w-full border rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-offset-0"
            >
              <option value="">— New team —</option>
              {pastByEvent.map(([event, teams]) => (
                <optgroup key={event} label={event}>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name} · {t.playerCount === 1 ? '1 player' : `${t.playerCount} players`}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            {fromTeam && (
              <p className="fd-fade-in text-xs text-gray-500 mt-1">
                Same name, colour and logo. {fromTeam.playerCount === 1 ? 'Its player goes on the roster plan as a returning player, ready to invite.' : `Its ${fromTeam.playerCount} players go on the roster plan as returning players, ready to invite.`}
              </p>
            )}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Team Name</label>
          <input aria-label="Team Name"
            {...register('name')}
            type="text"
            placeholder="e.g. The Spikers"
            className="w-full border rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-offset-0"
          />
          {errors.name && <p role="alert" className="text-red-600 text-xs mt-1">{errors.name.message}</p>}
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Colour</label>
          {/* 40px targets around a 28px swatch. */}
          <div className="flex items-center gap-1 flex-wrap">
            {PRESET_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setSelectedColor(selectedColor === c ? '' : c)}
                aria-pressed={selectedColor === c}
                aria-label={`Colour ${c}`}
                title={c}
                className="press w-10 h-10 inline-flex items-center justify-center rounded-full"
              >
                <span
                  className="w-7 h-7 rounded-full border-2"
                  style={{
                    backgroundColor: c,
                    borderColor: selectedColor === c ? 'white' : 'transparent',
                    boxShadow: selectedColor === c ? `0 0 0 2px ${c}` : 'none',
                  }}
                />
              </button>
            ))}
            {/* Custom colour: the real input covers the swatch (iOS won't open
                a zero-size colour input from its label). */}
            <label
              className="relative w-10 h-10 inline-flex items-center justify-center cursor-pointer"
              title="Custom colour"
            >
              <span className="w-7 h-7 rounded-full border-2 border-dashed border-gray-300 flex items-center justify-center text-gray-500 text-sm leading-none">+</span>
              <input
                type="color"
                aria-label="Custom colour"
                value={selectedColor || '#3b82f6'}
                onChange={(e) => setSelectedColor(e.target.value)}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </label>
            {/* Preview swatch */}
            {selectedColor && (
              <div
                className="w-6 h-6 rounded-full border"
                style={{ backgroundColor: selectedColor }}
                title={selectedColor}
              />
            )}
          </div>
        </div>

        {slotLabels.length > 0 && (
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              Map to schedule slot <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <select aria-label="Map to schedule slot (optional)"
              value={slotLabel}
              onChange={(e) => setSlotLabel(e.target.value)}
              className="w-full border rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-offset-0"
            >
              <option value="">— Don&apos;t map yet —</option>
              {slotLabels.map((label) => (
                <option key={label} value={label}>{label}</option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-1">
              All games scheduled for this slot will be reassigned to the new team.
            </p>
          </div>
        )}

        {(registeredPlayers.length > 0 || pastCaptain) && (
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              Captain <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <select aria-label="Captain (optional)"
              value={captainUserId}
              onChange={(e) => setCaptainUserId(e.target.value)}
              className="w-full border rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-offset-0"
            >
              <option value="">Assign later</option>
              {pastCaptain && (
                <option value={pastCaptain.userId}>{pastCaptain.name} · captain last time</option>
              )}
              {registeredPlayers.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name}{p.email ? ` · ${p.email}` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2 rounded text-sm font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          {loading ? 'Creating…' : 'Create Team'}
        </button>
      </form>
    </div>
  )
}
