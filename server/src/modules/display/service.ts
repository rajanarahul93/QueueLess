import type { DisplayBoard, DisplayLink } from '@queueless/shared';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { audit } from '../../core/audit.ts';
import type { Op } from '../../core/context.ts';
import { hashToken } from '../../core/crypto.ts';
import { publish } from '../../core/events.ts';
import { qrDataUrl } from '../../core/qr.ts';
import { checkInCode } from '../checkin/code.ts';
import { getQueues } from '../queue/service.ts';
import { getSettings } from '../settings/service.ts';

const NEXT_SHOWN = 4;

/**
 * The public board: tokens only, never names. The check-in code is included only for the clinic's own
 * screen, which proves itself with the display key. Otherwise anyone could check in from home.
 */
export async function getBoard(op: Op, key: string | undefined): Promise<DisplayBoard> {
  const settings = await getSettings(op.db);
  const trusted = key !== undefined && timingSafeEqual(hashToken(key), hashToken(settings.displayKey));
  const checkInUrl = trusted ? `${op.config.PUBLIC_URL}/check-in#${checkInCode(op.config.APP_SECRET, op.now)}` : null;
  const queues = (await getQueues(op)).sort((a, b) =>
    a.doctor.room.localeCompare(b.doctor.room, 'en', { numeric: true }),
  );
  return {
    clinicName: settings.name,
    timezone: settings.timezone,
    serverTime: op.now.toISOString(),
    checkInUrl,
    checkInQr: checkInUrl && (await qrDataUrl(checkInUrl)),
    doctors: queues.map((q) => ({
      doctorId: q.doctor.id,
      doctorName: q.doctor.fullName,
      room: q.doctor.room,
      current: q.current && { token: q.current.token, status: q.current.status as 'called' | 'in_consultation' },
      next: q.waiting.slice(0, NEXT_SHOWN).map((e) => e.token),
      waitingCount: q.waiting.length,
    })),
  };
}

/** The key sits after the #, so it never reaches server logs or other sites. */
export async function getDisplayLink(op: Op): Promise<DisplayLink> {
  return { url: `${op.config.PUBLIC_URL}/display#${(await getSettings(op.db)).displayKey}` };
}

export async function replaceDisplayKey(op: Op): Promise<DisplayLink> {
  await op.db.updateTable('clinic_settings').set({ display_key: randomUUID() }).execute();
  await audit(op, { action: 'display.key_replaced', entityType: 'settings', entityId: '1' });
  await publish(op.db, { event: { type: 'settings' } });
  return getDisplayLink(op);
}
