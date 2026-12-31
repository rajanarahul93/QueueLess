import type { Appointment, QueueEntry, Tracking } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QrCode } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../lib/api.ts';
import { localDate, time } from '../lib/format.ts';
import { useNow } from '../lib/hooks.ts';
import { useLiveInterval } from '../lib/live.ts';
import { useClinic, useTimezone } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import { Button, Empty, ErrorState, FormError, LinkButton, Loading, PageTitle } from '../ui/kit.tsx';
import { TicketCard } from '../ui/ticket.tsx';
import { toast } from '../ui/toast.tsx';

export function useMyTracking() {
  return useQuery({
    queryKey: ['tracking', 'mine'],
    queryFn: () => api.get<Tracking[]>('/api/queues/mine'),
    refetchInterval: useLiveInterval(),
  });
}

/** Private page for a walk-in, opened from the QR code reception shows them. */
export function Track() {
  const { token = '' } = useParams();
  const query = useQuery({
    queryKey: ['tracking', token],
    queryFn: () => api.get<Tracking>(`/api/track/${token}`),
    refetchInterval: useLiveInterval(),
  });
  if (query.isPending) return <Loading rows={2} />;
  if (query.isError && !query.data) {
    return query.error instanceof ApiError && query.error.status === 404 ? (
      <PageTitle
        title="This tracking link has ended"
        intro="Links work on the day of your visit. Please ask reception if you need help."
      />
    ) : (
      <ErrorState error={query.error} retry={() => void query.refetch()} />
    );
  }
  return (
    <div className="-mt-6 sm:-mt-10">
      <h1 className="sr-only">Your place in the queue</h1>
      <TicketCard tracking={query.data} />
      <p className="mt-6 text-muted">This page updates by itself. Keep it open.</p>
    </div>
  );
}

/** Opened by scanning the QR code on the waiting-room screen. */
export function CheckIn() {
  const [code] = useState(() => window.location.hash.slice(1));
  const tz = useTimezone();
  const clinic = useClinic();
  const now = useNow();
  const navigate = useNavigate();
  const client = useQueryClient();
  const visits = useQuery({ queryKey: ['visits'], queryFn: () => api.get<Appointment[]>('/api/appointments/mine') });
  const checkIn = useSubmit({
    mutationFn: (appointmentId: string, attempt) =>
      api.post<QueueEntry>('/api/check-in', { code, appointmentId }, attempt),
    onSuccess: (entry) => {
      toast(`You’re checked in. Your token is ${entry.token}.`);
      void client.invalidateQueries({ queryKey: ['visits'] });
      void client.invalidateQueries({ queryKey: ['tracking'] });
      navigate('/visits', { replace: true });
    },
  });
  if (!code) {
    return (
      <>
        <PageTitle
          title="Scan the code in the waiting room"
          intro="Point your phone’s camera at the code on the waiting-room screen to check in."
        />
        <LinkButton to="/visits">My visits</LinkButton>
      </>
    );
  }
  if (visits.isPending) return <Loading rows={2} />;
  if (visits.isError) return <ErrorState error={visits.error} retry={() => void visits.refetch()} />;
  const today = localDate(new Date(now), tz);
  const due = visits.data.filter((v) => v.serviceDate === today && v.status === 'booked').reverse();
  const opens = clinic.data?.checkinOpensMinutes ?? 60;
  return (
    <div className="mx-auto max-w-md">
      <PageTitle title="Check in" intro="Confirm the visit you are here for." />
      {due.length === 0 ? (
        <Empty title="No visit to check in for today" action={<LinkButton to="/visits">My visits</LinkButton>}>
          If you have already checked in, your token is on the My visits page. Without a booking, please speak to
          reception.
        </Empty>
      ) : (
        <ul className="flex flex-col gap-4">
          {due.map((v) => {
            const early = Date.parse(v.startAt) - now > opens * 60_000;
            return (
              <li key={v.id} className="border-t-3 border-ink pt-4">
                <p className="token text-4xl">{time(v.startAt, tz)}</p>
                <p className="mt-1 text-lg font-bold">{v.doctorName}</p>
                <p className="text-muted">
                  {v.specialty}, {v.room}
                </p>
                <Button
                  icon={QrCode}
                  className="mt-4 w-full"
                  busy={checkIn.isPending && checkIn.variables === v.id}
                  disabled={early || checkIn.isPending}
                  onClick={() => checkIn.mutate(v.id)}
                >
                  I’m here, check me in
                </Button>
                {early && <p className="mt-2 text-sm text-muted">Check-in opens {opens} minutes before this visit.</p>}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-4">
        <FormError error={checkIn.error} />
      </div>
    </div>
  );
}
