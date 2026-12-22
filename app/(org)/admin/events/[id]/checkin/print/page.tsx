import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { PrintQrCode } from '@/components/checkin/print-qr-code'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Check-in sheet' }

function formatSessionLabel(scheduledAt: string, timezone: string): string {
  return new Date(scheduledAt).toLocaleString('en-CA', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
  })
}

export default async function CheckInPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ type?: string; sessionId?: string }>
}) {
  const { id } = await params
  const { type, sessionId } = await searchParams
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin', 'league_admin'])
  const db = createServiceRoleClient()

  // Determine the public-facing origin from request headers
  const host = headersList.get('host') ?? 'localhost:3000'
  const protocol = host.startsWith('localhost') ? 'http' : 'https'
  const origin = `${protocol}://${host}`

  const [leagueRes, brandingRes, orgRes] = await Promise.all([

    db.from('leagues').select('id, name, event_type').eq('id', id).eq('organization_id', org.id).single(),

    db.from('org_branding').select('timezone').eq('organization_id', org.id).single(),

    db.from('organizations').select('name').eq('id', org.id).single(),
  ])

  const league = leagueRes.data
  if (!league) notFound()

  const timezone = brandingRes.data?.timezone ?? 'America/Toronto'
  const orgName: string = orgRes.data?.name ?? org.slug

  const isSessionType = type === 'session' && sessionId

  // For session-based QR
  let sessionLabel: string | null = null
  let checkinUrl: string

  if (isSessionType) {

    const { data: session } = await db
      .from('event_sessions')
      .select('id, scheduled_at')
      .eq('id', sessionId)
      .eq('organization_id', org.id)
      .single()

    if (!session) notFound()
    sessionLabel = formatSessionLabel(session.scheduled_at, timezone)
    checkinUrl = `${origin}/checkin/session/${sessionId}`
  } else {
    checkinUrl = `${origin}/checkin/event/${id}`
  }

  return (
    <>
      {/* Print CSS */}
      <style>{`
        @media print {
          @page { size: letter portrait; margin: 0.5in; }
          body { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        }
      `}</style>

      <div className="min-h-dvh bg-gray-50 px-6 py-8 print:bg-white print:p-0">
        <PrintQrCode
          checkinUrl={checkinUrl}
          eventName={league.name}
          sessionLabel={sessionLabel}
          orgName={orgName}
        />
      </div>
    </>
  )
}
