/** Prints the wait-time engine's measured error. Run with: npm run eval:waits */
import { evaluate, SCENARIOS } from './evaluate.ts';

const pct = (n: number) => `${(n * 100).toFixed(0)}%`;
const min = (n: number) => `${n.toFixed(1)} min`;
console.log('| Scenario | Predictions | Mean error | Rule of thumb | Bias | Within 10 min | Inside shown range |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
for (const { name, historyDays, plan } of SCENARIOS) {
  // A new doctor is judged on many separate first days, not on later days that already have history.
  const runs =
    historyDays === 0
      ? Array.from({ length: 200 }, (_, i) => evaluate({ seed: 9000 + i, days: 1, historyDays, plan }))
      : [evaluate({ seed: 4242, days: 200, historyDays, plan })];
  const n = runs.reduce((a, r) => a + r.predictions, 0);
  const avg = (key: 'meanAbsoluteError' | 'baselineError' | 'bias' | 'withinTen' | 'insideRange') =>
    runs.reduce((a, r) => a + r[key] * r.predictions, 0) / n;
  console.log(
    `| ${name} | ${n} | ${min(avg('meanAbsoluteError'))} | ${min(avg('baselineError'))} | ${min(avg('bias'))} | ${pct(avg('withinTen'))} | ${pct(avg('insideRange'))} |`,
  );
}
