import type { Appointment, DaySlots, DoctorCard } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api.ts';
import { useDoctors } from '../lib/doctors.ts';
import { day, dayTime, rupees, time } from '../lib/format.ts';
import { routeOf } from '../lib/route.ts';
import { useSession, useTimezone } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import { Button, Empty, ErrorState, FormError, Input, LinkButton, Loading, PageTitle, Select } from '../ui/kit.tsx';
import { RouteBadge } from '../ui/line.tsx';
import { SlotPicker } from '../ui/slot-picker.tsx';

const CARD_DAYS = 7;
const bookAt = (doctorId: string, startAt: string) => `/doctors/${doctorId}?at=${encodeURIComponent(startAt)}`;

/** The first few free times, so most people can book without opening the calendar. */
function NextTimes({ doctor: d }: { doctor: DoctorCard }) {
  const tz = useTimezone();
  const slots = useQuery({
    queryKey: ['slots', d.id, CARD_DAYS],
    queryFn: () => api.get<DaySlots[]>(`/api/doctors/${d.id}/slots?days=${CARD_DAYS}`),
    enabled: d.nextSlot !== null,
  });
  if (!d.nextSlot) return <p className="min-h-19 text-muted">No free times soon</p>;
  const open = slots.data?.find((day) => day.slots.some((s) => s.available));
  // Until the times load, and when the next one is more than a week away, the doctor's own next time is enough.
  const times = open ? open.slots.filter((s) => s.available).map((s) => s.startAt) : [d.nextSlot];
  return (
    <div className="min-h-19">
      <p className="mb-1.5 text-sm">
        <span className="text-muted">Next free,</span> <span className="font-bold">{day(times[0]!, tz)}</span>
      </p>
      <ul className="flex flex-wrap gap-2">
        {times.slice(0, 3).map((at) => (
          <li key={at}>
            <Link
              to={bookAt(d.id, at)}
              aria-label={`Book ${d.fullName}, ${dayTime(at, tz)}`}
              className="inline-flex min-h-11 items-center rounded-control bg-route-soft px-3 font-bold tabular-nums hover:bg-route hover:text-white"
            >
              {time(at, tz)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Doctors() {
  const doctors = useDoctors();
  const [q, setQ] = useState('');
  const [specialty, setSpecialty] = useState('');
  const specialties = [...new Set(doctors.data?.map((d) => d.specialty))].sort();
  const shown = doctors.data?.filter(
    (d) =>
      (!specialty || d.specialty === specialty) &&
      `${d.fullName} ${d.specialty}`.toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <>
      <PageTitle title="Book a visit" intro="Pick a time to book it, or see all times for a doctor." />
      <div className="mb-6 grid max-w-3xl gap-4 sm:grid-cols-2">
        <Input
          label="Search"
          type="search"
          placeholder="Doctor or specialty"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select label="Specialty" value={specialty} onChange={(e) => setSpecialty(e.target.value)}>
          <option value="">All specialties</option>
          {specialties.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </Select>
      </div>
      {doctors.isPending ? (
        <Loading rows={4} />
      ) : doctors.isError ? (
        <ErrorState error={doctors.error} retry={() => void doctors.refetch()} />
      ) : shown?.length === 0 ? (
        <Empty title="No doctor matches">Clear the search or choose another specialty.</Empty>
      ) : (
        <ul className="border-t-3 border-ink">
          {shown?.map((d) => (
            <li
              key={d.id}
              data-route={routeOf(d.tokenPrefix)}
              className="grid gap-x-8 gap-y-4 border-b border-line py-5 lg:grid-cols-[1fr_auto_auto] lg:items-center"
            >
              <div className="flex gap-3">
                <RouteBadge prefix={d.tokenPrefix} />
                <div>
                  <h2 className="text-xl">{d.fullName}</h2>
                  <p className="font-bold text-route">{d.specialty}</p>
                  <p className="mt-1 max-w-prose text-muted">{d.bio}</p>
                  <p className="mt-1 text-sm">
                    {rupees(d.feeInr)}, {d.room}
                  </p>
                </div>
              </div>
              <div className="lg:w-80">
                <NextTimes doctor={d} />
              </div>
              <LinkButton
                to={`/doctors/${d.id}`}
                variant="secondary"
                aria-label={`See times for ${d.fullName}`}
                className="justify-self-start"
              >
                See times
              </LinkButton>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Passed to My visits, which shows the confirmation. */
export interface Saved {
  saved: Appointment;
  moved: boolean;
}

/** Books a new visit, or moves an existing one when the URL has ?move=<visit id>. */
export function BookVisit() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const moving = params.get('move');
  const doctors = useDoctors();
  const doctor = doctors.data?.find((d) => d.id === id);
  const session = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const tz = useTimezone();
  const [slot, setSlot] = useState<string | null>(params.get('at'));
  const [reason, setReason] = useState('');
  const save = useSubmit({
    mutationFn: (startAt: string, attempt) =>
      moving
        ? api.post<Appointment>(`/api/appointments/${moving}/reschedule`, { startAt }, attempt)
        : api.post<Appointment>('/api/appointments', { doctorId: id, startAt, reason }, attempt),
    onSuccess: (visit) => {
      void client.invalidateQueries({ queryKey: ['visits'] });
      void client.invalidateQueries({ queryKey: ['doctors'] });
      void client.invalidateQueries({ queryKey: ['slots'] });
      navigate('/visits', { state: { saved: visit, moved: Boolean(moving) } satisfies Saved });
    },
    onError: (error) => {
      // Someone else took it. Show fresh times straight away.
      if (error instanceof ApiError && error.code.startsWith('slot_')) {
        setSlot(null);
        void client.invalidateQueries({ queryKey: ['slots', id] });
      }
    },
  });

  if (doctors.isPending) return <Loading />;
  if (doctors.isError) return <ErrorState error={doctors.error} retry={() => void doctors.refetch()} />;
  if (!doctor)
    return (
      <Empty
        title="This doctor is not taking bookings"
        action={<LinkButton to="/doctors">See all doctors</LinkButton>}
      />
    );

  return (
    <>
      <Link to={moving ? '/visits' : '/doctors'} className="mb-4 inline-flex min-h-11 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden className="size-4" />
        {moving ? 'My visits' : 'All doctors'}
      </Link>
      <PageTitle
        title={moving ? `Move your visit with ${doctor.fullName}` : `Book ${doctor.fullName}`}
        intro={`${doctor.specialty}, ${doctor.slotMinutes} minute visits, ${rupees(doctor.feeInr)}`}
      />
      <div
        data-route={routeOf(doctor.tokenPrefix)}
        className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,1fr)_22rem]"
      >
        <SlotPicker doctorId={id} value={slot} onChange={setSlot} />
        {/* On a phone the reason sits in the page and the button stays above the tab bar. Wider, they share a column. */}
        <div className="contents lg:sticky lg:top-6 lg:block">
          {!moving && (
            <Input
              label="Reason for visit (optional)"
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              hint="A few words, such as “follow-up”"
            />
          )}
          <div
            className={`sticky z-10 -mx-4 flex flex-col gap-3 border-t-3 border-ink bg-surface px-4 py-3 lg:static lg:mx-0 lg:mt-6 lg:px-0 ${session.data?.role === 'patient' ? 'bottom-15' : 'bottom-0'}`}
          >
            <FormError error={save.error} />
            <div className="flex flex-wrap items-center justify-between gap-3 lg:flex-col lg:items-stretch">
              <p aria-live="polite" className={slot ? 'text-lg font-extrabold' : 'text-muted'}>
                {slot ? dayTime(slot, tz) : 'Choose a time'}
              </p>
              {session.data?.role === 'patient' ? (
                <Button busy={save.isPending} disabled={!slot} onClick={() => slot && save.mutate(slot)}>
                  {moving ? 'Move visit' : 'Book visit'}
                </Button>
              ) : session.data ? (
                <p className="text-sm text-muted">Staff accounts cannot book visits here.</p>
              ) : (
                <LinkButton to="/login" state={{ from: slot ? bookAt(id, slot) : location.pathname }}>
                  Log in to book
                </LinkButton>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
