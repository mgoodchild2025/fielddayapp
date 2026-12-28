import { createServiceRoleClient } from '@/lib/supabase/service'
import type { Json } from '@/types/database'

/**
 * Audit log actions. Add new ones here as more system events are tracked.
 * Convention: '<domain>.<verb>' — e.g. 'event.deleted', 'subscription.changed'.
 */
export const AUDIT_ACTIONS = {
  EVENT_DELETED:  'event.deleted',   // soft-delete (moved to trash)
  EVENT_RESTORED: 'event.restored',  // restored from trash
  EVENT_PURGED:   'event.purged',    // permanently deleted

  // ── Tier 1: security / access ──────────────────────────────────────────────
  MEMBER_ROLE_CHANGED:     'member.role_changed',
  MEMBER_REMOVED:          'member.removed',
  IMPERSONATION_STARTED:   'impersonation.started',
  IMPERSONATION_ENDED:     'impersonation.ended',
  MFA_ENROLLED:            'mfa.enrolled',
  MFA_DISABLED:            'mfa.disabled',
  MFA_BACKUP_CODE_USED:    'mfa.backup_code_used',

  // ── Tier 1: financial / lifecycle ──────────────────────────────────────────
  SUBSCRIPTION_CHANGED:      'subscription.changed',
  SUBSCRIPTION_HIBERNATED:   'subscription.hibernated',
  SUBSCRIPTION_RESUMED:      'subscription.resumed',
  PAYMENT_MANUAL_RECORDED:   'payment.manual_recorded',
  PLAYER_FREE_PLAY_ON:       'player.free_play_on',
  PLAYER_FREE_PLAY_OFF:      'player.free_play_off',
  ACCOUNT_CLOSURE_REQUESTED: 'account.closure_requested',

  // ── Tier 2: operational integrity (dispute resolution) ─────────────────────
  /** Pre-Nov-2026 entries: every admin/scorekeeper save. New saves use the three below. */
  SCORE_OVERRIDDEN:      'score.overridden',
  SCORE_ENTERED:         'score.entered',
  SCORE_CHANGED:         'score.changed',
  SCORE_CLEARED:         'score.cleared',
  FORFEIT_RECORDED:      'forfeit.recorded',
  GAME_CANCELLED:        'game.cancelled',
  GAME_POSTPONED:        'game.postponed',
  GAME_RESTORED:         'game.restored',
  REGISTRATION_REMOVED:  'registration.removed',
  EVENT_STATUS_CHANGED:  'event.status_changed',
  MESSAGE_SENT:          'message.sent',

  // ── Tier 3: configuration & compliance ─────────────────────────────────────
  EVENT_CREATED:           'event.created',
  EVENT_UPDATED:           'event.updated',
  PAYMENT_SETTINGS_UPDATED:'payment_settings.updated',
  WAIVER_PUBLISHED:        'waiver.published',
  BRANDING_UPDATED:        'branding.updated',
  DOMAIN_CHANGED:          'domain.changed',
  DATA_EXPORT_GENERATED:   'data.export_generated',
  DATA_RETENTION_PURGE:    'data.retention_purge',
} as const

export type AuditAction = typeof AUDIT_ACTIONS[keyof typeof AUDIT_ACTIONS] | (string & {})

export interface AuditEntry {
  orgId: string
  actorUserId?: string | null   // null = system/cron
  actorLabel?: string | null    // snapshot of who did it (name/email)
  action: AuditAction
  targetType?: string | null    // e.g. 'league'
  targetId?: string | null
  targetLabel?: string | null   // snapshot label, survives target deletion
  metadata?: Record<string, unknown>
}

/**
 * Record an audit log entry. Non-fatal — failures are logged and swallowed so
 * audit logging never blocks the underlying action.
 */
export async function recordAuditLog(entry: AuditEntry): Promise<void> {
  try {
    const db = createServiceRoleClient()

    await db.from('audit_logs').insert({
      organization_id: entry.orgId,
      actor_user_id:   entry.actorUserId ?? null,
      actor_label:     entry.actorLabel ?? null,
      action:          entry.action,
      target_type:     entry.targetType ?? null,
      target_id:       entry.targetId ?? null,
      target_label:    entry.targetLabel ?? null,
      metadata:        (entry.metadata ?? {}) as Json,
    })
  } catch (err) {
    console.error('[audit] failed to record log:', entry.action, err)
  }
}

/**
 * Resolve the acting user from the current session for an audit entry.
 * Swallows errors (returns nulls) so it never blocks the underlying action.
 */
export async function getAuditActor(): Promise<{ actorUserId: string | null; actorLabel: string | null }> {
  try {
    const { createServerClient } = await import('@/lib/supabase/server')
    const supabase = await createServerClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { actorUserId: null, actorLabel: null }
    return { actorUserId: user.id, actorLabel: user.email ?? null }
  } catch {
    return { actorUserId: null, actorLabel: null }
  }
}

/** Human-readable label for an audit action (for the log viewer). */
export function auditActionLabel(action: string): string {
  const map: Record<string, string> = {
    'event.deleted':  'Event moved to trash',
    'event.restored': 'Event restored',
    'event.purged':   'Event permanently deleted',
    'member.role_changed':       'Member role changed',
    'member.removed':            'Member removed',
    'impersonation.started':     'Impersonation started',
    'impersonation.ended':       'Impersonation ended',
    'mfa.enrolled':              'Two-factor enabled',
    'mfa.disabled':              'Two-factor disabled',
    'mfa.backup_code_used':      'Backup code used',
    'subscription.changed':      'Subscription changed',
    'subscription.hibernated':   'Subscription hibernated',
    'subscription.resumed':      'Subscription resumed',
    'payment.manual_recorded':   'Manual payment recorded',
    'player.free_play_on':       'Plays free turned on',
    'player.free_play_off':      'Plays free turned off',
    'account.closure_requested': 'Account closure requested',
    // Tier 2
    'score.overridden':      'Score saved',
    'score.entered':         'Score entered',
    'score.changed':         'Score changed',
    'score.cleared':         'Score cleared',
    'forfeit.recorded':      'Forfeit recorded',
    'game.cancelled':        'Game cancelled',
    'game.postponed':        'Game postponed',
    'game.restored':         'Game restored',
    'registration.removed':  'Registration removed',
    'registration.free_agent_on':  'Marked as a free agent',
    'registration.free_agent_off': 'No longer a free agent',
    'event.status_changed':  'Event status changed',
    'message.sent':          'Message sent',
    // Tier 3
    'event.created':            'Event created',
    'event.updated':            'Event updated',
    'payment_settings.updated': 'Payment settings updated',
    'waiver.published':         'Waiver published',
    'branding.updated':         'Branding updated',
    'domain.changed':           'Custom domain changed',
    'data.export_generated':    'Data export generated',
    'data.retention_purge':     'Data retention purge',
  }
  return map[action] ?? action
}
