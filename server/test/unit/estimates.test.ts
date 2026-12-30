import { describe, expect, it } from 'vitest';
import {
  modelDuration,
  projectQueue,
  remainingMinutes,
  TURNOVER_MINUTES,
  type DurationModel,
} from '../../src/modules/estimates/engine.ts';
import { evaluate, SCENARIOS } from '../../src/modules/estimates/evaluate.ts';

const at = (time: string) => new Date(`2027-01-04T${time}:00Z`);
const repeat = (value: number, times: number) => Array.from({ length: times }, () => value);

describe('modelDuration', () => {
  it('falls back to slot length, then to the clinic average, then to the doctor', () => {
    expect(modelDuration({ recent: [], clinic: [], slotMinutes: 15 }).mean).toBe(15);
    expect(modelDuration({ recent: [], clinic: repeat(9, 50), slotMinutes: 15 }).mean).toBe(9);
    const few = modelDuration({ recent: repeat(20, 3), clinic: repeat(9, 50), slotMinutes: 15 }).mean;
    const many = modelDuration({ recent: repeat(20, 40), clinic: repeat(9, 50), slotMinutes: 15 }).mean;
    expect(few).toBeGreaterThan(9);
    expect(few).toBeLessThan(15);
    expect(many).toBeGreaterThan(18);
  });
  it('ignores a clinic average based on very few consultations', () => {
    expect(modelDuration({ recent: [], clinic: [90, 90], slotMinutes: 15 }).mean).toBe(15);
  });
  it('gives recent consultations more weight', () => {
    const slowing = modelDuration({ recent: [...repeat(20, 15), ...repeat(10, 15)], clinic: [], slotMinutes: 15 }).mean;
    const speeding = modelDuration({
      recent: [...repeat(10, 15), ...repeat(20, 15)],
      clinic: [],
      slotMinutes: 15,
    }).mean;
    expect(slowing).toBeGreaterThan(speeding + 2);
  });
  it('is barely moved by one consultation that ran for hours', () => {
    const normal = modelDuration({ recent: repeat(10, 30), clinic: [], slotMinutes: 15 }).mean;
    const outlier = modelDuration({ recent: [240, ...repeat(10, 29)], clinic: [], slotMinutes: 15 }).mean;
    expect(outlier - normal).toBeLessThan(2);
  });
});

describe('remainingMinutes', () => {
  const model = modelDuration({ recent: [8, 9, 10, 11, 12, 20, 22, 24], clinic: [], slotMinutes: 15 });
  it('falls as time passes, but a consultation that overruns is expected to continue', () => {
    expect(remainingMinutes(model, 5)).toBeLessThan(remainingMinutes(model, 0));
    // Past 15 minutes, only the long consultations are comparable.
    expect(remainingMinutes(model, 15)).toBeCloseTo(7, 5);
    expect(remainingMinutes(model, 60)).toBeGreaterThan(0);
  });
});

describe('projectQueue', () => {
  const model: DurationModel = { mean: 10, sd: 0, samples: [] };
  const each = 10 + TURNOVER_MINUTES;
  const base = { now: at('10:00'), opensAt: null, current: null, expected: [], off: [], graceMinutes: 10, model };
  const person = (id: string, time = '09:50', isEmergency = false) => ({ id, orderAt: at(time), isEmergency });
  const waits = (input: Partial<Parameters<typeof projectQueue>[0]> & { waiting: ReturnType<typeof person>[] }) =>
    projectQueue({ ...base, ...input }).map((p) => (+p.startAt - +at('10:00')) / 60_000);

  it('adds one consultation and changeover per person ahead', () => {
    expect(waits({ waiting: [person('a'), person('b'), person('c')] })).toEqual([0, each, 2 * each]);
  });
  it('includes the rest of a running consultation', () => {
    expect(waits({ waiting: [person('a')], current: { status: 'in_consultation', startedAt: at('09:56') } })).toEqual([
      6 + TURNOVER_MINUTES,
    ]);
    expect(waits({ waiting: [person('a')], current: { status: 'called', startedAt: null } })).toEqual([each]);
  });
  it('waits for the doctor’s break to end', () => {
    const off = [{ startAt: at('10:05'), endAt: at('10:35') }];
    expect(waits({ waiting: [person('a'), person('b')], off })).toEqual([0, 35]);
  });
  it('starts from opening time for patients who come early', () => {
    expect(waits({ waiting: [person('a')], opensAt: at('10:30') })).toEqual([30]);
  });
  it('allows for a booked patient who is due before a walk-in, unless they are past the grace period', () => {
    const waiting = [person('a', '10:06')];
    expect(waits({ waiting, expected: [{ startAt: at('10:05') }] })[0]).toBeCloseTo(0.9 * each);
    expect(waits({ waiting, expected: [{ startAt: at('09:55') }] })[0]).toBeCloseTo(0.5 * each);
    expect(waits({ waiting, expected: [{ startAt: at('09:49') }] })).toEqual([0]);
    expect(waits({ waiting, expected: [{ startAt: at('10:30') }] })).toEqual([0]);
  });
  it('does not make an emergency wait for bookings', () => {
    expect(waits({ waiting: [person('a', '10:06', true)], expected: [{ startAt: at('10:05') }] })).toEqual([0]);
  });
  it('shows a wider range further down the queue', () => {
    const list = projectQueue({
      ...base,
      model: { ...model, sd: 5 },
      waiting: ['a', 'b', 'c', 'd', 'e'].map((id) => person(id)),
    });
    const width = list.map((p) => p.maxMinutes - p.minMinutes);
    expect(width[4]).toBeGreaterThan(width[0]!);
    expect(list.every((p) => p.minMinutes >= 0 && p.maxMinutes % 5 === 0)).toBe(true);
  });
});

describe('measured accuracy', () => {
  it.each(SCENARIOS)('beats people-ahead times slot length: $name', ({ plan, historyDays }) => {
    const score = evaluate({ seed: 31337, days: 60, historyDays, plan });
    expect(score.predictions).toBeGreaterThan(300);
    expect(score.meanAbsoluteError).toBeLessThan(score.baselineError);
    expect(Math.abs(score.bias)).toBeLessThan(6);
    expect(score.insideRange).toBeGreaterThan(0.65);
  });
});
