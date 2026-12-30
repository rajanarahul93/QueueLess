import type { Op } from './context.ts';

export interface AuditEvent {
  action: string;
  entityType: 'user' | 'doctor' | 'schedule' | 'settings' | 'appointment' | 'queue_entry';
  entityId: string;
  from?: string | null;
  to?: string | null;
  details?: Record<string, unknown>;
}

/** Written in the same transaction as the change, so neither can exist without the other. */
export async function audit(op: Op, event: AuditEvent): Promise<void> {
  await op.db
    .insertInto('audit_log')
    .values({
      at: op.now,
      actor_id: op.actor.id,
      actor_role: op.actor.role,
      action: event.action,
      entity_type: event.entityType,
      entity_id: event.entityId,
      from_status: event.from ?? null,
      to_status: event.to ?? null,
      details: JSON.stringify(event.details ?? {}),
    })
    .execute();
}
