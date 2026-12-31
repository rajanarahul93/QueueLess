import type { DoctorQueue, QueueEntry } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Check, Play, Undo2, UserX } from 'lucide-react';
import { api } from '../lib/api.ts';
import { time } from '../lib/format.ts';
import { useNow } from '../lib/hooks.ts';
import { useLiveInterval } from '../lib/live.ts';
import { routeOf } from '../lib/route.ts';
import { useTimezone } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import { Button, Empty, ErrorState, FormError, Loading, PageTitle, Panel } from '../ui/kit.tsx';
import { EntryBadges, placeReason, QueueList } from '../ui/queue-list.tsx';

const elapsed = (from: string, now: number) => {
  const seconds = Math.max(0, Math.floor((now - Date.parse(from)) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

function Timer({ from, label }: { from: string; label: string }) {
  const now = useNow(1000);
  return (
    <div className="text-right">
      <p className="font-medium">{label}</p>
      <p className="token text-3xl">{elapsed(from, now)}</p>
    </div>
  );
}

export function Consulting() {
  const tz = useTimezone();
  const client = useQueryClient();
  const queue = useQuery({
    queryKey: ['own-queue'],
    queryFn: () => api.get<DoctorQueue>('/api/queues/own'),
    refetchInterval: useLiveInterval(),
  });
  const act = useSubmit({
    mutationFn: async (steps: string[], attempt) => {
      for (const step of steps) await api.post<QueueEntry>(`/api/queue/${step}`, undefined, attempt);
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['own-queue'] }),
  });
  if (queue.isPending) return <Loading />;
  if (queue.isError && !queue.data) return <ErrorState error={queue.error} retry={() => void queue.refetch()} />;
  const { current, waiting, expected, done } = queue.data;
  const seen = done.filter((e) => e.status === 'completed').length;
  const next = waiting[0];
  const run = (...steps: string[]) => act.mutate(steps);

  const primary = 'mt-6 min-h-16 w-full text-xl';

  return (
    <div data-route={routeOf(queue.data.doctor.tokenPrefix)}>
      <PageTitle
        title="Consulting"
        intro={`${waiting.length} waiting, ${expected.length} still to arrive, ${seen} seen today`}
      />
      <div className="grid items-start gap-x-14 gap-y-8 lg:grid-cols-[1.1fr_1fr]">
        <div className="lg:sticky lg:top-6">
          <section
            aria-live="polite"
            aria-label="Current patient"
            className={`rounded-panel p-5 sm:p-7 ${current ? 'on-colour bg-route text-white' : 'ring-3 ring-route ring-inset'}`}
          >
            {current ? (
              <div key={current.id} className="animate-rise">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-medium">{current.status === 'called' ? 'Called' : 'In consultation'}</p>
                    <p className="token text-6xl/none sm:text-7xl/none">{current.token}</p>
                  </div>
                  <Timer
                    key={current.status}
                    from={current.startedAt ?? current.calledAt!}
                    label={current.startedAt ? 'Consultation' : 'Since called'}
                  />
                </div>
                <p className="mt-5 flex flex-wrap items-center gap-2 text-2xl font-extrabold">
                  {current.patientName} <EntryBadges entry={current} />
                </p>
                <p>{placeReason(current, tz)}</p>
                {(current.emergencyReason ?? current.reason) && (
                  <p className="mt-3 text-lg font-bold">{current.emergencyReason ?? current.reason}</p>
                )}
              </div>
            ) : (
              <div className="min-h-28">
                <p className="text-3xl font-extrabold tracking-tight">
                  {next ? 'Ready for the next patient' : 'Nobody is waiting'}
                </p>
                <p className="mt-2 text-lg">
                  {next
                    ? `${next.token}, ${next.patientName}, is first in line.`
                    : expected[0]
                      ? `Next booking is at ${time(expected[0].startAt, tz)}. Patients appear here when they check in.`
                      : 'Patients appear here when they check in.'}
                </p>
              </div>
            )}
            {/* One main button, always in the same place. What it does follows the patient's state. */}
            {!current ? (
              <Button
                icon={BellRing}
                className={primary}
                busy={act.isPending}
                disabled={!next}
                onClick={() => run('call-next')}
              >
                Call next patient
              </Button>
            ) : current.status === 'called' ? (
              <Button
                variant="inverse"
                icon={Play}
                className={primary}
                busy={act.isPending}
                onClick={() => run(`${current.id}/start`)}
              >
                Start consultation
              </Button>
            ) : (
              <Button
                variant="inverse"
                icon={Check}
                className={primary}
                busy={act.isPending}
                onClick={() => run(`${current.id}/finish`, ...(next ? ['call-next'] : []))}
              >
                {next ? 'Finish and call next' : 'Finish consultation'}
              </Button>
            )}
          </section>
          <div className="mt-3 flex min-h-12 flex-wrap gap-1">
            {current?.status === 'called' && (
              <>
                <Button
                  variant="quiet"
                  icon={Undo2}
                  disabled={act.isPending}
                  onClick={() => run(`${current.id}/return`)}
                >
                  Not here yet
                </Button>
                <Button
                  variant="quiet"
                  icon={UserX}
                  disabled={act.isPending}
                  onClick={() => run(`${current.id}/no-show`)}
                >
                  No-show
                </Button>
              </>
            )}
            {current?.status === 'in_consultation' && next && (
              <Button variant="quiet" disabled={act.isPending} onClick={() => run(`${current.id}/finish`)}>
                Finish without calling
              </Button>
            )}
          </div>
          <FormError error={act.error} />
        </div>
        <Panel title="Waiting">
          {waiting.length === 0 ? (
            <Empty title="The waiting list is empty" />
          ) : (
            <QueueList label="Waiting patients" entries={waiting} />
          )}
        </Panel>
      </div>
    </div>
  );
}
