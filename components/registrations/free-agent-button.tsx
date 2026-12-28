'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { setFreeAgent } from '@/actions/free-agents'
import { safeAction } from '@/lib/action-errors'
import { confirmAction } from '@/components/ui/confirm-dialog'

/** Mark a registered player as a free agent (they pay their own fee), or undo it. */
export function FreeAgentButton({ registrationId, playerName, on, feeLabel }: {
  registrationId: string
  playerName: string
  on: boolean
  feeLabel: string
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  async function handle() {
    const ok = await confirmAction(on
      ? { title: `${playerName} isn't a free agent?`, message: 'Their team’s fee covers them again, and anything they still owe is removed.', confirmLabel: 'Change' }
      : { title: `Make ${playerName} a free agent?`, message: `They'll owe the ${feeLabel} free agent fee, on top of their team's fee, and get an alert with a link to pay.`, confirmLabel: 'Make free agent' })
    if (!ok) return
    startTransition(async () => {
      const res = await safeAction(setFreeAgent({ registrationId, on: !on }))
      if (res.error) { toast.error(res.error); return }
      toast.success(on ? `${playerName} is no longer a free agent` : `${playerName} is a free agent`)
      router.refresh()
    })
  }

  return (
    <button type="button" onClick={handle} disabled={pending} className="press min-h-10 whitespace-nowrap text-xs font-medium text-brand-ink hover:underline disabled:opacity-60">
      {pending ? 'Saving…' : on ? 'Not a free agent' : 'Free agent'}
    </button>
  )
}
