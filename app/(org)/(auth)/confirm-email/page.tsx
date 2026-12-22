import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { SIGNUP_COOKIE } from '@/lib/email-confirmation'
import { safeRelativePath } from '@/lib/safe-redirect'
import { ConfirmEmailForm } from './confirm-email-form'

export const metadata: Metadata = { title: 'Confirm your email', referrer: 'no-referrer', robots: { index: false } }

/** Opening the link does nothing by itself: mail scanners open links too. */
export default async function ConfirmEmailPage({ searchParams }: {
  searchParams: Promise<{ token_hash?: string | string[]; u?: string | string[]; next?: string | string[] }>
}) {
  const { token_hash, u, next } = await searchParams
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '')
  const cookie = (await cookies()).get(SIGNUP_COOKIE)?.value
  return (
    <main className="min-h-dvh flex items-center justify-center px-4" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <ConfirmEmailForm
        tokenHash={one(token_hash)}
        askPassword={!cookie || cookie.split('.')[0] !== one(u)}
        next={safeRelativePath(one(next)) ?? '/dashboard'}
      />
    </main>
  )
}
