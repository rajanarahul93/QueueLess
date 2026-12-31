import type { Appointment, AppointmentStatus } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { day, dayTime, time } from '../lib/format.ts';
import { useClinic, useTimezone } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import {
  Badge,
  Button,
  Dialog,
  Empty,
  ErrorState,
  FormError,
  LinkButton,
  Loading,
  PageTitle,
  Panel,
} from '../ui/kit.tsx';
import { TicketCard } from '../ui/ticket.tsx';
import { toast } from '../ui/toast.tsx';
import { useMyTracking } from './patient-live.tsx';

const STATUS: Record<AppointmentStatus, { label: string; tone: 'neutral' | 'brand' | 'good' | 'danger' }> = {
  booked: { label: 'Booked', tone: 'brand' },
  checked_in: { label: 'Checked in', tone: 'good' },
  completed: { label: 'Completed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  no_show: { label: 'Missed', tone: 'danger' },
};

function CancelDialog({ visit, onClose }: { visit: Appointment; onClose: () => void }) {
  const tz = useTimezone();
  const client = useQueryClient();
  const cancel = useSubmit({
    mutationFn: (_: void, attempt) => api.post(`/api/appointments/${visit.id}/cancel`, undefined, attempt),
    onSuccess: () => {
      toast('Visit cancelled.');
      void client.invalidateQueries({ queryKey: ['visits'] });
      void client.invalidateQueries({ queryKey: ['slots'] });
      onClose();
    },
  });
  return (
    <Dialog title="Cancel this visit?" onClose={onClose}>
      <p>
        {visit.doctorName}, {dayTime(visit.startAt, tz)}. The time will be offered to other patients.
      </p>
      <div className="mt-5 flex flex-col gap-3">
        <FormError error={cancel.error} />
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" busy={cancel.isPending} onClick={() => cancel.mutate()}>
            Cancel visit
          </Button>
          <Button variant="secondary" data-autofocus onClick={onClose}>
            Keep it
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function Visits() {
  const tz = useTimezone();
  const clinic = useClinic();
  const visits = useQuery({ queryKey: ['visits'], queryFn: () => api.get<Appointment[]>('/api/appointments/mine') });
  const tracking = useMyTracking();
  const [cancelling, setCancelling] = useState<Appointment | null>(null);
  if (visits.isPending) return <Loading />;
  if (visits.isError) return <ErrorState error={visits.error} retry={() => void visits.refetch()} />;
  const upcoming = visits.data.filter((v) => v.status === 'booked').reverse();
  const past = visits.data.filter((v) => v.status !== 'booked' && v.status !== 'checked_in');
  const live =
    tracking.data?.filter((t) => ['waiting', 'called', 'in_consultation', 'no_show'].includes(t.status)) ?? [];
  return (
    <>
      <PageTitle title="My visits" action={<LinkButton to="/doctors">Book a visit</LinkButton>} />
      {live.length > 0 && (
        <div className="mb-8 flex flex-wrap justify-center gap-6">
          {live.map((t) => (
            <TicketCard key={t.entryId} tracking={t} />
          ))}
        </div>
      )}
      <div className="flex flex-col gap-6">
        <section aria-labelledby="upcoming">
          <h2 id="upcoming" className="mb-3 text-lg font-semibold">
            Upcoming
          </h2>
          {upcoming.length === 0 ? (
            <Empty title="No upcoming visits">
              When you book, your visit appears here with everything you need on the day.
            </Empty>
          ) : (
            <ul className="flex flex-col gap-3">
              {upcoming.map((v) => (
                <li key={v.id} className="rounded-panel border border-line bg-surface p-5">
                  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
                    <div className="sm:w-52">
                      <p className="text-xl font-semibold">{time(v.startAt, tz)}</p>
                      <p className="font-medium text-muted">{day(v.startAt, tz)}</p>
                    </div>
                    <div className="min-w-48 flex-1">
                      <p className="font-semibold">{v.doctorName}</p>
                      <p className="text-muted">
                        {v.specialty} · {v.room}
                      </p>
                      {v.reason && <p className="mt-1 text-sm">{v.reason}</p>}
                    </div>
                    <div className="flex gap-2">
                      <LinkButton to={`/doctors/${v.doctorId}?move=${v.id}`} variant="secondary" small>
                        Move
                      </LinkButton>
                      <Button variant="secondary" small onClick={() => setCancelling(v)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                  {v.needsReschedule && (
                    <p className="mt-4 rounded-control bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-800">
                      The doctor’s hours changed and no longer cover this time. Please move your visit.
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {upcoming.length > 0 && clinic.data && (
            <p className="mt-3 text-sm text-muted">
              When you arrive, scan the code on the waiting-room screen to check in. You can move or cancel up to{' '}
              {clinic.data.cancelCutoffMinutes} minutes before. {clinic.data.whatToBring}
            </p>
          )}
        </section>
        {past.length > 0 && (
          <Panel title="Earlier visits">
            <ul className="divide-y divide-line">
              {past.slice(0, 20).map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span>
                    <span className="font-medium">{v.doctorName}</span>
                    <span className="block text-sm text-muted">{dayTime(v.startAt, tz)}</span>
                  </span>
                  <Badge tone={STATUS[v.status].tone}>{STATUS[v.status].label}</Badge>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      {cancelling && <CancelDialog visit={cancelling} onClose={() => setCancelling(null)} />}
    </>
  );
}
