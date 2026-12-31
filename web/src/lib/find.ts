import type { DoctorQueue } from '@queueless/shared';

export interface Found {
  id: string;
  doctorId: string;
  doctorName: string;
  /** A token, or the booked time for someone who has not arrived. */
  token: string | null;
  startAt: string | null;
  name: string;
  state: 'current' | 'waiting' | 'expected' | 'done';
}

/** Finds today's patients at every doctor by name, token or phone. People reception can still act on come first. */
export function findPatients(queues: DoctorQueue[], query: string): Found[] {
  const text = query.trim().toLowerCase();
  // "a13" and "A-013" are the same token, and phone numbers are written with or without spaces.
  const token = /^([a-z]{1,2})-?0*(\d+)$/.exec(text);
  const digits = text.replace(/[\s+-]/g, '');
  const matches = (name: string, phone: string | null, own: string | null) =>
    name.toLowerCase().includes(text) ||
    (token !== null && own?.toLowerCase().replace(/-0*/, '-') === `${token[1]}-${token[2]}`) ||
    (/^\d{3,}$/.test(digits) && (phone ?? '').replace(/\D/g, '').includes(digits));
  if (!text) return [];
  const order = { expected: 0, waiting: 1, current: 2, done: 3 };
  return queues
    .flatMap((q): Found[] => {
      const from = { doctorId: q.doctor.id, doctorName: q.doctor.fullName };
      const entry = (e: DoctorQueue['waiting'][number], state: Found['state']): Found[] =>
        matches(e.patientName, e.patientPhone, e.token)
          ? [{ ...from, id: e.id, token: e.token, startAt: null, name: e.patientName, state }]
          : [];
      return [
        ...(q.current ? entry(q.current, 'current') : []),
        ...q.waiting.flatMap((e) => entry(e, 'waiting')),
        ...q.done.flatMap((e) => entry(e, 'done')),
        ...q.expected.flatMap((v): Found[] =>
          matches(v.patientName, v.patientPhone, null)
            ? [{ ...from, id: v.id, token: null, startAt: v.startAt, name: v.patientName, state: 'expected' }]
            : [],
        ),
      ];
    })
    .sort((a, b) => order[a.state] - order[b.state]);
}
