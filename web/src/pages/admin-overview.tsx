import type { Analytics } from '@queueless/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api.ts';
import { concerns } from '../lib/attention.ts';
import { useDoctors } from '../lib/doctors.ts';
import { dateLabel, minutes, percent } from '../lib/format.ts';
import { routeOf } from '../lib/route.ts';
import { Empty, ErrorState, Loading, PageTitle, Panel } from '../ui/kit.tsx';
import { RouteBadge } from '../ui/line.tsx';

const RANGES = [7, 30, 60];

export function AdminOverview() {
  const [days, setDays] = useState(30);
  const query = useQuery({
    queryKey: ['analytics', days],
    queryFn: () => api.get<Analytics>(`/api/analytics?days=${days}`),
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  return (
    <>
      <PageTitle
        title="Overview"
        intro={
          data
            ? `${dateLabel(data.from, { day: 'numeric', month: 'long' })} to ${dateLabel(data.to, { day: 'numeric', month: 'long', year: 'numeric' })}`
            : '\u00a0'
        }
        action={
          <fieldset className="flex rounded-full bg-sunken p-1">
            <legend className="sr-only">Period</legend>
            {RANGES.map((n) => (
              <label
                key={n}
                className="flex min-h-10 cursor-pointer items-center rounded-full px-4 text-sm font-bold text-muted has-checked:bg-ink has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink"
              >
                <input type="radio" name="days" className="sr-only" checked={days === n} onChange={() => setDays(n)} />
                {n} days
              </label>
            ))}
          </fieldset>
        }
      />
      {query.isError && !data ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !data ? (
        <Loading rows={4} />
      ) : data.seen === 0 && data.bookedTotal === 0 ? (
        <Empty title="No visits in this period">Figures appear here once patients have been seen.</Empty>
      ) : (
        <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2" aria-busy={query.isFetching}>
          <Attention data={data} />
          <Figures data={data} />
          <Panel title="Average wait by doctor">
            <DoctorBars data={data} kind="wait" />
          </Panel>
          <Panel title="No-shows by doctor">
            <DoctorBars data={data} kind="no-show" />
          </Panel>
          <Panel title="Average wait by day" className="lg:col-span-2">
            <DailyWaits daily={data.daily} average={data.averageWaitMinutes} />
          </Panel>
          <Panel title="Peak hours" className="lg:col-span-2">
            <PeakHours peak={data.peak} />
          </Panel>
          <Panel title="All figures by doctor" className="lg:col-span-2">
            <DoctorTable doctors={data.doctors} />
          </Panel>
        </div>
      )}
    </>
  );
}

/** The page opens with what is out of line, judged only against this clinic's own average for the period. */
function Attention({ data }: { data: Analytics }) {
  const list = concerns(data);
  return (
    <Panel title="Needs attention">
      {list.length === 0 ? (
        <Empty title="Nothing stands out">No doctor is far above the clinic’s average wait or no-show rate.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {list.map((c) => (
            <li key={c.doctorId + c.kind} className="py-3 first:pt-0">
              <p className="text-lg font-extrabold">
                {c.kind === 'wait'
                  ? `${c.doctorName}’s patients wait ${minutes(c.value)}`
                  : `${percent(c.value)} of ${c.doctorName}’s bookings are missed`}
              </p>
              <p className="text-muted">
                The clinic’s average is {c.kind === 'wait' ? minutes(c.clinic) : percent(c.clinic)}.{' '}
                {c.kind === 'wait' && (
                  <Link to={`/admin/doctors/${c.doctorId}`} className="font-bold text-ink underline underline-offset-4">
                    Review their hours
                  </Link>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Figures({ data }: { data: Analytics }) {
  const figures: [string, string, string][] = [
    ['Average wait', minutes(data.averageWaitMinutes), `Half waited under ${minutes(data.medianWaitMinutes)}`],
    ['No-show rate', percent(data.noShowRate), `${data.noShows} of ${data.bookedTotal} booked visits`],
    ['Patients seen', data.seen.toLocaleString('en-IN'), `${data.walkIns} walk-ins`],
    ['Average consultation', minutes(data.averageConsultMinutes), 'From start to finish'],
  ];
  return (
    <Panel title="Whole clinic">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5">
        {figures.map(([label, value, note]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="figure text-3xl">{value}</dd>
            <dd className="text-sm text-muted">{note}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

/** One bar per doctor in their own colour, with the clinic's average marked across all of them. */
function DoctorBars({ data, kind }: { data: Analytics; kind: 'wait' | 'no-show' }) {
  const cards = useDoctors().data;
  const show = kind === 'wait' ? minutes : percent;
  const clinic = kind === 'wait' ? data.averageWaitMinutes : data.noShowRate;
  const rows = data.doctors
    .map((d) => ({ ...d, value: kind === 'wait' ? d.averageWaitMinutes : d.noShowRate }))
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const top = Math.max(...rows.map((r) => r.value ?? 0), clinic ?? 0) || 1;
  return (
    <>
      <p className="mb-3 text-sm text-muted">The dark mark is the clinic’s average, {show(clinic)}.</p>
      <ul className="flex flex-col gap-3.5">
        {rows.map((r) => {
          const prefix = cards?.find((c) => c.id === r.doctorId)?.tokenPrefix;
          return (
            <li key={r.doctorId} data-route={routeOf(prefix ?? 'A')} className="grid grid-cols-[1.75rem_1fr] gap-x-3">
              <RouteBadge prefix={prefix ?? ''} className="size-7 text-sm" />
              <div>
                <p className="flex justify-between gap-3 leading-7">
                  <span className="truncate">{r.doctorName}</span>
                  <span className="figure">{show(r.value)}</span>
                </p>
                <div aria-hidden className="relative h-3 bg-sunken">
                  <div
                    className="h-full origin-left animate-draw rounded-r-sm bg-route"
                    style={{ width: `${((r.value ?? 0) / top) * 100}%` }}
                  />
                  {clinic !== null && (
                    <div
                      className="absolute -inset-y-1 w-1 border-x border-surface bg-ink"
                      style={{ left: `min(${(clinic / top) * 100}%, calc(100% - 4px))` }}
                    />
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const H = 240;
const PAD = { top: 16, right: 16, bottom: 28, left: 40 };

/** Draws the chart at its real width, so its labels stay readable on a phone. */
function useWidth(): [number, (el: HTMLElement | null) => void] {
  const [width, setWidth] = useState(900);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry!.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [width, ref];
}

function DailyWaits({ daily, average }: { daily: Analytics['daily']; average: number | null }) {
  const [active, setActive] = useState<number | null>(null);
  const [W, frame] = useWidth();
  const points = daily.filter((d) => d.averageWaitMinutes !== null);
  if (points.length === 0) return <p className="text-muted">No waits recorded yet.</p>;
  const top = Math.max(10, Math.ceil(Math.max(...points.map((p) => p.averageWaitMinutes!)) / 10) * 10);
  // Placed by calendar date, so days the clinic was closed leave a visible gap.
  const t = (date: string) => Date.parse(date);
  const first = t(points[0]!.date);
  const span = Math.max(1, t(points.at(-1)!.date) - first);
  const x = (date: string) => PAD.left + ((t(date) - first) / span) * (W - PAD.left - PAD.right);
  const y = (value: number) => H - PAD.bottom - (value / top) * (H - PAD.top - PAD.bottom);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date)},${y(p.averageWaitMinutes!)}`).join('');
  const ticks = [0, top / 2, top];
  const labels = points.filter((_, i) => i % Math.max(1, Math.ceil(points.length / (W < 500 ? 3 : 5))) === 0);
  const chosen = active === null ? null : points[active]!;
  const longest = points.reduce((a, b) => (b.averageWaitMinutes! > a.averageWaitMinutes! ? b : a));
  const describe = (p: (typeof points)[number]) =>
    `${dateLabel(p.date, { weekday: 'short', day: 'numeric', month: 'short' })}: ${minutes(p.averageWaitMinutes)}, ${p.seen} seen`;
  const move = (by: number) => setActive((a) => Math.min(points.length - 1, Math.max(0, (a ?? points.length) + by)));

  return (
    <div ref={frame}>
      <p aria-live="polite" className="mb-2 min-h-6 text-sm text-muted">
        {chosen ? (
          <span className="font-bold text-ink">{describe(chosen)}</span>
        ) : (
          `The longest was ${minutes(longest.averageWaitMinutes)} on ${dateLabel(longest.date, { weekday: 'long', day: 'numeric', month: 'long' })}. Minutes from check-in to being called, dashed line for the average.`
        )}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Average wait by day, from ${describe(points[0]!)} to ${describe(points.at(-1)!)}`}
        tabIndex={0}
        className="w-full"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          move(e.key === 'ArrowLeft' ? -1 : 1);
        }}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const at = ((e.clientX - box.left) / box.width) * W;
          const near = points.reduce(
            (best, p, i) => (Math.abs(x(p.date) - at) < Math.abs(x(points[best]!.date) - at) ? i : best),
            0,
          );
          setActive(near);
        }}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} className="stroke-line" />
            <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end" className="fill-muted text-[13px]">
              {tick}
            </text>
          </g>
        ))}
        {labels.map((p) => (
          <text
            key={p.date}
            x={x(p.date)}
            y={H - 6}
            textAnchor={p === points[0] ? 'start' : 'middle'}
            className="fill-muted text-[13px]"
          >
            {dateLabel(p.date, { day: 'numeric', month: 'short' })}
          </text>
        ))}
        {average !== null && (
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={y(average)}
            y2={y(average)}
            strokeDasharray="5 5"
            className="stroke-muted"
          />
        )}
        <path
          d={path}
          fill="none"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="stroke-ink"
        />
        {chosen && (
          <>
            <line
              x1={x(chosen.date)}
              x2={x(chosen.date)}
              y1={PAD.top}
              y2={H - PAD.bottom}
              className="stroke-line-strong"
            />
            <circle
              cx={x(chosen.date)}
              cy={y(chosen.averageWaitMinutes!)}
              r={5}
              strokeWidth={2}
              className="fill-ink stroke-surface"
            />
          </>
        )}
      </svg>
      <details className="mt-3">
        <summary className="min-h-11 py-2.5 text-sm font-bold">Show as a table</summary>
        <div
          className="relative mt-2 max-h-72 overflow-auto"
          tabIndex={0}
          role="region"
          aria-label="Average wait by day, table"
        >
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th className="py-1.5 font-medium">Day</th>
                <th className="py-1.5 text-right font-medium">Average wait</th>
                <th className="py-1.5 text-right font-medium">Seen</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {points.map((p) => (
                <tr key={p.date} className="border-t border-line">
                  <td className="py-1.5">{dateLabel(p.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                  <td className="py-1.5 text-right">{minutes(p.averageWaitMinutes)}</td>
                  <td className="py-1.5 text-right">{p.seen}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** One hue, light to dark. Text switches to white where the fill is dark enough. */
const SHADES = [
  'bg-sunken text-muted',
  'bg-[#dfe5ea]',
  'bg-[#bfcad3]',
  'bg-[#94a4b1]',
  'bg-[#475866] text-white',
  'bg-ink text-white',
];
const hourLabel = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`;

function PeakHours({ peak }: { peak: Analytics['peak'] }) {
  if (peak.length === 0) return <p className="text-muted">No arrivals recorded yet.</p>;
  const hours = peak.map((p) => p.hour);
  const from = Math.min(...hours);
  const columns = Array.from({ length: Math.max(...hours) - from + 1 }, (_, i) => from + i);
  const busiest = peak.reduce((a, b) => (b.arrivals > a.arrivals ? b : a));
  const value = (weekday: number, hour: number) =>
    peak.find((p) => p.weekday === weekday && p.hour === hour)?.arrivals ?? 0;
  const shade = (n: number) => SHADES[n === 0 ? 0 : Math.min(5, 1 + Math.floor((n / busiest.arrivals) * 4.999))]!;
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        Busiest on {WEEKDAYS[busiest.weekday - 1]} at {hourLabel(busiest.hour)}, with {busiest.arrivals.toFixed(1)}{' '}
        arrivals an hour on average. Darker means busier.
      </p>
      <div className="relative">
        <table className="w-full table-fixed border-separate border-spacing-0.5 text-center text-sm tabular-nums">
          <thead className="text-muted">
            <tr>
              <th className="w-10 font-medium">
                <span className="sr-only">Day</span>
              </th>
              {columns.map((hour) => (
                <th key={hour} className="pb-1 font-medium whitespace-nowrap">
                  <span className="max-sm:sr-only">{hourLabel(hour)}</span>
                  <span aria-hidden className="sm:hidden">
                    {hour % 12 || 12}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {WEEKDAYS.map((label, i) => (
              <tr key={label}>
                <th className="text-left font-medium text-muted">{label}</th>
                {columns.map((hour) => {
                  const n = value(i + 1, hour);
                  return (
                    <td
                      key={hour}
                      title={`${label} ${hourLabel(hour)}: ${n.toFixed(1)} arrivals`}
                      className={`h-9 rounded-sm ${shade(n)}`}
                    >
                      <span className={n === 0 ? 'sr-only' : 'max-sm:sr-only'}>{n.toFixed(1)}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const DoctorTable = ({ doctors }: { doctors: Analytics['doctors'] }) => (
  <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Figures by doctor">
    <table className="w-full min-w-140 text-left">
      <thead className="text-sm text-muted">
        <tr>
          <th className="pb-2 font-medium">Doctor</th>
          {['Seen', 'Average wait', 'Consultation', 'No-shows'].map((h) => (
            <th key={h} className="pb-2 text-right font-medium">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {doctors.map((d) => (
          <tr key={d.doctorId} className="border-t border-line">
            <th className="py-2.5 font-medium">{d.doctorName}</th>
            <td className="py-2.5 text-right">{d.seen}</td>
            <td className="py-2.5 text-right">{minutes(d.averageWaitMinutes)}</td>
            <td className="py-2.5 text-right">{minutes(d.averageConsultMinutes)}</td>
            <td className="py-2.5 text-right">{percent(d.noShowRate)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
