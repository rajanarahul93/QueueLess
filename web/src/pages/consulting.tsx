import type { DoctorQueue, QueueEntry } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Check, Play, Undo2, UserX } from 'lucide-react';
import { api } from '../lib/api.ts';
import { time } from '../lib/format.ts';
import { useNow } from '../lib/hooks.ts';
import { useLiveInterval } from '../lib/live.ts';
import { useTimezone } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import { Badge, Button, Empty, ErrorState, FormError, Loading, PageTitle, Panel } from '../ui/kit.tsx';
import { EntryBadges, placeReason, QueueList } from '../ui/queue-list.tsx';

const elapsed = (from: string, now: number) => {
  const seconds = Math.max(0, Math.floor((now - Date.parse(from)) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

function Timer({ from, label }: { from: string; label: string }) {
  const now = useNow(1000);
  return (
    <div className="text-right">
      <p className="text-sm text-muted">{label}</p>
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

  return (
    <>
      <PageTitle
        title="Consulting"
        intro={`${waiting.length} waiting · ${expected.length} still to arrive · ${seen} seen today`}
      />
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_1fr]">
        <div className="flex flex-col gap-4 xl:sticky xl:top-8">
          <section
            aria-live="polite"
            aria-label="Current patient"
            className="rounded-panel border border-line bg-surface p-6"
          >
            {current ? (
              <div key={current.id + current.status} className="animate-rise">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <Badge tone={current.status === 'called' ? 'neutral' : 'brand'}>
                      {current.status === 'called' ? 'Called' : 'In consultation'}
                    </Badge>
                    <p className="token mt-3 text-6xl text-brand-700">{current.token}</p>
                  </div>
                  <Timer
                    key={current.status}
                    from={current.startedAt ?? current.calledAt!}
                    label={current.startedAt ? 'Consultation' : 'Since called'}
                  />
                </div>
                <p className="mt-4 flex flex-wrap items-center gap-2 text-2xl font-semibold">
                  {current.patientName} <EntryBadges entry={current} />
                </p>
                <p className="text-muted">{placeReason(current, tz)}</p>
                {(current.emergencyReason ?? current.reason) && (
                  <p className="mt-3 rounded-control bg-canvas px-3 py-2">
                    {current.emergencyReason ?? current.reason}
                  </p>
                )}
              </div>
            ) : (
              <div className="py-6 text-center">
                <p className="text-xl font-semibold">{next ? 'Ready for the next patient' : 'Nobody is waiting'}</p>
                <p className="mt-1 text-muted">
                  {next
                    ? `${next.token} is first in the queue.`
                    : expected[0]
                      ? `Next booking is at ${time(expected[0].startAt, tz)}. Patients appear here when they check in.`
                      : 'Patients appear here when they check in.'}
                </p>
              </div>
            )}
          </section>
          <FormError error={act.error} />
          <div className="grid grid-cols-2 gap-3">
            {!current && (
              <Button
                icon={BellRing}
                className="col-span-2 min-h-14 text-lg"
                busy={act.isPending}
                disabled={!next}
                onClick={() => run('call-next')}
              >
                Call next patient
              </Button>
            )}
            {current?.status === 'called' && (
              <>
                <Button
                  icon={Play}
                  className="col-span-2 min-h-14 text-lg"
                  busy={act.isPending}
                  onClick={() => run(`${current.id}/start`)}
                >
                  Start consultation
                </Button>
                <Button
                  variant="secondary"
                  icon={Undo2}
                  disabled={act.isPending}
                  onClick={() => run(`${current.id}/return`)}
                >
                  Not here yet
                </Button>
                <Button
                  variant="secondary"
                  icon={UserX}
                  disabled={act.isPending}
                  onClick={() => run(`${current.id}/no-show`)}
                >
                  No-show
                </Button>
              </>
            )}
            {current?.status === 'in_consultation' && (
              <>
                <Button
                  icon={Check}
                  className="col-span-2 min-h-14 text-lg"
                  busy={act.isPending}
                  onClick={() => run(`${current.id}/finish`, ...(next ? ['call-next'] : []))}
                >
                  {next ? 'Finish and call next' : 'Finish consultation'}
                </Button>
                {next && (
                  <Button
                    variant="secondary"
                    className="col-span-2"
                    disabled={act.isPending}
                    onClick={() => run(`${current.id}/finish`)}
                  >
                    Finish without calling
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
        <Panel title="Waiting">
          {waiting.length === 0 ? (
            <Empty title="The waiting list is empty" />
          ) : (
            <QueueList label="Waiting patients" entries={waiting} />
          )}
        </Panel>
      </div>
    </>
  );
}
