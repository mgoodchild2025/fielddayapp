'use client'

import { useEffect, useRef, useState } from 'react'
import { cancelMyShopCheckout } from '@/actions/shop-checkout'
import { safeAction } from '@/lib/action-errors'

/**
 * Shown on /shop?checkout=cancelled — where Stripe's back link lands. Closes
 * the buyer's Stripe checkout and releases the pending order once, then drops
 * the query so a reload doesn't repeat it. The cart is kept.
 */
export function CancelledCheckout() {
  const ran = useRef(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    void safeAction(cancelMyShopCheckout()).finally(() => {
      setDone(true)
      // Drop the query without a server round trip (which would unmount this note).
      window.history.replaceState(null, '', '/shop')
    })
  }, [])

  return (
    <div role="status" className="mx-auto mt-4 w-full max-w-5xl px-4">
      <p className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700">
        {done ? 'Checkout cancelled. Nothing was charged, and your cart is still here.' : 'Cancelling your checkout…'}
      </p>
    </div>
  )
}
