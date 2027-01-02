'use client'

import { TriangleAlert } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { signWaiver } from '@/actions/waivers'
import { RichTextContent } from '@/components/ui/rich-text-content'
import { safeAction } from '@/lib/action-errors'

type GuardianRelationship = 'parent' | 'legal_guardian'

interface Props {
  waiverId: string
  waiverTitle: string
  waiverContent: string
  leagueId: string
  leagueSlug: string
  playerName: string
  /** Same-site path to go to after signing (already checked by the page). */
  redirectTo?: string | null
}

export function StandaloneWaiverSigner({
  waiverId,
  waiverTitle,
  waiverContent,
  leagueId,
  leagueSlug,
  playerName,
  redirectTo,
}: Props) {
  const router = useRouter()

  // Age is always self-declared — no birthdate is stored
  const [ageConfirmed, setAgeConfirmed] = useState<'adult' | 'minor' | null>(null)

  const isMinor = ageConfirmed === 'minor' ? true : ageConfirmed === 'adult' ? false : null
  const showAgeGate = ageConfirmed === null

  // Waiver scroll state
  const [scrolledToBottom, setScrolledToBottom] = useState(false)
  // "I have read it": the scroll sentinel can't be reached by keyboard or a
  // screen reader, and on phones the text is inline anyway.
  const [acknowledged, setAcknowledged] = useState(false)
  const canSign = scrolledToBottom || acknowledged
  const sentinelRef = useRef<HTMLDivElement>(null)

  // Standard signing
  const [signatureName, setSignatureName] = useState('')

  // Guardian signing
  const [guardianName, setGuardianName] = useState('')
  const [guardianRelationship, setGuardianRelationship] = useState<GuardianRelationship>('parent')

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!sentinelRef.current) return
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setScrolledToBottom(true) },
      { threshold: 0.5 }
    )
    observer.observe(sentinelRef.current)
    return () => observer.disconnect()
  }, [showAgeGate])

  async function handleSign() {
    setError(null)
    const signer = isMinor ? guardianName.trim() : signatureName.trim()
    if (!signer) {
      setError(isMinor ? "Please enter the guardian's full legal name" : 'Please type your full name to sign')
      return
    }
    setLoading(true)
    const result = await safeAction(signWaiver({
      waiverId,
      signatureName: signer,
      leagueId,
      guardianRelationship: isMinor ? guardianRelationship : undefined,
    }))
    if (result.error) { setError(result.error); setLoading(false); return }
    // Back to where they were headed (a newly accepted roster sub → their team).
    router.push(redirectTo ?? `/events/${leagueSlug}`)
  }

  // ── Age gate (shown only when DOB is unknown) ────────────────────────────────
  if (showAgeGate) {
    return (
      <div className="bg-white rounded-lg border p-6 space-y-5">
        <div>
          <h2 className="font-semibold text-base">{waiverTitle}</h2>
          <p className="text-sm text-gray-500 mt-1">Before we show you the waiver, we need to confirm your age.</p>
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-gray-700">Are you 18 years of age or older?</legend>
          <label className="flex items-center gap-3 p-3 rounded-lg border cursor-pointer hover:bg-gray-50 transition-colors">
            <input
              type="radio"
              name="age_confirm"
              value="adult"
              onChange={() => setAgeConfirmed('adult')}
              className="accent-[var(--brand-primary)]"
            />
            <span className="text-sm font-medium">Yes, I am 18 or older</span>
          </label>
          <label className="flex items-center gap-3 p-3 rounded-lg border cursor-pointer hover:bg-gray-50 transition-colors">
            <input
              type="radio"
              name="age_confirm"
              value="minor"
              onChange={() => setAgeConfirmed('minor')}
              className="accent-[var(--brand-primary)]"
            />
            <span className="text-sm font-medium">No, I am under 18</span>
          </label>
        </fieldset>
      </div>
    )
  }

  // ── Minor notice banner ──────────────────────────────────────────────────────
  const minorBanner = isMinor ? (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 flex gap-3">
      <span className="text-amber-700 text-lg leading-none mt-0.5"><InlineIcon icon={TriangleAlert} alone /></span>
      <div className="text-sm text-amber-800">
        <p className="font-semibold">Parent or guardian signature required</p>
        <p className="mt-0.5 text-amber-700">
          {playerName ? `${playerName} is` : 'This player is'} under 18. A parent or legal guardian must read and sign this waiver on their behalf.
        </p>
      </div>
    </div>
  ) : null

  // ── Signing block ────────────────────────────────────────────────────────────
  const signingBlock = isMinor ? (
    <div className="bg-white rounded-lg border p-5 space-y-4">
      <h2 className="font-semibold">Guardian Signature</h2>
      <p className="text-sm text-gray-500">
        By signing below, you confirm you are the parent or legal guardian of{' '}
        <strong>{playerName || 'this player'}</strong> and that you have read and agree to the waiver above.
      </p>
      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">{error}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Guardian&apos;s full legal name
          </label>
          <input aria-label="Guardian's full legal name"
            type="text"
            value={guardianName}
            onChange={(e) => setGuardianName(e.target.value)}
            disabled={!canSign}
            placeholder={canSign ? 'e.g. Jane Smith' : 'Read the waiver to enable signing'}
            className="w-full border rounded-md px-3 py-2 text-base disabled:bg-gray-50 disabled:text-gray-400"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Relationship to player</label>
          <select aria-label="Relationship to player"
            value={guardianRelationship}
            onChange={(e) => setGuardianRelationship(e.target.value as GuardianRelationship)}
            disabled={!canSign}
            className="w-full border rounded-md px-3 py-2 text-base disabled:bg-gray-50 disabled:text-gray-400"
          >
            <option value="parent">Parent</option>
            <option value="legal_guardian">Legal Guardian</option>
          </select>
        </div>
      </div>

      <button
        onClick={handleSign}
        disabled={!canSign || !guardianName.trim() || loading}
        className="w-full py-3 rounded-md font-semibold text-white disabled:opacity-50 disabled:cursor-not-allowed"
        style={{ backgroundColor: 'var(--brand-primary)' }}
      >
        {loading ? 'Signing…' : 'I Agree & Sign as Guardian →'}
      </button>
    </div>
  ) : (
    <div className="bg-white rounded-lg border p-5 space-y-3">
      <h2 className="font-semibold">Sign Below</h2>
      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">{error}</div>}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Type your full legal name</label>
        <input aria-label="Type your full legal name"
          type="text"
          value={signatureName}
          onChange={(e) => setSignatureName(e.target.value)}
          disabled={!canSign}
          placeholder={canSign ? 'Your full name' : 'Read the waiver to enable signing'}
          className="w-full border rounded-md px-3 py-2 text-base disabled:bg-gray-50 disabled:text-gray-400"
        />
      </div>
      <button
        onClick={handleSign}
        disabled={!canSign || !signatureName.trim() || loading}
        className="w-full py-3 rounded-md font-semibold text-white disabled:opacity-50 disabled:cursor-not-allowed"
        style={{ backgroundColor: 'var(--brand-primary)' }}
      >
        {loading ? 'Signing…' : 'I Agree & Sign →'}
      </button>
    </div>
  )

  return (
    <div className="space-y-4">
      {minorBanner}

      <div className="bg-white rounded-lg border p-5">
        <h2 className="font-semibold mb-1">{waiverTitle}</h2>
        <p className="text-xs text-gray-500 mb-3">Read to the end to sign</p>
        {/* Phones: the full text inline (the page scrolls); sm+: a scroll box. */}
        <div
          tabIndex={0}
          role="region"
          aria-label={`${waiverTitle} text`}
          className="sm:h-96 sm:overflow-y-auto border rounded-md p-4 text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-500"
        >
          <RichTextContent content={waiverContent} />
          <div ref={sentinelRef} className="h-1" />
        </div>
        <div className="mt-3 flex items-start gap-2.5">
          <input id="standalone-waiver-ack" type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-0.5 w-4 h-4 shrink-0" />
          <label htmlFor="standalone-waiver-ack" className="text-sm text-gray-600">I have read the waiver in full.</label>
        </div>
      </div>

      {signingBlock}
    </div>
  )
}
