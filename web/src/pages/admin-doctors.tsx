import type { Doctor, ResetLink } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, ApiError } from '../lib/api.ts';
import { rupees } from '../lib/format.ts';
import { useSubmit } from '../lib/submit.ts';
import {
  Badge,
  Button,
  Dialog,
  Empty,
  ErrorState,
  fieldError,
  FormError,
  formValues,
  Input,
  LinkButton,
  Loading,
  PageTitle,
} from '../ui/kit.tsx';
import { RouteBadge } from '../ui/line.tsx';
import { toast } from '../ui/toast.tsx';
import { ResetLinkDialog } from './admin-accounts.tsx';
import { ScheduleEditor } from './schedule.tsx';

const useAllDoctors = () =>
  useQuery({ queryKey: ['doctors', 'all'], queryFn: () => api.get<Doctor[]>('/api/doctors/all') });

/** Switching off is refused while patients depend on this doctor. */
const hasOpenVisits = (error: unknown) =>
  error instanceof ApiError && (error.code === 'has_bookings' || error.code === 'has_queue');

function DoctorForm({
  doctor,
  onClose,
  onCreated,
}: {
  doctor: Doctor | null;
  onClose: () => void;
  onCreated: (name: string, link: ResetLink) => void;
}) {
  const client = useQueryClient();
  const save = useSubmit({
    mutationFn: async (v: Record<string, string>, attempt) => {
      const body = { ...v, slotMinutes: Number(v.slotMinutes), feeInr: Number(v.feeInr) };
      if (doctor) {
        await api.put(`/api/doctors/${doctor.id}`, { ...body, isActive: v.isActive === 'on' }, attempt);
        return null;
      }
      return api.post<{ doctor: Doctor; resetLink: ResetLink }>('/api/doctors', body, attempt);
    },
    onSuccess: (created) => {
      void client.invalidateQueries({ queryKey: ['doctors'] });
      if (created) onCreated(created.doctor.fullName, created.resetLink);
      else {
        toast('Doctor updated.');
        onClose();
      }
    },
  });
  const err = (field: string) => fieldError(save.error, field);
  return (
    <Dialog title={doctor ? `Edit ${doctor.fullName}` : 'Add a doctor'} onClose={onClose}>
      <form
        className="grid grid-cols-2 gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(formValues(e.currentTarget));
        }}
      >
        <div className="col-span-2 flex flex-col gap-4">
          {!hasOpenVisits(save.error) && <FormError error={save.error} />}
          <Input
            label="Full name"
            name="fullName"
            required
            defaultValue={doctor?.fullName ?? 'Dr '}
            error={err('fullName')}
          />
          {!doctor && (
            <>
              <Input label="Email" name="email" type="email" required error={err('email')} />
              <Input label="Phone" name="phone" type="tel" required error={err('phone')} />
            </>
          )}
          <Input
            label="Specialty"
            name="specialty"
            required
            defaultValue={doctor?.specialty}
            error={err('specialty')}
          />
          <Input
            label="About"
            name="bio"
            maxLength={600}
            defaultValue={doctor?.bio}
            error={err('bio')}
            hint="Shown to patients"
          />
        </div>
        <Input label="Room" name="room" required defaultValue={doctor?.room} error={err('room')} />
        <Input
          label="Token letters"
          name="tokenPrefix"
          required
          maxLength={2}
          defaultValue={doctor?.tokenPrefix}
          error={err('tokenPrefix')}
          hint="Tokens look like A-012"
        />
        <Input
          label="Slot length (min)"
          name="slotMinutes"
          type="number"
          min={5}
          max={120}
          required
          defaultValue={doctor?.slotMinutes ?? 15}
          error={err('slotMinutes')}
        />
        <Input
          label="Fee (₹)"
          name="feeInr"
          type="number"
          min={0}
          required
          defaultValue={doctor?.feeInr ?? 500}
          error={err('feeInr')}
        />
        {doctor && (
          <label className="col-span-2 flex min-h-11 items-center gap-3">
            <input type="checkbox" name="isActive" defaultChecked={doctor.isActive} className="size-5 accent-ink" />
            Accepting patients
          </label>
        )}
        {hasOpenVisits(save.error) && (
          <div role="alert" className="col-span-2 rounded-r-control border-l-4 border-amber-300 bg-amber-50 p-4">
            <p className="font-extrabold text-amber-800">{doctor?.fullName} is still accepting patients</p>
            <p className="mt-1">{save.error?.message} Nothing was changed.</p>
            <p className="mt-1">
              To stop new bookings first, remove their{' '}
              <Link to={`/admin/doctors/${doctor?.id}`} className="font-bold underline underline-offset-4">
                working hours
              </Link>
              . Reception then sees every visit that has to move.
            </p>
          </div>
        )}
        <Button type="submit" busy={save.isPending} className="col-span-2">
          {doctor ? 'Save changes' : 'Add and get password link'}
        </Button>
      </form>
    </Dialog>
  );
}

export function AdminDoctors() {
  const doctors = useAllDoctors();
  const [dialog, setDialog] = useState<{ doctor: Doctor | null } | { name: string; link: ResetLink } | null>(null);
  return (
    <>
      <PageTitle
        title="Doctors"
        intro="Profiles, slot lengths and working hours."
        action={
          <Button icon={UserPlus} onClick={() => setDialog({ doctor: null })}>
            Add doctor
          </Button>
        }
      />
      {doctors.isPending ? (
        <Loading rows={4} />
      ) : doctors.isError ? (
        <ErrorState error={doctors.error} retry={() => void doctors.refetch()} />
      ) : doctors.data.length === 0 ? (
        <Empty title="No doctors yet">Add your first doctor, then set their weekly hours.</Empty>
      ) : (
        <ul className="divide-y divide-line border-t-3 border-ink">
          {doctors.data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 py-4">
              <RouteBadge prefix={d.tokenPrefix} className="size-11 text-xl" />
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-lg font-bold">
                  {d.fullName} {!d.isActive && <Badge tone="danger">Inactive</Badge>}
                </p>
                <p className="text-sm text-muted">
                  {d.specialty}, {d.room}, {d.slotMinutes} min slots, {rupees(d.feeInr)}
                </p>
              </div>
              <div className="flex gap-2">
                <LinkButton
                  to={`/admin/doctors/${d.id}`}
                  variant="secondary"
                  small
                  aria-label={`Working hours for ${d.fullName}`}
                >
                  Working hours
                </LinkButton>
                <Button
                  variant="secondary"
                  small
                  aria-label={`Edit ${d.fullName}`}
                  onClick={() => setDialog({ doctor: d })}
                >
                  Edit
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog && 'doctor' in dialog && (
        <DoctorForm
          doctor={dialog.doctor}
          onClose={() => setDialog(null)}
          onCreated={(name, link) => setDialog({ name, link })}
        />
      )}
      {dialog && 'link' in dialog && (
        <ResetLinkDialog name={dialog.name} link={dialog.link} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

export function AdminDoctorSchedule() {
  const { id = '' } = useParams();
  const doctor = useAllDoctors().data?.find((d) => d.id === id);
  return (
    <>
      <Link to="/admin/doctors" className="mb-4 inline-flex min-h-11 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden className="size-4" />
        All doctors
      </Link>
      <PageTitle
        title={doctor ? `${doctor.fullName}’s hours` : 'Working hours'}
        intro="Patients can only book inside these hours. All times are clinic time."
      />
      <ScheduleEditor doctorId={id} />
    </>
  );
}
