'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Eye, EyeOff } from 'lucide-react'
import { confirmEmail } from '@/actions/confirm-email'

export function ConfirmEmailForm({ tokenHash, askPassword, next }: { tokenHash: string; askPassword: boolean; next: string }) {
  const [ask, setAsk] = useState(askPassword)
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ended, setEnded] = useState<'expired' | 'reset' | null>(tokenHash ? null : 'expired')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (ask && password.length < 8) { setError('Password must be at least 8 characters'); return }
    setBusy(true)
    setError(null)
    try {
      const res = await confirmEmail({ tokenHash, password: ask ? password : undefined })
      if (res.status === 'done') { window.location.replace(next); return }
      if (res.status === 'password') setAsk(true)
      else if (res.status === 'error') setError(res.message)
      else setEnded(res.status)
    } catch {
      setError("Couldn't reach the server — check your connection and try again.")
    }
    setBusy(false)
  }

  const q = `?redirect=${encodeURIComponent(next)}`
  const heading = 'text-3xl font-bold uppercase mb-6 text-center'
  const card = 'bg-white rounded-lg shadow-sm border p-5 sm:p-8 space-y-5'
  const button = 'press w-full min-h-11 rounded-md font-semibold bg-brand-primary text-on-brand disabled:opacity-60'

  if (ended) {
    return (
      <div className="w-full max-w-md">
        <h1 className={heading} style={{ fontFamily: 'var(--brand-heading-font)' }}>
          {ended === 'expired' ? 'This link won’t work' : 'One more step'}
        </h1>
        <div className={card}>
          <p role="alert" className="text-gray-700">
            {ended === 'expired'
              ? 'This link has been used or has expired. If you already confirmed your email, just sign in. If not, signing in lets you send yourself a new link.'
              : 'Your email is confirmed, but we couldn’t save your password. Choose a new one to sign in.'}
          </p>
          <Link href={`${ended === 'expired' ? '/login' : '/reset-password'}${q}`} className={`${button} flex items-center justify-center`}>
            {ended === 'expired' ? 'Sign in' : 'Choose a password'}
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="w-full max-w-md">
      <h1 className={heading} style={{ fontFamily: 'var(--brand-heading-font)' }}>Confirm your email</h1>
      <form onSubmit={submit} className={card}>
        {error && <p id="confirm-error" role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">{error}</p>}
        {ask ? (
          <div>
            <p className="text-gray-700 mb-4">Type the password you want for your account. It can be the one you chose when you signed up.</p>
            <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="password">Password</label>
            <div className="relative">
              <input
                id="password"
                type={show ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                maxLength={72}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'confirm-error' : 'password-hint'}
                className="w-full border rounded-md px-3 py-2 pr-11 text-base focus:outline-none focus:ring-2"
              />
              <button
                type="button"
                onClick={() => setShow((v) => !v)}
                className="absolute inset-y-0 right-0 flex items-center justify-center w-11 text-gray-500 hover:text-gray-700"
                aria-label={show ? 'Hide password' : 'Show password'}
              >
                {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p id="password-hint" className="text-gray-500 text-xs mt-1">At least 8 characters.</p>
          </div>
        ) : (
          <p className="text-gray-700 text-center">Tap the button to finish creating your account.</p>
        )}
        <button type="submit" disabled={busy} className={button}>{busy ? 'Confirming…' : 'Confirm and sign in'}</button>
      </form>
    </div>
  )
}
