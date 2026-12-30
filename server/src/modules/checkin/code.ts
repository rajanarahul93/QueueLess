import { sign, verifySignature } from '../../core/crypto.ts';

const WINDOW_MS = 5 * 60_000;

/** The code in the waiting-room QR. It changes every five minutes and needs no storage. */
export function checkInCode(secret: string, now: Date): string {
  const window = Math.floor(now.getTime() / WINDOW_MS);
  return `${window}.${sign(secret, 'checkin', String(window))}`;
}

/** Accepts the current and previous code, so a patient has at least five minutes to log in after scanning. */
export function isValidCheckInCode(secret: string, code: string, now: Date): boolean {
  const [window = '', signature = ''] = code.split('.');
  const age = Math.floor(now.getTime() / WINDOW_MS) - Number(window);
  return (age === 0 || age === 1) && verifySignature(secret, 'checkin', window, signature);
}
