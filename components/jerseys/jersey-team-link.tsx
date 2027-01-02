import Link from 'next/link'
import { Shirt } from 'lucide-react'
import { teamJerseyStatus, type JerseyStatusInput } from '@/lib/jersey-team-status'

/**
 * The way in from the team page: what the viewer should do next, or nothing
 * when there's no order and nothing to order. Never breaks the team page.
 */
export async function JerseyTeamLink(props: JerseyStatusInput) {
  const status = await teamJerseyStatus(props)
  if (!status) return null
  const { text, urgent } = status
  return (
    <Link href={`/teams/${props.teamId}/jerseys`} className="press mt-4 flex min-h-14 items-center gap-3 rounded-xl border bg-white px-4 py-3 hover:bg-gray-50">
      <Shirt className="h-5 w-5 shrink-0 text-gray-500" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-900">Team jerseys</span>
        <span className={`block text-sm ${urgent ? 'font-medium text-brand-ink' : 'text-gray-500'}`}>{text}</span>
      </span>
      <span aria-hidden="true" className="text-gray-400">→</span>
    </Link>
  )
}
