/**
 * The two jersey emails: "check your shirt" (the captain asks who's in) and
 * "order your shirt" (everyone pays for their own). Each goes with the same
 * bell alert; pure, tested.
 */
import { escapeHtml } from '@/lib/html-escape'
import { button, emailShell, resolveBrand, type EmailBrand } from './captain-email-layout'

export interface JerseyRequest {
  orgName: string
  brand?: EmailBrand | null
  teamName: string
  /** The team's jersey page. */
  url: string
  ask:
    | { kind: 'check'; from: string; shirt: { printName: string | null; number: string | null; size: string | null }; hasName: boolean; hasNumber: boolean }
    | { kind: 'order'; price: string }
}

export function buildJerseyRequestEmail(d: JerseyRequest): { subject: string; html: string } {
  const brand = resolveBrand(d.brand)
  const { ask } = d
  const subject = ask.kind === 'check' ? `Check your ${d.teamName} jersey` : `Order your ${d.teamName} jersey`
  const text = ask.kind === 'check'
    ? `${ask.from} is ordering jerseys for the team. Check your details, or say you don’t want one.`
    : `Your team’s jersey is ready to order. It’s ${ask.price}. Pick your name, number and size, and pay for your own.`
  const rows = ask.kind === 'check'
    ? [...(ask.hasName ? [['Name', ask.shirt.printName]] : []), ...(ask.hasNumber ? [['Number', ask.shirt.number]] : []), ['Size', ask.shirt.size]]
    : []
  const table = rows.length === 0 ? '' : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;">
    ${rows.map(([label, value], i) => `<tr>
      <td style="padding:10px 16px;font-size:14px;color:#6b7280;${i ? 'border-top:1px solid #e5e7eb;' : ''}">${label}</td>
      <td align="right" style="padding:10px 16px;font-size:15px;font-weight:700;color:${value ? '#111827' : '#b45309'};${i ? 'border-top:1px solid #e5e7eb;' : ''}">${value ? escapeHtml(value) : 'Not filled in'}</td>
    </tr>`).join('')}
  </table>`

  return {
    subject,
    html: emailShell({
      orgName: d.orgName,
      brand,
      preheader: text,
      bodyHtml: `
    <h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#111827;">${escapeHtml(subject)}</h1>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.55;color:#374151;">${escapeHtml(text)}</p>
    ${table}
    ${button(brand, d.url, ask.kind === 'check' ? 'Check my shirt' : 'Order my shirt')}
  `,
      footerNote: `You’re getting this because you’re on ${d.teamName}. To stop these, turn off game reminder emails in your profile.`,
    }),
  }
}
