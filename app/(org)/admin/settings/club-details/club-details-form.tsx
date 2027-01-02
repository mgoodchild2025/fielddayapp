'use client'

import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { updateClubDetails } from '@/actions/branding'
import { DnsRecordsPanel } from '@/components/branding/dns-records-panel'
import { UpgradeBadge } from '@/components/ui/upgrade-prompt'
import { SaveBar } from '@/components/ui/save-bar'
import { useUnsavedChanges } from '@/components/ui/use-unsaved-changes'
import { safeAction } from '@/lib/action-errors'
import type { RailwayDnsRecord } from '@/lib/railway'

const TIMEZONES = [
  'America/Toronto',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Vancouver',
  'America/Edmonton',
  'America/Winnipeg',
  'America/Halifax',
  'America/St_Johns',
  'Europe/London',
  'Europe/Paris',
  'Australia/Sydney',
  'Pacific/Auckland',
]

const SOCIALS = [
  { label: 'Instagram', name: 'social_instagram' },
  { label: 'Facebook', name: 'social_facebook' },
  { label: 'X (Twitter)', name: 'social_x' },
  { label: 'TikTok', name: 'social_tiktok' },
  { label: 'YouTube', name: 'social_youtube' },
] as const

type Field = 'tagline' | 'contact_email' | 'custom_domain' | 'timezone' | (typeof SOCIALS)[number]['name']
type Details = Record<Field, string>

const INPUT = 'w-full border rounded-md px-3 py-2 text-base sm:text-sm'

/** "2:45 p.m." there right now: the quickest way to see a wrong time zone. */
const clockIn = (timeZone: string) =>
  new Date().toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone })

/** Checked on the server (updateClubDetails), which words its own errors. */
export function ClubDetailsForm({ details, orgId, initialDnsRecords, canCustomDomain }: {
  details: Partial<Record<Field, string | null>> | null
  orgId: string
  initialDnsRecords: RailwayDnsRecord[]
  canCustomDomain: boolean
}) {
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [domainWarning, setDomainWarning] = useState<string | null>(null)
  const [dnsRecords, setDnsRecords] = useState(initialDnsRecords)
  const [dirty, setDirty] = useState(false)
  useUnsavedChanges(dirty && !saving)

  const { register, control, handleSubmit } = useForm<Details>({
    defaultValues: {
      tagline: details?.tagline ?? '',
      contact_email: details?.contact_email ?? '',
      custom_domain: details?.custom_domain ?? '',
      social_instagram: details?.social_instagram ?? '',
      social_facebook: details?.social_facebook ?? '',
      social_x: details?.social_x ?? '',
      social_tiktok: details?.social_tiktok ?? '',
      social_youtube: details?.social_youtube ?? '',
      timezone: details?.timezone ?? 'America/Toronto',
    },
  })
  const timezone = useWatch({ control, name: 'timezone' })
  const domain = useWatch({ control, name: 'custom_domain' })
  // A saved zone that isn't on the list must stay selected, or saving would quietly change it.
  const zones = details?.timezone && !TIMEZONES.includes(details.timezone) ? [details.timezone, ...TIMEZONES] : TIMEZONES

  async function onSubmit(data: Details) {
    setSaving(true)
    setSaveError(null)
    setDomainWarning(null)
    const result = await safeAction(updateClubDetails({ ...data, orgId }))
    setSaving(false)
    if (result.error) { setSaveError(result.error); return }
    setDirty(false)
    toast.success('Club details saved')
    if ('domainWarning' in result && result.domainWarning) setDomainWarning(result.domainWarning)
    if ('dnsRecords' in result && result.dnsRecords && result.dnsRecords.length > 0) setDnsRecords(result.dnsRecords)
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} onInput={() => setDirty(true)} onChange={() => setDirty(true)} className="space-y-6">
      {domainWarning && (
        <div role="alert" className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded text-sm space-y-1">
          <p className="font-semibold">Custom domain saved, with one more step</p>
          <p>{domainWarning}</p>
        </div>
      )}

      <div className="bg-white rounded-lg border p-5 space-y-3">
        <h2 className="font-semibold">Time zone</h2>
        <select aria-label="Time zone" {...register('timezone')} className={INPUT}>
          {zones.map((tz) => <option key={tz} value={tz}>{tz.replace(/_/g, ' ')}</option>)}
        </select>
        <p className="text-sm text-gray-600" suppressHydrationWarning>
          It&rsquo;s {clockIn(timezone)} there now. Every game time, reminder and schedule uses this.
        </p>
      </div>

      <div className="bg-white rounded-lg border p-5 space-y-4">
        <h2 className="font-semibold">Contact</h2>
        <div>
          <label htmlFor="club-email" className="block text-sm font-medium text-gray-700 mb-1">Contact email</label>
          <input {...register('contact_email')} id="club-email" type="email" autoComplete="off" className={INPUT} />
          <p className="text-xs text-gray-500 mt-1">Players see this when they need help or ask where to send a payment.</p>
        </div>
        <div>
          <label htmlFor="club-tagline" className="block text-sm font-medium text-gray-700 mb-1">Tagline</label>
          <input {...register('tagline')} id="club-tagline" type="text" maxLength={200} className={INPUT} />
          <p className="text-xs text-gray-500 mt-1">Shown under your club&rsquo;s name on the home page.</p>
        </div>
      </div>

      <div className="bg-white rounded-lg border p-5 space-y-4">
        <h2 className="font-semibold">Social links</h2>
        {SOCIALS.map(({ label, name }) => (
          <div key={name}>
            <label htmlFor={`club-${name}`} className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
            <input {...register(name)} id={`club-${name}`} type="text" inputMode="url" placeholder="https://" className={INPUT} />
          </div>
        ))}
      </div>

      <div className="bg-white rounded-lg border p-5 space-y-4">
        <h2 className="font-semibold">Web address</h2>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <label htmlFor="club-domain" className="block text-sm font-medium text-gray-700">Custom domain</label>
              {!canCustomDomain && <UpgradeBadge requiredTier="club" />}
            </div>
            {canCustomDomain ? (
              <>
                <input {...register('custom_domain')} id="club-domain" type="text" placeholder="www.yourclub.com" className="w-full border rounded-md px-3 py-2 text-base sm:text-sm font-mono" />
                <p className="text-xs text-gray-500 mt-1">
                  Saving registers the domain for you. DNS records will appear below.
                  Leave blank to use your free <code className="bg-gray-100 px-1 rounded">{'{slug}'}.fielddayapp.ca</code> subdomain.
                </p>
                {/* DNS records panel — shown once domain is saved and records are available */}
                <DnsRecordsPanel
                  orgId={orgId}
                  domain={domain}
                  initialRecords={dnsRecords}
                />
              </>
            ) : (
              <p className="text-xs text-gray-500">
                Serve your org site from a custom domain like <code className="bg-gray-100 px-1 rounded">www.yourclub.com</code>. Upgrade to Club to enable this.
              </p>
            )}
          </div>
      </div>

      <SaveBar dirty={dirty} saving={saving} error={saveError} label="Save club details" />
    </form>
  )
}
