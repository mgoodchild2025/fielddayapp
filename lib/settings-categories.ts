import {
  Building2, Palette, CreditCard, Bell, ScrollText, Globe, Menu, Plug, Banknote,
  BookOpen, Shirt, ScanLine, BellRing, FileSignature, ShieldCheck, Scale,
  type LucideIcon,
} from 'lucide-react'

export interface SettingsCategory {
  href: string
  label: string
  description: string
  /** Other words for what's on the page: Settings search looks here too. */
  keywords: string
  Icon: LucideIcon
}

/**
 * Admin → Settings, grouped. The landing page lists every group; sub-pages
 * switch between categories with the SettingsNav select. Add new settings
 * pages here so both stay in step.
 */
export const SETTINGS_GROUPS: { title: string; items: SettingsCategory[] }[] = [
  {
    title: 'Organization',
    items: [
      { href: '/admin/settings/club-details',  label: 'Club details',     Icon: Building2,     description: 'Time zone, contact email, social links and custom domain.', keywords: 'timezone clock tagline facebook instagram youtube tiktok twitter url dns address website organization' },
      { href: '/admin/settings/branding',      label: 'Branding',         Icon: Palette,       description: 'Your logo, colours and fonts.', keywords: 'logo colors colour theme font typography favicon look' },
      { href: '/admin/settings/billing',       label: 'Billing',          Icon: CreditCard,    description: 'Manage your Fieldday subscription and payment method.', keywords: 'subscription plan invoice card upgrade cancel account' },
      { href: '/admin/settings/notifications', label: 'Notifications',    Icon: Bell,          description: 'SMS game reminders and automated player messages.', keywords: 'sms text email reminder alerts captain prep game day recipient' },
      { href: '/admin/settings/audit',         label: 'Audit Log',        Icon: ScrollText,    description: 'A record of important actions taken in your organization.', keywords: 'history activity changes who' },
    ],
  },
  {
    title: 'Website',
    items: [
      { href: '/admin/settings/website',       label: 'Website',          Icon: Globe,         description: 'Site theme, homepage hero, and public site layout.', keywords: 'home page homepage banner photo hero headline about theme sections public' },
      { href: '/admin/settings/nav',           label: 'Navigation',       Icon: Menu,          description: 'Add custom links to your public navigation bar.', keywords: 'menu links' },
      { href: '/admin/settings/integrations',  label: 'Integrations',     Icon: Plug,          description: 'Connect YouTube and social accounts to sync videos and detect live streams.', keywords: 'youtube instagram tiktok live stream video connect' },
    ],
  },
  {
    title: 'Payments',
    items: [
      { href: '/admin/settings/payments',      label: 'Payment setup',    Icon: Banknote,      description: 'Connect Stripe, choose how players pay, and set sales tax.', keywords: 'stripe card etransfer e-transfer cash cheque sales tax hst gst pst' },
    ],
  },
  {
    title: 'Events & game day',
    items: [
      { href: '/admin/settings/event-rules',   label: 'Event Rules',      Icon: BookOpen,      description: 'Reusable rule templates selectable per event.', keywords: 'templates policy' },
      { href: '/admin/settings/positions',     label: 'Positions',        Icon: Shirt,         description: 'Customise player positions available per sport.', keywords: 'setter roster sport player' },
      { href: '/admin/settings/checkin',       label: 'Check-In',         Icon: ScanLine,      description: 'Check-in sound and kiosk settings for game day.', keywords: 'kiosk qr scan sound' },
      { href: '/admin/settings/door-alert',    label: 'Door Alert',       Icon: BellRing,      description: 'Visitors scan a QR at a locked door to alert staff inside.', keywords: 'bell visitor sign entrance ring' },
    ],
  },
  {
    title: 'Compliance',
    items: [
      { href: '/admin/settings/waivers',       label: 'Waiver text',      Icon: FileSignature, description: 'Liability waiver shown during player registration.', keywords: 'liability legal sign release' },
      { href: '/admin/settings/data',          label: 'Data & Privacy',   Icon: ShieldCheck,   description: 'Export player data and manage data retention settings.', keywords: 'export privacy retention delete gdpr pipeda' },
      { href: '/admin/settings/agreements',    label: 'Legal Agreements', Icon: Scale,         description: 'View the Fieldday agreements your organization has accepted.', keywords: 'terms contract legal' },
    ],
  },
]

export const SETTINGS_CATEGORIES: SettingsCategory[] = SETTINGS_GROUPS.flatMap((g) => g.items)
