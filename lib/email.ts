import { escapeHtml } from '@/lib/html-escape'

import { sendEmailsBatched, retryDelayMs, type SendResult } from '@/lib/email-send'
const RESEND_API_KEY = process.env.RESEND_API_KEY
const EMAIL_FROM = process.env.EMAIL_FROM ?? 'Fieldday <hello@fielddayapp.ca>'
// Reply-To MUST match the From address. A noreply From with a different Reply-To
// is a classic phishing signal and gets flagged. Derive it from EMAIL_FROM so the
// two can never diverge, regardless of how EMAIL_FROM is configured.
const FROM_ADDRESS = (EMAIL_FROM.match(/<([^>]+)>/)?.[1] ?? EMAIL_FROM).trim()
const EMAIL_REPLY_TO = process.env.EMAIL_REPLY_TO ?? FROM_ADDRESS
// List-Unsubscribe points at a real, monitored mailbox so the header is valid.
// Its presence is a positive signal to spam filters (notably Microsoft/Outlook).
const UNSUBSCRIBE_MAILTO = process.env.EMAIL_UNSUBSCRIBE ?? 'hello@fielddayapp.ca'

/**
 * Shared compliance footer for all transactional emails.
 * Identifies the sender and explains why the recipient is getting the email.
 */
function buildTransactionalFooter(orgName: string): string {
  return `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #f3f4f6;">
    <p style="color:#9ca3af;font-size:12px;text-align:center;margin:0;line-height:1.6;">
      You&rsquo;re receiving this email because of your activity with <strong>${orgName}</strong>, powered by Fieldday.<br>
      To manage your notification preferences, log in and visit your profile settings.
    </p>
  </div>`
}

/**
 * Two-button "add to calendar" block (Apple + Google) for transactional emails.
 * Pass pre-built webcal + Google URLs (see lib/calendar-feed.ts).
 */
export function buildCalendarCtaHtml({
  webcalUrl,
  googleUrl,
  heading = 'Add the schedule to your calendar',
  subtext = 'Stay in sync automatically as games are added, moved, or cancelled.',
}: {
  webcalUrl: string
  googleUrl: string
  heading?: string
  subtext?: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  webcalUrl = escapeHtml(webcalUrl)
  googleUrl = escapeHtml(googleUrl)
  heading = escapeHtml(heading)
  subtext = escapeHtml(subtext)
  return `<div style="margin:24px 0;padding:20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;">
    <p style="margin:0 0 4px;font-size:14px;font-weight:700;color:#111827;">📅 ${heading}</p>
    <p style="margin:0 0 14px;font-size:13px;color:#6b7280;line-height:1.5;">${subtext}</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;">
      <tr>
        <td style="padding:0 4px 0 0;width:50%;">
          <a href="${webcalUrl}" style="display:block;text-align:center;background:#fff;border:1px solid #d1d5db;color:#111827;text-decoration:none;padding:10px 8px;border-radius:8px;font-weight:600;font-size:13px;">Apple Calendar</a>
        </td>
        <td style="padding:0 0 0 4px;width:50%;">
          <a href="${googleUrl}" style="display:block;text-align:center;background:#fff;border:1px solid #d1d5db;color:#111827;text-decoration:none;padding:10px 8px;border-radius:8px;font-weight:600;font-size:13px;">Google Calendar</a>
        </td>
      </tr>
    </table>
  </div>`
}

interface SendEmailOptions {
  to: string
  subject: string
  html: string
}

export async function sendEmail(opts: SendEmailOptions): Promise<void> {
  if (!RESEND_API_KEY) return // no-op when not configured

  const body = JSON.stringify({
    from: EMAIL_FROM,
    to: opts.to,
    reply_to: EMAIL_REPLY_TO,
    subject: opts.subject,
    html: opts.html,
    headers: {
      'List-Unsubscribe': `<mailto:${UNSUBSCRIBE_MAILTO}?subject=Unsubscribe>`,
    },
  })
  // Loops of single sends (cron reminders) can brush Resend's 10/second
  // limit: a 429 waits (Retry-After, else backoff) and tries again.
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body,
      })
      if (res.status !== 429 || attempt === 4) {
        if (!res.ok) console.error(`[sendEmail] ${res.status} sending "${opts.subject}"`)
        return
      }
      await new Promise((r) => setTimeout(r, retryDelayMs(res.headers.get('retry-after'), attempt)))
    } catch {
      // Email failures are non-fatal — invite still exists in the DB
      return
    }
  }
}

/**
 * Send many emails under Resend's rate limit: up to 100 separate emails per
 * request, paced, retried on "too many requests" (lib/email-send.ts). The old
 * 5-at-a-time loop still went over 10 requests a second, and refused emails
 * were dropped silently.
 */
export async function sendEmailBatch(emails: SendEmailOptions[]): Promise<SendResult> {
  if (!RESEND_API_KEY || emails.length === 0) return { sent: 0, failed: [] }
  return sendEmailsBatched(emails, {
    from: EMAIL_FROM,
    replyTo: EMAIL_REPLY_TO,
    headers: { 'List-Unsubscribe': `<mailto:${UNSUBSCRIBE_MAILTO}?subject=Unsubscribe>` },
  })
}

export function buildJoinRequestEmail({
  teamName,
  orgName,
  playerName,
  playerEmail,
  message,
  teamUrl,
}: {
  teamName: string
  orgName: string
  playerName: string
  playerEmail: string
  message: string | null
  teamUrl: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  teamName = escapeHtml(teamName)
  orgName = escapeHtml(orgName)
  playerName = escapeHtml(playerName)
  playerEmail = escapeHtml(playerEmail)
  if (message != null) message = escapeHtml(message)
  teamUrl = escapeHtml(teamUrl)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">New Join Request</h2>
      <p style="color:#6b7280;margin:0 0 8px;font-size:15px;line-height:1.6;">
        <strong>${playerName}</strong> (${playerEmail}) has requested to join <strong>${teamName}</strong>.
      </p>
      ${message ? `<p style="color:#374151;background:#f9fafb;border-left:3px solid #d1d5db;padding:10px 14px;margin:16px 0;font-size:14px;font-style:italic;">&ldquo;${message}&rdquo;</p>` : ''}
      <div style="text-align:center;margin:28px 0 20px;">
        <a href="${teamUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          Review Request →
        </a>
      </div>
      <p style="color:#9ca3af;font-size:12px;text-align:center;margin:0;">
        Log in to approve or decline from the team page.
      </p>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildJoinApprovedEmail({
  teamName,
  orgName,
  teamUrl,
  calendarCtaHtml = '',
}: {
  teamName: string
  orgName: string
  teamUrl: string
  calendarCtaHtml?: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  teamName = escapeHtml(teamName)
  orgName = escapeHtml(orgName)
  teamUrl = escapeHtml(teamUrl)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">You&rsquo;re on the team! 🎉</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">
        Your request to join <strong>${teamName}</strong> has been approved. Welcome to the team!
      </p>
      <div style="text-align:center;margin:28px 0 20px;">
        <a href="${teamUrl}"
           style="display:inline-block;background:#16a34a;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          View Your Team →
        </a>
      </div>
      ${calendarCtaHtml}
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildJoinDeclinedEmail({
  teamName,
  orgName,
}: {
  teamName: string
  orgName: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  teamName = escapeHtml(teamName)
  orgName = escapeHtml(orgName)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">Request Not Approved</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">
        Your request to join <strong>${teamName}</strong> was not approved at this time.
        Reach out to the team captain or organiser for more information.
      </p>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildRosterReminderEmail({
  recipientName,
  teamName,
  orgName,
  senderName,
  message,
  teamUrl,
}: {
  recipientName: string
  teamName: string
  orgName: string
  senderName: string
  message?: string
  teamUrl: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  recipientName = escapeHtml(recipientName)
  teamName = escapeHtml(teamName)
  orgName = escapeHtml(orgName)
  senderName = escapeHtml(senderName)
  message = escapeHtml(message)
  teamUrl = escapeHtml(teamUrl)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">Action needed for ${teamName}</h2>
      <p style="color:#6b7280;margin:0 0 16px;font-size:15px;line-height:1.6;">
        Hi ${recipientName}, <strong>${senderName}</strong> sent you a reminder about your team <strong>${teamName}</strong>.
      </p>
      ${message ? `<p style="color:#374151;background:#f9fafb;border-left:3px solid #d1d5db;padding:10px 14px;margin:16px 0;font-size:14px;font-style:italic;">&ldquo;${message}&rdquo;</p>` : ''}
      <div style="text-align:center;margin:28px 0 20px;">
        <a href="${teamUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          View Team →
        </a>
      </div>
      <p style="color:#9ca3af;font-size:12px;text-align:center;margin:0;">
        Complete your registration and waiver if you haven&rsquo;t already.
      </p>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildPickupInviteEmail({
  orgName,
  leagueName,
  inviteUrl,
  isDropIn = false,
}: {
  orgName: string
  leagueName: string
  inviteUrl: string
  isDropIn?: boolean
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  orgName = escapeHtml(orgName)
  leagueName = escapeHtml(leagueName)
  inviteUrl = escapeHtml(inviteUrl)
  const heading = isDropIn ? 'You&rsquo;re invited as a drop-in!' : 'You&rsquo;re invited!'
  const body = isDropIn
    ? `A spot has opened up in <strong>${leagueName}</strong> and you&rsquo;ve been invited to join as a drop-in player. Click below to register for this session.`
    : `You&rsquo;ve been invited to join <strong>${leagueName}</strong>. Click below to view the event and register.`
  const cta = isDropIn ? 'Register as Drop-in →' : 'View Event &amp; Register →'

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">${heading}</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">${body}</p>
      <div style="text-align:center;margin:28px 0 20px;">
        <a href="${inviteUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          ${cta}
        </a>
      </div>
      <p style="color:#9ca3af;font-size:12px;text-align:center;margin:16px 0 0;">
        You&rsquo;ll need to log in or create an account with this email address to access the event.
      </p>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

/**
 * Sent to people on an event's "notify me" interest list the moment the admin
 * opens registration. Explicit per-event opt-in, so it carries its own
 * interest-unsubscribe link (recipients may be non-users).
 */
export function buildEventRegistrationOpenEmail({
  orgName,
  leagueName,
  registerUrl,
  unsubscribeUrl,
  startLine = null,
}: {
  orgName: string
  leagueName: string
  registerUrl: string
  unsubscribeUrl: string
  startLine?: string | null
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  orgName = escapeHtml(orgName)
  leagueName = escapeHtml(leagueName)
  registerUrl = escapeHtml(registerUrl)
  unsubscribeUrl = escapeHtml(unsubscribeUrl)
  if (startLine != null) startLine = escapeHtml(startLine)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">Registration is open! 🎉</h2>
      <p style="color:#6b7280;margin:0 0 8px;font-size:15px;line-height:1.6;">
        You asked to be notified when <strong>${leagueName}</strong> opened for registration — it&rsquo;s live now. Spots can fill up fast, so grab yours.
      </p>
      ${startLine ? `<p style="color:#6b7280;margin:0 0 24px;font-size:14px;">${startLine}</p>` : ''}
      <div style="text-align:center;margin:28px 0 20px;">
        <a href="${registerUrl}"
           style="display:inline-block;background:#16a34a;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          Register Now →
        </a>
      </div>
      ${buildTransactionalFooter(orgName)}
      <p style="color:#9ca3af;font-size:12px;text-align:center;margin:8px 0 0;">
        Don&rsquo;t want these alerts? <a href="${unsubscribeUrl}" style="color:#6b7280;">Unsubscribe</a>.
      </p>
    </div>
  </div>
</body>
</html>`
}

export function buildCaptainAssignedEmail({
  teamName,
  orgName,
  leagueName,
  teamUrl,
}: {
  teamName: string
  orgName: string
  leagueName: string
  teamUrl: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  teamName = escapeHtml(teamName)
  orgName = escapeHtml(orgName)
  leagueName = escapeHtml(leagueName)
  teamUrl = escapeHtml(teamUrl)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">You're a Team Captain!</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">
        You've been named captain of <strong>${teamName}</strong> for <strong>${leagueName}</strong>.
        Head to your team page to manage your roster and invite players.
      </p>
      <div style="text-align:center;margin:32px 0 24px;">
        <a href="${teamUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          Go to My Team →
        </a>
      </div>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildTeamAddedEmail({
  teamName,
  orgName,
  leagueName,
  role,
  teamUrl,
  calendarCtaHtml = '',
}: {
  teamName: string
  orgName: string
  leagueName: string
  role: string
  teamUrl: string
  calendarCtaHtml?: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  teamName = escapeHtml(teamName)
  orgName = escapeHtml(orgName)
  leagueName = escapeHtml(leagueName)
  role = escapeHtml(role)
  teamUrl = escapeHtml(teamUrl)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">You've Been Added to a Team</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">
        You've been added to <strong>${teamName}</strong> (${leagueName}) as a <strong>${role}</strong>.
      </p>
      <div style="text-align:center;margin:32px 0 24px;">
        <a href="${teamUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          View Team
        </a>
      </div>
      ${calendarCtaHtml}
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildOrganizerInviteEmail({
  orgName,
  leagueName,
  inviterName,
  acceptUrl,
  declineUrl,
}: {
  orgName: string
  leagueName: string
  inviterName: string
  acceptUrl: string
  declineUrl: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  orgName = escapeHtml(orgName)
  leagueName = escapeHtml(leagueName)
  inviterName = escapeHtml(inviterName)
  acceptUrl = escapeHtml(acceptUrl)
  declineUrl = escapeHtml(declineUrl)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">Co-Organizer Invitation</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">
        <strong>${inviterName}</strong> has invited you to help organize <strong>${leagueName}</strong>.
        As a co-organizer, you'll be able to view rosters, manage teams, and send notifications to players.
      </p>
      <div style="text-align:center;margin:32px 0 24px;">
        <a href="${acceptUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          Accept Invitation
        </a>
      </div>
      <p style="color:#9ca3af;font-size:13px;text-align:center;margin:0 0 8px;">
        Not interested? <a href="${declineUrl}" style="color:#6b7280;">Decline this invitation</a>
      </p>
      <p style="color:#d1d5db;font-size:12px;text-align:center;margin:16px 0 0;">
        This invitation expires in 7 days.
      </p>
      <p style="color:#111827;font-size:15px;font-weight:700;font-style:italic;text-align:center;margin:24px 0 0;">
        Have a field day! ⚡
      </p>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildScorekeeperInviteEmail({
  orgName,
  leagueName,
  inviterName,
  acceptUrl,
}: {
  orgName: string
  leagueName: string
  inviterName: string
  acceptUrl: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  orgName = escapeHtml(orgName)
  leagueName = escapeHtml(leagueName)
  inviterName = escapeHtml(inviterName)
  acceptUrl = escapeHtml(acceptUrl)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">Keep score at ${leagueName}</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">
        <strong>${inviterName}</strong> has asked you to enter scores for <strong>${leagueName}</strong>.
        Accept once, then on game day open Scorekeeping from your Home screen to see that day's games.
      </p>
      <div style="text-align:center;margin:32px 0 24px;">
        <a href="${acceptUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          View invitation
        </a>
      </div>
      <p style="color:#9ca3af;font-size:13px;text-align:center;margin:0 0 8px;">
        Sign in (or create an account) with this email address to accept.
      </p>
      <p style="color:#d1d5db;font-size:12px;text-align:center;margin:16px 0 0;">
        This invitation expires in 30 days.
      </p>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildTeamInviteEmail({
  teamName,
  leagueName,
  orgName,
  invitedBy,
  role,
  acceptUrl,
  declineUrl,
}: {
  teamName: string
  leagueName?: string | null
  orgName: string
  invitedBy: string
  role: string
  acceptUrl: string
  declineUrl: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  teamName = escapeHtml(teamName)
  if (leagueName != null) leagueName = escapeHtml(leagueName)
  orgName = escapeHtml(orgName)
  invitedBy = escapeHtml(invitedBy)
  role = escapeHtml(role)
  acceptUrl = escapeHtml(acceptUrl)
  declineUrl = escapeHtml(declineUrl)
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">Team Invitation</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">
        <strong>${invitedBy}</strong> has invited you to join <strong>${teamName}</strong>${leagueName ? ` for <strong>${leagueName}</strong>` : ''} as a <strong>${role}</strong>.
      </p>
      <div style="text-align:center;margin:32px 0 24px;">
        <a href="${acceptUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          Accept Invitation
        </a>
      </div>
      <p style="color:#9ca3af;font-size:13px;text-align:center;margin:0 0 8px;">
        Not interested? <a href="${declineUrl}" style="color:#6b7280;">Decline this invitation</a>
      </p>
      <p style="color:#d1d5db;font-size:12px;text-align:center;margin:16px 0 0;">
        This invitation expires in 7 days.
      </p>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}

export function buildGameSubInviteEmail({
  teamName,
  opponentName,
  leagueName,
  orgName,
  invitedBy,
  gameDate,
  gameTime,
  court,
  message,
  acceptUrl,
}: {
  teamName: string
  opponentName: string | null
  leagueName: string | null
  orgName: string
  invitedBy: string
  gameDate: string
  gameTime: string
  court: string | null
  message: string | null
  acceptUrl: string
}): string {
  // Escaped once, here: everything below goes into HTML (text and href attributes).
  teamName = escapeHtml(teamName)
  if (opponentName != null) opponentName = escapeHtml(opponentName)
  if (leagueName != null) leagueName = escapeHtml(leagueName)
  orgName = escapeHtml(orgName)
  invitedBy = escapeHtml(invitedBy)
  gameDate = escapeHtml(gameDate)
  gameTime = escapeHtml(gameTime)
  if (court != null) court = escapeHtml(court)
  if (message != null) message = escapeHtml(message)
  acceptUrl = escapeHtml(acceptUrl)
  const gameDetails = `${gameDate} · ${gameTime}${court ? ` · ${court}` : ''}`
  const matchup = opponentName ? `${teamName} vs ${opponentName}` : teamName
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#1e3a5f;padding:24px 32px;">
      <h1 style="color:#fff;margin:0;font-size:18px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">${orgName}</h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 8px;color:#111827;font-size:22px;">Sub Invite 🏅</h2>
      <p style="color:#6b7280;margin:0 0 24px;font-size:15px;line-height:1.6;">
        <strong>${invitedBy}</strong> is looking for a sub for an upcoming game${leagueName ? ` in <strong>${leagueName}</strong>` : ''}.
      </p>
      <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;margin-bottom:24px;">
        <p style="margin:0 0 4px;font-weight:700;color:#111827;font-size:16px;">${matchup}</p>
        <p style="margin:0;color:#6b7280;font-size:14px;">${gameDetails}</p>
      </div>
      ${message ? `<p style="color:#374151;font-size:14px;font-style:italic;margin:0 0 24px;padding:12px 16px;border-left:3px solid #e5e7eb;">"${message}"</p>` : ''}
      <div style="text-align:center;margin:0 0 20px;">
        <a href="${acceptUrl}"
           style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 36px;border-radius:8px;font-weight:700;font-size:16px;">
          View Invite &amp; Respond
        </a>
      </div>
      <p style="color:#d1d5db;font-size:12px;text-align:center;margin:0;">
        This invite expires in 7 days.
      </p>
      ${buildTransactionalFooter(orgName)}
    </div>
  </div>
</body>
</html>`
}
