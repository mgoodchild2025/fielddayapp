import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { canAccess } from '@/lib/features'
import { getShopItems } from '@/actions/merchandise'
import { OrgNav } from '@/components/layout/org-nav'
import { Footer } from '@/components/layout/footer'
import { ShopClient } from '@/components/shop/shop-client'
import { CancelledCheckout } from '@/components/shop/cancelled-checkout'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Shop' }

// Open to everyone — fans and parents can browse and buy without registering
// for anything. Adding to the cart asks a signed-out visitor to sign in (or
// create an account) and brings them back here.
export default async function ShopPage({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)

  if (!await canAccess(org.id, 'merchandise_shop')) notFound()
  const backedOut = (await searchParams).checkout === 'cancelled'

  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  const [items, { data: branding }, { data: { user } }] = await Promise.all([
    getShopItems(org.id),

    db.from('org_branding').select('logo_url, tagline').eq('organization_id', org.id).single(),
    supabase.auth.getUser(),
  ])

  const logoUrl = branding?.logo_url ?? null

  return (
    <div className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <OrgNav org={org} logoUrl={logoUrl} />
      <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">

      {/* Branded hero */}
      <div
        className="relative py-10 sm:py-14 overflow-hidden"
        style={{ backgroundColor: 'var(--brand-secondary)', color: 'white' }}
      >
        {/* Subtle background pattern */}
        <div className="absolute inset-0 opacity-5 pointer-events-none"
          style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '32px 32px' }}
        />
        <div className="relative max-w-5xl mx-auto px-4 sm:px-6 flex flex-col items-center text-center gap-2">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={org.name} className="w-14 h-14 rounded-full object-contain mb-1 border-2 border-white/20 bg-white/10" />
          )}
          <h1
            className="text-3xl sm:text-4xl font-bold uppercase tracking-wide"
            style={{ fontFamily: 'var(--brand-heading-font)' }}
          >
            Shop
          </h1>
          <p className="text-sm opacity-70">
            {org.name} merchandise{items.length > 0 && ` · ${items.length} ${items.length === 1 ? 'item' : 'items'}`}
          </p>
        </div>
      </div>

      {backedOut && user && <CancelledCheckout />}

      {/* Content */}
      <div className="max-w-5xl mx-auto w-full px-4 sm:px-6 py-8 sm:py-10 flex-1">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center gap-3">
            <div className="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center">
              <svg className="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
              </svg>
            </div>
            <p className="font-semibold text-gray-700">No items available yet</p>
            <p className="text-sm text-gray-500">{org.name} hasn&apos;t added any shop items yet. Check back soon.</p>
          </div>
        ) : (
          <ShopClient items={items} signedIn={!!user} />
        )}
      </div>

      </main>
      <Footer org={org} />
    </div>
  )
}
