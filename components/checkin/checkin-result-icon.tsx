import { Ban, CircleCheck, TriangleAlert, WifiOff } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'

const ICONS = {
  done: { Icon: CircleCheck, colour: 'text-green-600' },
  refused: { Icon: Ban, colour: 'text-red-500' },
  problem: { Icon: TriangleAlert, colour: 'text-amber-500' },
  offline: { Icon: WifiOff, colour: 'text-gray-400' },
}
export type CheckinIcon = keyof typeof ICONS

/** How a check-in went, at a glance. Sized by the text around it. */
export function CheckinResultIcon({ icon }: { icon: CheckinIcon }) {
  const { Icon, colour } = ICONS[icon]
  return <InlineIcon icon={Icon} alone className={colour} />
}
