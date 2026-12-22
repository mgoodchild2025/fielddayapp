import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { requireOrgMember } from '@/lib/auth'
import { canAccess } from '@/lib/features'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { toProduct, UUID } from '@/lib/jersey-store'
import { JerseyProductForm } from '@/components/jerseys/jersey-product-form'
import { BackLink } from '@/components/ui/back-link'

export const metadata: Metadata = { title: 'Set up a jersey' }

export default async function JerseySetupPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params
  const org = await getCurrentOrg(await headers())
  await requireOrgMember(org, ['org_admin'])
  const isNew = productId === 'new'
  if ((!isNew && !UUID.test(productId)) || !(await canAccess(org.id, 'merchandise_shop'))) notFound()

  const db = createServiceRoleClient()
  const [{ data: row }, { data: used }, { data: leagues }, { data: pay }] = await Promise.all([
    isNew ? Promise.resolve({ data: null }) : db.from('jersey_products').select('*').eq('id', productId).eq('organization_id', org.id).maybeSingle(),
    isNew ? Promise.resolve({ data: [] }) : db.from('team_jersey_orders').select('id').eq('product_id', productId).eq('organization_id', org.id).limit(1),
    db.from('leagues').select('id, name, status').eq('organization_id', org.id).order('created_at', { ascending: false }).limit(300),
    db.from('org_payment_settings').select('stripe_secret_key, shop_payment_mode, manual_payment_instructions, registration_manual_instructions').eq('organization_id', org.id).maybeSingle(),
  ])
  if (!isNew && !row) notFound()
  const product = row ? toProduct(row) : null
  // Current events, plus finished ones it's already offered to.
  const events = (leagues ?? []).filter((l) => !['completed', 'archived'].includes(l.status ?? '') || product?.leagueIds?.includes(l.id))

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-4">
      <div>
        <BackLink fallbackHref="/admin/shop/jerseys" fallbackLabel="Team jerseys" />
        <h1 className="text-2xl font-bold text-gray-900">{product ? product.name : 'Add a jersey'}</h1>
      </div>
      <JerseyProductForm product={product} events={events.map((l) => ({ id: l.id, name: l.name }))} used={!!used?.length}
        takesCards={!!pay?.stripe_secret_key && pay.shop_payment_mode !== 'manual'}
        usualInstructions={pay?.registration_manual_instructions?.trim() || pay?.manual_payment_instructions?.trim() || null} />
    </div>
  )
}
