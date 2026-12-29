import type { Db } from '../db.js';

export type EventType =
  | 'appointment.created' | 'appointment.preparo' | 'appointment.confirmed' | 'appointment.cancelled'
  | 'appointment.rescheduled' | 'appointment.no_show' | 'appointment.completed' | 'appointment.reminder' | 'appointment.same_day_reminder' | 'appointment.release_warning' | 'waitlist.slot_offered' | 'appointment.family_booked' | 'booking.invitation' | 'appointment.earlier_slot_offered' | 'appointment.transferred' | 'standby.slot_available' | 'professional.daily_agenda' | 'appointment.swapped' | 'second_opinion.triaged' | 'waitlist.deadline_near'
  | 'discharge.followup_needed' | 'callback.unreachable' | 'portal.message_replied' | 'appointment.companion_reminder' | 'appointment.prep_check' | 'lab.critical_followup'
  | 'appointment.pharma_validated' | 'appointment.authorization_updated' | 'waitlist.slot_available' | 'appointment.survey'
  | 'waitlist.added' | 'waitlist.grade_opened' | 'inventory.low_stock' | 'report.ready' | 'billing.reminder'
  | 'appointment.telehealth' | 'patient.portal' | 'document.signature_requested'
  | 'quote.sent' | 'follow_up.due' | 'screening.invitation' | 'appointment.delayed' | 'group_session.notice'
  | 'fit_in_request.declined' | 'patient.deceased' | 'walk_in.booked'
  | 'appointment.aftercare' | 'patient.reactivation' | 'task_force.invitation'
  | 'appointment.authorization_requested' | 'queue.turn_near' | 'queue.ticket_issued';

/**
 * Transactional outbox: o evento é gravado na MESMA transação da mudança de estado.
 * O worker entrega com retry/backoff. Nunca há evento de algo que sofreu rollback.
 */
export async function enqueue(db: Db, tenantId: string, type: EventType, data: unknown) {
  await db.query(
    `INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
     SELECT tenant_id, id, $2, $3 FROM webhook_subscriptions
     WHERE tenant_id = $1 AND active AND ($2 = ANY(events) OR '*' = ANY(events))`,
    [tenantId, type, JSON.stringify(data)]);
}
