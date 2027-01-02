import { redirect } from 'next/navigation'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Discount codes' }

// Discount codes has its own place in the admin menu now; old links still work.
export default function OldDiscountsPage() {
  redirect('/admin/discounts')
}
