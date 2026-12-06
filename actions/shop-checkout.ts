'use server'

import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { cancelBuyerShopCheckouts } from '@/lib/payments/shop-sessions'

/**
 * The signed-in buyer came back from Stripe without paying: close their open
 * checkout(s) on this site and release the pending orders (stock goes back).
 * Only ever the caller's own orders, on the site the request arrived on.
 */
export async function cancelMyShopCheckout(): Promise<{ error: string | null; released: number }> {
  const org = await getCurrentOrg(await headers())
  const { data: { user } } = await (await createServerClient()).auth.getUser()
  if (!user) return { error: 'Not signed in', released: 0 }
  try {
    const released = await cancelBuyerShopCheckouts(createServiceRoleClient(), org.id, user.id)
    return { error: null, released }
  } catch {
    return { error: 'Could not cancel the checkout', released: 0 }
  }
}
