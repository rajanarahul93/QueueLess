import type { Appointment, DoctorCard } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api.ts';
import { dayTime, rupees } from '../lib/format.ts';
import { useSession, useTimezone } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import {
  Button,
  Empty,
  ErrorState,
  FormError,
  Input,
  LinkButton,
  Loading,
  PageTitle,
  Panel,
  Select,
} from '../ui/kit.tsx';
import { SlotPicker } from '../ui/slot-picker.tsx';
import { toast } from '../ui/toast.tsx';

const useDoctors = () => useQuery({ queryKey: ['doctors'], queryFn: () => api.get<DoctorCard[]>('/api/doctors') });

export function Doctors() {
  const doctors = useDoctors();
  const tz = useTimezone();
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
      <PageTitle title="Find a doctor" intro="Choose a doctor to see their free times." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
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
        <ul className="grid gap-4 md:grid-cols-2">
          {shown?.map((d) => (
            <li key={d.id} className="flex flex-col rounded-panel border border-line bg-surface p-5">
              <h2 className="text-lg font-semibold">{d.fullName}</h2>
              <p className="font-medium text-brand-700">{d.specialty}</p>
              <p className="mt-2 flex-1 text-muted">{d.bio}</p>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <p className="text-sm">
                  {d.nextSlot ? (
                    <>
                      <span className="text-muted">Next free</span>{' '}
                      <span className="font-semibold">{dayTime(d.nextSlot, tz)}</span>
                    </>
                  ) : (
                    <span className="text-muted">No free times soon</span>
                  )}
                  <span className="block text-muted">
                    {rupees(d.feeInr)} · {d.room}
                  </span>
                </p>
                <LinkButton to={`/doctors/${d.id}`} small aria-label={`See times for ${d.fullName}`}>
                  See times
                </LinkButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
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
  const [slot, setSlot] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const save = useSubmit({
    mutationFn: (startAt: string, attempt) =>
      moving
        ? api.post<Appointment>(`/api/appointments/${moving}/reschedule`, { startAt }, attempt)
        : api.post<Appointment>('/api/appointments', { doctorId: id, startAt, reason }, attempt),
    onSuccess: (visit) => {
      toast(`${moving ? 'Moved to' : 'Booked for'} ${dayTime(visit.startAt, tz)}.`);
      void client.invalidateQueries({ queryKey: ['visits'] });
      void client.invalidateQueries({ queryKey: ['doctors'] });
      void client.invalidateQueries({ queryKey: ['slots'] });
      navigate('/visits');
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
      <Link
        to={moving ? '/visits' : '/doctors'}
        className="mb-4 inline-flex min-h-11 items-center gap-2 font-medium text-brand-700"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {moving ? 'My visits' : 'All doctors'}
      </Link>
      <PageTitle
        title={moving ? `Move your visit with ${doctor.fullName}` : `Book ${doctor.fullName}`}
        intro={`${doctor.specialty} · ${doctor.slotMinutes} minute visits · ${rupees(doctor.feeInr)}`}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
        <Panel>
          <SlotPicker doctorId={id} value={slot} onChange={setSlot} />
        </Panel>
        <Panel title={moving ? 'New time' : 'Your visit'} className="lg:sticky lg:top-6">
          <div className="flex flex-col gap-4">
            <p className="font-medium">
              {slot ? dayTime(slot, tz) : <span className="text-muted">Choose a time to continue.</span>}
            </p>
            {!moving && (
              <Input
                label="Reason for visit (optional)"
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                hint="A few words, such as “follow-up”"
              />
            )}
            <FormError error={save.error} />
            {session.data?.role === 'patient' ? (
              <Button busy={save.isPending} disabled={!slot} onClick={() => slot && save.mutate(slot)}>
                {moving ? 'Move visit' : 'Book visit'}
              </Button>
            ) : session.data ? (
              <p className="text-sm text-muted">Staff accounts cannot book visits here.</p>
            ) : (
              <LinkButton to="/login" state={{ from: location.pathname }}>
                Log in to book
              </LinkButton>
            )}
          </div>
        </Panel>
      </div>
    </>
  );
}
