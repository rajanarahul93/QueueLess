import type { Settings } from '@queueless/shared';
import type { Op } from '../../core/context.ts';
import { audit } from '../../core/audit.ts';
import { conflict } from '../../core/errors.ts';
import { publish } from '../../core/events.ts';
import type { Db } from '../../db/types.ts';

const COLUMNS = {
  name: 'name',
  address: 'address',
  phone: 'phone',
  emergencyNumber: 'emergency_number',
  mentalHealthNumber: 'mental_health_number',
  timezone: 'timezone',
  openingHours: 'opening_hours',
  parkingInfo: 'parking_info',
  paymentInfo: 'payment_info',
  whatToBring: 'what_to_bring',
  minNoticeMinutes: 'min_notice_minutes',
  maxDaysAhead: 'max_days_ahead',
  cancelCutoffMinutes: 'cancel_cutoff_minutes',
  graceMinutes: 'grace_minutes',
  checkinOpensMinutes: 'checkin_opens_minutes',
  maxUpcoming: 'max_upcoming',
} as const satisfies Record<keyof Settings, string>;

export async function getSettings(db: Db): Promise<Settings & { displayKey: string }> {
  const row = await db.selectFrom('clinic_settings').selectAll().executeTakeFirstOrThrow();
  const settings = Object.fromEntries(Object.entries(COLUMNS).map(([key, column]) => [key, row[column]]));
  return { ...(settings as Settings), displayKey: row.display_key };
}

export async function saveSettings(db: Db, input: Settings): Promise<void> {
  const values = Object.fromEntries(
    Object.entries(COLUMNS).map(([key, column]) => [column, input[key as keyof Settings]]),
  );
  await db.updateTable('clinic_settings').set(values).execute();
}

export async function updateSettings(op: Op, input: Settings): Promise<Settings> {
  const before = await getSettings(op.db);
  if (before.timezone !== input.timezone) {
    // Every open visit is stored under its date in the old timezone.
    const open = await op.db
      .selectFrom('appointments')
      .select('id')
      .where('status', 'in', ['booked', 'checked_in'])
      .limit(1)
      .executeTakeFirst();
    const queued = await op.db
      .selectFrom('queue_entries')
      .select('id')
      .where('status', 'in', ['waiting', 'called', 'in_consultation'])
      .limit(1)
      .executeTakeFirst();
    if (open ?? queued)
      throw conflict('has_bookings', 'The timezone cannot change while there are booked or waiting patients.');
  }
  await saveSettings(op.db, input);
  const changed = (Object.keys(COLUMNS) as (keyof Settings)[]).filter((key) => before[key] !== input[key]);
  await audit(op, { action: 'settings.updated', entityType: 'settings', entityId: '1', details: { changed } });
  await publish(op.db, { event: { type: 'settings' } });
  return input;
}
