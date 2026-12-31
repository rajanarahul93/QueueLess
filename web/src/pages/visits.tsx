import type { Appointment, AppointmentStatus } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { useLocation } from 'react-router';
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
import type { Saved } from './doctors.tsx';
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

/** The visit joins the patient's line: it is drawn from today to the day they booked. */
function Confirmation({ saved: v, moved }: Saved) {
  const tz = useTimezone();
  const clinic = useClinic();
  return (
    <section role="status" className="bleed -mt-6 mb-8 bg-good-50 py-8 sm:-mt-10">
      <h2 className="text-title">
        {moved ? 'Moved to' : 'Booked for'} {dayTime(v.startAt, tz)}
      </h2>
      <p className="mt-1 text-lg">
        {v.doctorName}, {v.room}
      </p>
      <div aria-hidden className="mt-5 flex max-w-md items-center text-good-700">
        <span className="size-5 rounded-full border-5 border-current bg-surface" />
        <span className="h-2 flex-1 origin-left animate-draw bg-current" />
        <span className="grid size-10 animate-pop place-items-center rounded-full bg-good-700 text-white">
          <Check className="size-6" strokeWidth={3} />
        </span>
      </div>
      <p className="mt-4 max-w-prose">
        When you arrive, scan the code on the waiting-room screen to join the queue. {clinic.data?.whatToBring}
      </p>
    </section>
  );
}

export function Visits() {
  const tz = useTimezone();
  const clinic = useClinic();
  const visits = useQuery({ queryKey: ['visits'], queryFn: () => api.get<Appointment[]>('/api/appointments/mine') });
  const tracking = useMyTracking();
  const arrived = useLocation().state as Partial<Saved> | null;
  const [cancelling, setCancelling] = useState<Appointment | null>(null);
  // Both, because a ticket that arrives later would push the visits down.
  if (visits.isPending || tracking.isPending) return <Loading />;
  if (visits.isError) return <ErrorState error={visits.error} retry={() => void visits.refetch()} />;
  const upcoming = visits.data.filter((v) => v.status === 'booked').reverse();
  const past = visits.data.filter((v) => v.status !== 'booked' && v.status !== 'checked_in');
  const live =
    tracking.data?.filter((t) => ['waiting', 'called', 'in_consultation', 'no_show'].includes(t.status)) ?? [];
  // Only while it is still true: the visit may have been moved again or cancelled since.
  const saved = arrived?.saved;
  const confirmed = saved && upcoming.some((v) => v.id === saved.id && v.startAt === saved.startAt);
  return (
    <>
      {confirmed && <Confirmation saved={saved} moved={arrived.moved ?? false} />}
      {live.length > 0 && (
        <div className={confirmed ? 'mb-10' : '-mt-6 mb-10 sm:-mt-10'}>
          {live.map((t) => (
            <TicketCard key={t.entryId} tracking={t} />
          ))}
        </div>
      )}
      <PageTitle title="My visits" action={<LinkButton to="/doctors">Book a visit</LinkButton>} />
      <div className="grid gap-x-14 gap-y-8 lg:grid-cols-[3fr_2fr]">
        <section aria-labelledby="upcoming" className="border-t-3 border-ink pt-4">
          <h2 id="upcoming" className="mb-1 text-xl">
            Upcoming
          </h2>
          {upcoming.length === 0 ? (
            <Empty title="No upcoming visits">
              When you book, your visit appears here with everything you need on the day.
            </Empty>
          ) : (
            <ul className="divide-y divide-line">
              {upcoming.map((v) => (
                <li key={v.id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
                    <div className="sm:w-40">
                      <p className="text-2xl font-extrabold">{time(v.startAt, tz)}</p>
                      <p className="font-bold">{day(v.startAt, tz)}</p>
                    </div>
                    <div className="min-w-48 flex-1">
                      <p className="font-bold">{v.doctorName}</p>
                      <p className="text-muted">
                        {v.specialty}, {v.room}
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
                    <p className="mt-4 rounded-r-control border-l-4 border-amber-300 bg-amber-50 px-3 py-2.5 font-bold text-amber-800">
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
