import { redirect } from 'next/navigation'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sponsors' }

// Sponsors has its own place in the admin menu now; old links still work.
export default function OldSponsorsPage() {
  redirect('/admin/sponsors')
}
