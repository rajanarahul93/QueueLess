import { addMinutes, minutesBetween } from '../../core/time.ts';
import { compareQueue } from '../queue/rules.ts';
import { modelDuration, projectQueue, RECENT_LIMIT } from './engine.ts';
import { createRandom, simulateDay, type DayPlan, type SimulatedPatient } from './simulate.ts';

export interface Score {
  predictions: number;
  meanAbsoluteError: number;
  baselineError: number;
  bias: number;
  withinTen: number;
  insideRange: number;
}

/**
 * Asks the engine for an estimate each time a simulated patient checks in, using only what the clinic would
 * know at that moment, then compares it with when that patient was really seen. The baseline is the common
 * rule of thumb: people ahead multiplied by the slot length.
 */
export function evaluate(input: {
  seed: number;
  days: number;
  historyDays: number;
  plan: Omit<DayPlan, 'open' | 'close'>;
}): Score {
  const random = createRandom(input.seed);
  const { plan, days, historyDays } = input;
  const errors: number[] = [];
  const baseline: number[] = [];
  let covered = 0;
  const history: number[] = [];
  const finishDay = (day: SimulatedPatient[]) =>
    day
      .filter((p) => p.finishedAt)
      .sort((a, b) => +a.finishedAt! - +b.finishedAt!)
      .forEach((p) => history.unshift(minutesBetween(p.startedAt!, p.finishedAt!)));

  for (let d = -historyDays; d < days; d++) {
    const open = new Date(Date.UTC(2027, 0, 4, 3, 30) + d * 86_400_000);
    const day = simulateDay(random, { ...plan, open, close: addMinutes(open, 240) });
    if (d >= 0) {
      for (const patient of day) {
        const now = patient.arrivedAt;
        if (!now || patient.isEmergency) continue;
        const inRoom = day.find((p) => p.calledAt && p.calledAt <= now && p.finishedAt! > now);
        const waiting = day
          .filter((p) => p.arrivedAt && p.arrivedAt <= now && p.calledAt! > now)
          .map((p) => ({
            p,
            id: '',
            tokenNumber: 0,
            isEmergency: p.isEmergency,
            orderAt: p.isEmergency ? p.arrivedAt! : p.effectiveAt,
          }))
          .sort(compareQueue);
        const index = waiting.findIndex((w) => w.p === patient);
        if (index < 0) continue; // Seen immediately, so there was nothing to predict.
        const finishedToday = day
          .filter((p) => p.finishedAt && p.finishedAt <= now)
          .sort((a, b) => +b.finishedAt! - +a.finishedAt!);
        const recent = [...finishedToday.map((p) => minutesBetween(p.startedAt!, p.finishedAt!)), ...history].slice(
          0,
          RECENT_LIMIT,
        );
        const estimate = projectQueue({
          now,
          opensAt: open,
          current: inRoom
            ? { status: 'in_consultation', startedAt: inRoom.startedAt! <= now ? inRoom.startedAt : null }
            : null,
          waiting,
          expected: day
            .filter((p) => p.slotAt && (!p.arrivedAt || p.arrivedAt > now))
            .map((p) => ({ startAt: p.slotAt! })),
          off: [],
          graceMinutes: plan.graceMinutes,
          model: modelDuration({ recent, clinic: [], slotMinutes: plan.slotMinutes }),
        })[index]!;
        const actual = minutesBetween(now, patient.startedAt!);
        errors.push(minutesBetween(now, estimate.startAt) - actual);
        baseline.push((index + (inRoom ? 1 : 0)) * plan.slotMinutes - actual);
        if (actual >= estimate.minMinutes && actual <= estimate.maxMinutes) covered++;
      }
    }
    finishDay(day);
  }
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  return {
    predictions: errors.length,
    meanAbsoluteError: mean(errors.map(Math.abs)),
    baselineError: mean(baseline.map(Math.abs)),
    bias: mean(errors),
    withinTen: errors.filter((e) => Math.abs(e) <= 10).length / errors.length,
    insideRange: covered / errors.length,
  };
}

const base = {
  slotMinutes: 15,
  meanMinutes: 11,
  variation: 0.45,
  bookedShare: 0.68,
  noShowRate: 0.09,
  walkInsPerHour: 0.9,
  graceMinutes: 10,
};
export const SCENARIOS: { name: string; historyDays: number; plan: Omit<DayPlan, 'open' | 'close'> }[] = [
  { name: 'Typical day', historyDays: 5, plan: base },
  { name: 'Busy, many walk-ins', historyDays: 5, plan: { ...base, bookedShare: 0.8, walkInsPerHour: 1.6 } },
  { name: 'Slow doctor, overruns every slot', historyDays: 5, plan: { ...base, meanMinutes: 18, bookedShare: 0.6 } },
  { name: 'Very variable consultations', historyDays: 5, plan: { ...base, variation: 0.8 } },
  { name: 'Many no-shows', historyDays: 5, plan: { ...base, noShowRate: 0.25 } },
  { name: 'New doctor, no history', historyDays: 0, plan: base },
];
