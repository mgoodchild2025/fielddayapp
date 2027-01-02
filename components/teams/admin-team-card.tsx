'use client'

import { TriangleAlert } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { useState } from 'react'
import { TeamAvatar } from '@/components/ui/team-avatar'
import { AdminEditTeamForm } from '@/components/teams/admin-edit-team-form'
import { DeleteTeamButton } from '@/components/teams/delete-team-button'
import { InvitePlayersZone } from '@/components/teams/invite-players-zone'
import { RosterManager } from '@/components/teams/roster-manager'
import type { ActiveMember, PendingInvite } from '@/components/teams/roster-manager'
import { PendingJoinRequests } from '@/components/teams/pending-join-requests'
import { RosterNotesSection } from '@/components/teams/roster-notes-section'
import type { RosterNote } from '@/actions/roster-notes'
import { Collapse } from '@/components/ui/collapse'
import { formatDollars } from '@/lib/money'

interface JoinRequest {
  id: string
  playerName: string
  playerEmail: string
  message: string | null
  createdAt: string
}

interface Props {
  leagueId: string
  leagueSlug: string
  leagueHasWaiver: boolean
  positions: string[]
  isOrgAdmin: boolean
  team: {
    id: string
    name: string
    color: string | null
    logo_url: string | null
    team_code: string | null
  }
  captainName: string | null
  /** Per-team events only: team fee status, plus whether anyone leads the team. */
  fee: {
    state: 'paid' | 'pending' | 'none'
    amountCents: number | null
    currency: string
    hasCaptain: boolean
  } | null
  initialMembers: ActiveMember[]
  initialInvites: PendingInvite[]
  joinRequests: JoinRequest[]
  rosterNotes: RosterNote[]
}

export function AdminTeamCard({
  leagueId,
  leagueSlug,
  leagueHasWaiver,
  positions,
  isOrgAdmin,
  team,
  captainName,
  fee,
  initialMembers,
  initialInvites,
  joinRequests,
  rosterNotes,
}: Props) {
  const [expanded, setExpanded] = useState(false)

  const playerCount  = initialMembers.length
  const inviteCount  = initialInvites.length
  const joinReqCount = joinRequests.length
  const waiverCount  = leagueHasWaiver
    ? initialMembers.filter((m) => m.waiverStatus === 'signed').length
    : null

  const hasAttention = inviteCount > 0 || joinReqCount > 0

  return (
    <div className="bg-white rounded-lg border overflow-hidden">
      {/* ── Collapsed header — always visible ── */}
      <div
        className="px-4 py-3 cursor-pointer hover:bg-gray-50 transition-colors select-none"
        onClick={() => setExpanded((v) => !v)}
        role="button"
        aria-expanded={expanded}
      >
        {/* Row 1: Chevron + Avatar + Name + Edit/Delete */}
        <div className="flex items-center gap-3">
          {/* Chevron */}
          <svg
            className={`w-4 h-4 text-gray-400 shrink-0 transition-transform duration-200 ${expanded ? 'rotate-90' : ''}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>

          <TeamAvatar logoUrl={team.logo_url ?? null} color={team.color} name={team.name} size="sm" />

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="font-semibold text-gray-900 text-sm leading-tight truncate">{team.name}</p>
              {fee && (
                fee.state === 'paid' ? (
                  <span
                    className="shrink-0 px-1.5 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-700"
                    title={fee.amountCents != null ? `Team fee ${formatDollars(fee.amountCents)} ${fee.currency} received` : 'Team fee received'}
                  >
                    Fee paid
                  </span>
                ) : (
                  <span
                    className="shrink-0 px-1.5 py-0.5 rounded-full text-xs font-semibold bg-yellow-100 text-yellow-700"
                    title={fee.state === 'pending' ? 'Team fee pending' : 'Team fee not received'}
                  >
                    {fee.state === 'pending' ? 'Fee pending' : 'Fee unpaid'}
                  </span>
                )
              )}
            </div>
            {captainName && (
              <p className="text-xs text-gray-500 truncate">Captain: {captainName}</p>
            )}
            {/* A paid team with nobody leading it: if a captain signs up on their own
                they create a SECOND team and get charged again. Assign one here. */}
            {fee?.state === 'paid' && !fee.hasCaptain && (
              <p className="text-xs text-amber-700 mt-0.5">
                <InlineIcon icon={TriangleAlert} />Fee paid, but no captain yet — assign one below, or a captain who registers on their own will create a second team and be charged again.
              </p>
            )}
          </div>

          {/* Edit / Delete — always visible, stop propagation so they don't toggle card */}
          {isOrgAdmin && (
            <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
              <AdminEditTeamForm
                team={{ id: team.id, name: team.name, color: team.color, logo_url: team.logo_url ?? null }}
                leagueId={leagueId}
              />
              <DeleteTeamButton teamId={team.id} teamName={team.name} leagueId={leagueId} />
            </div>
          )}
        </div>

        {/* Row 2: Summary pills — wraps freely, indented to align with team name */}
        <div className="flex items-center gap-1.5 flex-wrap mt-2 pl-7" onClick={(e) => e.stopPropagation()}>
          {/* Players */}
          <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-medium">
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a4 4 0 00-5-3.87M9 20H4v-2a4 4 0 015-3.87m6-4a4 4 0 11-8 0 4 4 0 018 0z" />
            </svg>
            {playerCount}
          </span>

          {/* Pending invites */}
          {inviteCount > 0 && (
            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              {inviteCount} pending
            </span>
          )}

          {/* Join requests */}
          {joinReqCount > 0 && (
            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
              </svg>
              {joinReqCount} request{joinReqCount !== 1 ? 's' : ''}
            </span>
          )}

          {/* Waivers */}
          {waiverCount !== null && (
            <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium ${
              waiverCount === playerCount && playerCount > 0
                ? 'bg-green-100 text-green-700'
                : waiverCount > 0
                ? 'bg-amber-100 text-amber-700'
                : 'bg-gray-100 text-gray-600'
            }`}>
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              {waiverCount}/{playerCount} waivers
            </span>
          )}
        </div>
      </div>

      {/* ── Expanded body ── */}
      <Collapse open={expanded} className="border-t">
        
          {/* 1. Invite players — join link + email invite */}
          <InvitePlayersZone teamId={team.id} teamCode={team.team_code ?? null} />

          {/* 2. Pending join requests */}
          {joinRequests.length > 0 && (
            <div className="px-4 py-3 border-b">
              <PendingJoinRequests teamId={team.id} initialRequests={joinRequests} />
            </div>
          )}

          {/* 3. Roster plan — who you expect to join (unregistered) */}
          <div className="border-b">
            <RosterNotesSection
              teamId={team.id}
              initialNotes={rosterNotes}
              leagueSlug={leagueSlug}
            />
          </div>

          {/* 4. Active roster + pending invites */}
          <div className="px-4 py-4">
            <RosterManager
              teamId={team.id}
              leagueId={leagueId}
              leagueSlug={leagueSlug}
              leagueHasWaiver={leagueHasWaiver}
              positions={positions}
              initialMembers={initialMembers}
              initialInvites={initialInvites}
            />
          </div>
      </Collapse>
    </div>
  )
}
