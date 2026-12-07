import {
  Gamepad2, Joystick, Volleyball, Trophy, Medal, Goal, Dumbbell, Flag, CalendarDays, Ticket, Users, Shirt,
  Video, Tv, Camera, Image, Music, Megaphone, Newspaper, MessageCircle, Mail, Phone, MapPin, Globe, Link,
  ExternalLink, FileText, BookOpen, ClipboardList, Info, CircleHelp, Heart, Star, Gift, Store,
  type LucideIcon,
} from 'lucide-react'
import { navLinkIconFor, type NavLinkIconKey } from '@/lib/nav-link-icons'

/** The drawing for each key in NAV_LINK_ICONS (lib/nav-link-icons.ts). */
export const NAV_ICON_DRAWINGS: Record<NavLinkIconKey, LucideIcon> = {
  game: Gamepad2, joystick: Joystick, volleyball: Volleyball, trophy: Trophy, medal: Medal, goal: Goal,
  fitness: Dumbbell, flag: Flag, calendar: CalendarDays, ticket: Ticket, users: Users, shirt: Shirt,
  video: Video, tv: Tv, camera: Camera, image: Image, music: Music, megaphone: Megaphone,
  newspaper: Newspaper, chat: MessageCircle, mail: Mail, phone: Phone, map: MapPin, globe: Globe,
  link: Link, external: ExternalLink, document: FileText, book: BookOpen, clipboard: ClipboardList,
  info: Info, help: CircleHelp, heart: Heart, star: Star, gift: Gift, store: Store,
}

/** A custom nav link's icon: its own pick, else the default for its type. Decorative. */
export function NavLinkIcon({ link, className = 'w-4 h-4 shrink-0' }: {
  link: { icon?: string | null; link_type: string }
  className?: string
}) {
  const Drawing = NAV_ICON_DRAWINGS[navLinkIconFor(link)]
  return <Drawing className={className} aria-hidden="true" />
}
