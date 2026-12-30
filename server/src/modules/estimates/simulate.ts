import { addMinutes } from '../../core/time.ts';
import { compareQueue, effectiveTime } from '../queue/rules.ts';

/** Small seeded generator (mulberry32), so simulated days are identical on every run. */
export function createRandom(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (): number => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return {
    next,
    normal,
    int: (max: number) => Math.floor(next() * max),
    /** Consultation lengths are skewed: most are short, a few run very long. */
    skewed: (mean: number, variation: number) => {
      const sigma = Math.sqrt(Math.log(1 + variation * variation));
      return Math.exp(Math.log(mean) - (sigma * sigma) / 2 + sigma * normal());
    },
  };
}
export type Random = ReturnType<typeof createRandom>;

export interface DayPlan {
  open: Date;
  close: Date;
  slotMinutes: number;
  /** The doctor's true average, which may differ from the slot length. */
  meanMinutes: number;
  variation: number;
  bookedShare: number;
  noShowRate: number;
  walkInsPerHour: number;
  graceMinutes: number;
}

export interface SimulatedPatient {
  slotAt: Date | null;
  arrivedAt: Date | null; // Null for a no-show.
  effectiveAt: Date;
  isEmergency: boolean;
  calledAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
}

/** Plays out one clinic session using the real queue rules. */
export function simulateDay(random: Random, plan: DayPlan): SimulatedPatient[] {
  const { open, close, slotMinutes, graceMinutes } = plan;
  const patients: SimulatedPatient[] = [];
  const add = (slotAt: Date | null, arrivedAt: Date | null, isEmergency = false) =>
    patients.push({
      slotAt,
      arrivedAt,
      isEmergency,
      effectiveAt: arrivedAt ? effectiveTime({ slotAt, arrivedAt, graceMinutes }) : slotAt!,
      calledAt: null,
      startedAt: null,
      finishedAt: null,
    });

  for (let slot = open; addMinutes(slot, slotMinutes) <= close; slot = addMinutes(slot, slotMinutes)) {
    if (random.next() > plan.bookedShare) continue;
    if (random.next() < plan.noShowRate) add(slot, null);
    else add(slot, addMinutes(slot, Math.max(-55, random.normal() * 11 - 12)));
  }
  let walkIn = open;
  for (;;) {
    walkIn = addMinutes(walkIn, (-Math.log(1 - random.next()) * 60) / plan.walkInsPerHour);
    if (walkIn >= addMinutes(close, -30)) break;
    add(null, walkIn, random.next() < 0.04);
  }

  // Doctors often start a few minutes late.
  let clock = addMinutes(open, Math.max(0, 4 + random.normal() * 5));
  const left = patients.filter((p) => p.arrivedAt !== null);
  while (left.length > 0) {
    const here = left.filter((p) => p.arrivedAt! <= clock);
    if (here.length === 0) {
      clock = left.reduce((min, p) => (p.arrivedAt! < min ? p.arrivedAt! : min), left[0]!.arrivedAt!);
      continue;
    }
    const orderable = here.map((p) => ({
      p,
      id: '',
      tokenNumber: 0,
      isEmergency: p.isEmergency,
      orderAt: p.isEmergency ? p.arrivedAt! : p.effectiveAt,
    }));
    const { p } = orderable.sort(compareQueue)[0]!;
    p.calledAt = clock;
    p.startedAt = addMinutes(clock, 0.5 + random.next() * 1.5);
    p.finishedAt = addMinutes(p.startedAt, Math.max(2, random.skewed(plan.meanMinutes, plan.variation)));
    clock = addMinutes(p.finishedAt, 0.3 + random.next());
    left.splice(left.indexOf(p), 1);
  }
  return patients;
}
