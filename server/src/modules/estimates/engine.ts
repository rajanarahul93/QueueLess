import { addMinutes, minutesBetween } from '../../core/time.ts';
import { overlaps, type Interval } from '../doctors/slots.ts';

/** How many of a doctor's latest consultations to consider, and how fast older ones lose influence. */
export const RECENT_LIMIT = 40;
const HALF_LIFE = 15;
/** The clinic-wide or slot-length guess counts as much as this many real consultations. */
const PRIOR_WEIGHT = 5;
const MIN_CLINIC_SAMPLES = 10;
/** Minutes between one consultation ending and the next starting: calling, walking in, sitting down. */
export const TURNOVER_MINUTES = 2;
/** Chance that a booked patient who has not arrived yet will still turn up in time to keep their place. */
const ARRIVAL_CHANCE = 0.9;
const LATE_ARRIVAL_CHANCE = 0.5;
/** Booked patients typically check in about this long before their slot. */
const TYPICAL_EARLY_MINUTES = 12;
/** Width of the range shown to patients: about 80% if errors were normally distributed. */
const RANGE_Z = 1.28;

export interface DurationModel {
  mean: number;
  sd: number;
  /** Outlier-limited durations, used to judge how much longer a running consultation will take. */
  samples: number[];
}

const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/**
 * Typical consultation length for one doctor. Recent consultations count most and extreme ones are capped.
 * With little data the answer leans on the clinic average, and with none at all on the doctor's slot length.
 */
export function modelDuration(input: { recent: number[]; clinic: number[]; slotMinutes: number }): DurationModel {
  const { recent, clinic, slotMinutes } = input;
  const clinicCap = clinic.length >= MIN_CLINIC_SAMPLES ? 3 * median(clinic) : null;
  const prior = clinicCap === null ? slotMinutes : average(clinic.map((d) => Math.min(d, clinicCap)));
  if (recent.length === 0) return { mean: prior, sd: prior * 0.5, samples: [] };

  const cap = 3 * median(recent);
  const samples = recent.map((d) => Math.min(d, cap));
  const weights = samples.map((_, i) => 0.5 ** (i / HALF_LIFE));
  const total = weights.reduce((a, b) => a + b, 0);
  const own = samples.reduce((sum, d, i) => sum + d * weights[i]!, 0) / total;
  const variance = samples.reduce((sum, d, i) => sum + weights[i]! * (d - own) ** 2, 0) / total;
  // Unequal weights carry less information than their count suggests.
  const effective = total ** 2 / weights.reduce((a, w) => a + w * w, 0);
  const trust = effective / (effective + PRIOR_WEIGHT);
  return {
    mean: trust * own + (1 - trust) * prior,
    sd: trust * Math.sqrt(variance) + (1 - trust) * prior * 0.5,
    samples,
  };
}

/** Expected minutes left in a consultation that has already run for `elapsed` minutes. */
export function remainingMinutes(model: DurationModel, elapsed: number): number {
  const longer = model.samples.filter((d) => d > elapsed);
  // Compare with past consultations that also ran at least this long.
  if (longer.length >= 3) return average(longer) - elapsed;
  return Math.max(model.mean - elapsed, model.mean * 0.3);
}

export interface Projection {
  id: string;
  startAt: Date;
  minMinutes: number;
  maxMinutes: number;
}

/** Walks through the queue in order and predicts when each waiting patient will be seen. */
export function projectQueue(input: {
  now: Date;
  /** The doctor's first working period today, so patients who arrive before opening get a true estimate. */
  opensAt: Date | null;
  current: { status: 'called' | 'in_consultation'; startedAt: Date | null } | null;
  waiting: { id: string; orderAt: Date; isEmergency: boolean }[];
  /** Booked patients who have not checked in. Those with earlier slots may still go first. */
  expected: { startAt: Date }[];
  off: Interval[];
  graceMinutes: number;
  model: DurationModel;
}): Projection[] {
  const { now, model, current, graceMinutes } = input;
  const perPatient = model.mean + TURNOVER_MINUTES;
  let clock = input.opensAt && input.opensAt > now && !current ? input.opensAt : now;
  let variance = 0;

  if (current) {
    const elapsed = current.startedAt ? Math.max(0, minutesBetween(current.startedAt, now)) : null;
    clock = addMinutes(clock, elapsed === null ? perPatient : remainingMinutes(model, elapsed) + TURNOVER_MINUTES);
    variance += model.sd ** 2 * (elapsed === null ? 1 : 0.6);
  }
  const skipBreaks = () => {
    for (const off of [...input.off].sort((a, b) => +a.startAt - +b.startAt)) {
      if (overlaps(off, { startAt: clock, endAt: addMinutes(clock, 1) })) clock = off.endAt;
    }
  };
  // After the grace period a late patient joins by arrival time, so they no longer go ahead of anyone.
  const pending = input.expected
    .filter((e) => addMinutes(e.startAt, graceMinutes) >= now)
    .sort((a, b) => +a.startAt - +b.startAt);

  return input.waiting.map((entry) => {
    skipBreaks();
    while (!entry.isEmergency && pending[0] && pending[0].startAt < entry.orderAt) {
      const slot = pending[0].startAt;
      // If they are not likely to be here by then, this patient is called first.
      if (addMinutes(slot, -TYPICAL_EARLY_MINUTES) > clock) break;
      pending.shift();
      const chance = slot < now ? LATE_ARRIVAL_CHANCE : ARRIVAL_CHANCE;
      clock = addMinutes(clock, chance * perPatient);
      variance += chance * model.sd ** 2 + chance * (1 - chance) * perPatient ** 2;
      skipBreaks();
    }
    const startAt = clock;
    const wait = minutesBetween(now, startAt);
    const margin = RANGE_Z * Math.sqrt(variance);
    const minMinutes = Math.floor(Math.max(0, wait - margin) / 5) * 5;
    const maxMinutes = Math.max(5, Math.ceil((wait + margin) / 5) * 5);
    clock = addMinutes(clock, perPatient);
    variance += model.sd ** 2;
    return { id: entry.id, startAt, minMinutes, maxMinutes };
  });
}
