import { Printer, TriangleAlert } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { headers } from 'next/headers'
import { PrintLink } from '@/components/print/print-link'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { sanitizeRichText } from '@/lib/sanitize-html'
import type { Metadata } from 'next'
import { requireEventAdmin } from '@/lib/auth'

export const metadata: Metadata = { title: 'Waiver signature' }

function isHtml(str: string): boolean {
  return /<[a-z][\s\S]*>/i.test(str?.trim() ?? '')
}

export default async function WaiverSignaturePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireEventAdmin(org, { waiverSignature: id })
  const db = createServiceRoleClient()


  const { data: sig } = await db
    .from('waiver_signatures')
    .select(`
      id, signed_at, signature_name, ip_address, guardian_relationship,
      league_name, team_name,
      guest_name, guest_email,
      player:profiles!waiver_signatures_user_id_fkey(full_name, email, phone),
      waiver:waivers!waiver_signatures_waiver_id_fkey(id, title, version, content),
      league:leagues!waiver_signatures_league_id_fkey(id, name, slug)
    `)
    .eq('id', id)
    .eq('organization_id', org.id)
    .single()

  if (!sig) notFound()

  const { data: branding } = await db
    .from('org_branding')
    .select('timezone')
    .eq('organization_id', org.id)
    .single()
  const timezone = branding?.timezone ?? 'America/Toronto'

  const playerProfile = Array.isArray(sig.player) ? sig.player[0] : sig.player
  const waiver = Array.isArray(sig.waiver) ? sig.waiver[0] : sig.waiver
  const league = Array.isArray(sig.league) ? sig.league[0] : sig.league
  const isGuardian = !!sig.guardian_relationship
  const guardianLabel = sig.guardian_relationship === 'legal_guardian' ? 'Legal Guardian' : 'Parent'
  const contentIsHtml = isHtml(waiver?.content ?? '')
  // Prefer the FK-joined league name; fall back to the denormalized text field (survives deletion)
  const eventName = league?.name ?? sig.league_name ?? null
  const teamName: string | null = sig.team_name ?? null
  // For guest-signed waivers user_id is null — fall back to guest_name / guest_email
  const player = {
    full_name: playerProfile?.full_name ?? sig.guest_name ?? null,
    email: playerProfile?.email ?? sig.guest_email ?? null,
    phone: playerProfile?.phone ?? null,
  }
  const isGuestSig = !playerProfile && (sig.guest_email || sig.guest_name)

  return (
    <div className="max-w-3xl">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <Link href="/admin/settings/waivers/signatures" className="text-sm text-gray-500 hover:text-gray-700">
            ← Signed Waivers
          </Link>
          <h1 className="text-2xl font-bold mt-1">{waiver?.title ?? 'Waiver'}</h1>
        </div>
        <PrintLink
          href={`/admin/settings/waivers/signatures/${id}/print`}
          className="shrink-0 flex items-center gap-1.5 text-sm font-medium px-3 py-1.5 rounded-md border hover:bg-gray-50 transition-colors mt-6"
          style={{ color: 'var(--brand-primary-ink, var(--brand-primary))', borderColor: 'var(--brand-primary)' }}
        >
          <InlineIcon icon={Printer} alone />Print / Save as PDF
        </PrintLink>
      </div>

      {/* Guardian notice banner */}
      {isGuardian && (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 flex gap-3">
          <span className="text-amber-700 text-lg leading-none mt-0.5"><InlineIcon icon={TriangleAlert} alone /></span>
          <div className="text-sm text-amber-800">
            <p className="font-semibold">Guardian-signed waiver</p>
            <p className="mt-0.5 text-amber-700">
              {player?.full_name ?? 'This player'} was under 18 at the time of registration.
              This waiver was signed by their {guardianLabel.toLowerCase()}.
            </p>
          </div>
        </div>
      )}

      {/* Signature metadata */}
      <div className="bg-white rounded-lg border p-5 mb-6 space-y-3">
        <h2 className="font-semibold text-sm uppercase tracking-wide text-gray-500">Signature Record</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
          <div>
            <dt className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-0.5">
              Player
              {isGuestSig && (
                <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-gray-100 text-gray-600 normal-case tracking-normal">
                  Guest
                </span>
              )}
            </dt>
            <dd className="font-medium">{player.full_name ?? '—'}</dd>
            {player.email && <dd className="text-gray-500 text-xs">{player.email}</dd>}
            {player.phone && <dd className="text-gray-500 text-xs">{player.phone}</dd>}
          </div>
          <div>
            <dt className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-0.5">Event</dt>
            <dd>
              {league ? (
                <Link
                  href={`/admin/events/${league.id}`}
                  className="font-medium hover:underline"
                  style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}
                >
                  {eventName}
                </Link>
              ) : eventName ? (
                <span className="font-medium">{eventName}</span>
              ) : (
                <span className="text-gray-500">—</span>
              )}
            </dd>
          </div>
          {teamName && (
            <div>
              <dt className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-0.5">Team</dt>
              <dd className="font-medium">{teamName}</dd>
            </div>
          )}
          <div>
            <dt className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-0.5">Signed At</dt>
            <dd className="font-medium">
              {new Date(sig.signed_at ?? Date.now()).toLocaleDateString('en-CA', {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                timeZone: timezone,
              })}
            </dd>
            <dd className="text-gray-500 text-xs">
              {new Date(sig.signed_at ?? Date.now()).toLocaleTimeString('en-CA', {
                hour: 'numeric',
                minute: '2-digit',
                second: '2-digit',
                timeZone: timezone,
                timeZoneName: 'short',
              })}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-0.5">
              {isGuardian ? 'Guardian Signature' : 'Signature'}
            </dt>
            <dd className="font-medium italic text-lg" style={{ fontFamily: 'Georgia, serif' }}>
              {sig.signature_name}
            </dd>
            {isGuardian && (
              <dd className="text-xs text-amber-700 mt-0.5">{guardianLabel}</dd>
            )}
          </div>
          {sig.ip_address && (
            <div>
              <dt className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-0.5">IP Address</dt>
              <dd className="text-gray-600 font-mono text-xs">{sig.ip_address}</dd>
            </div>
          )}
          {waiver?.version && (
            <div>
              <dt className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-0.5">Waiver Version</dt>
              <dd className="text-gray-600">v{waiver.version}</dd>
            </div>
          )}
        </dl>
      </div>

      {/* Waiver text as it was when signed */}
      <div className="bg-white rounded-lg border p-5">
        <h2 className="font-semibold mb-3">{waiver?.title}</h2>
        <div className="border rounded-md p-4 bg-gray-50 max-h-[600px] overflow-y-auto">
          {contentIsHtml ? (
            <div
              className="prose prose-sm max-w-none text-gray-700"
              dangerouslySetInnerHTML={{ __html: sanitizeRichText(waiver?.content ?? '') }}
            />
          ) : (
            <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
              {waiver?.content ?? '—'}
            </p>
          )}
        </div>
        <div className="mt-4 pt-4 border-t flex items-center justify-between">
          <div>
            <p className="text-xs text-gray-500 uppercase tracking-wide font-medium">
              {isGuardian ? `Agreed & signed by ${guardianLabel}` : 'Agreed & signed by'}
            </p>
            <p className="font-semibold italic text-base mt-0.5" style={{ fontFamily: 'Georgia, serif' }}>
              {sig.signature_name}
            </p>
            {isGuardian && player?.full_name && (
              <p className="text-xs text-gray-500 mt-0.5">on behalf of {player.full_name}</p>
            )}
          </div>
          <div className="text-right text-xs text-gray-500">
            <p>{new Date(sig.signed_at ?? Date.now()).toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric', timeZone: timezone })}</p>
            <p>{new Date(sig.signed_at ?? Date.now()).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: timezone })}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
