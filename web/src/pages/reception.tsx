import type { Appointment, DoctorQueue, QueueEntry, TrackingLink, User, WalkInResult } from '@queueless/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, ChevronDown, Copy, UserPlus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api } from '../lib/api.ts';
import { dayTime, time } from '../lib/format.ts';
import { useNow } from '../lib/hooks.ts';
import { useLiveInterval } from '../lib/live.ts';
import { useTimezone } from '../lib/session.ts';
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
  Loading,
  PageTitle,
  Panel,
  Select,
} from '../ui/kit.tsx';
import { QueueList } from '../ui/queue-list.tsx';
import { SlotPicker } from '../ui/slot-picker.tsx';
import { toast } from '../ui/toast.tsx';

type Open =
  | { kind: 'walk-in' }
  | { kind: 'book' }
  | { kind: 'link'; token: string; link: TrackingLink }
  | { kind: 'move'; entry: QueueEntry }
  | { kind: 'emergency'; entry: QueueEntry }
  | { kind: 'confirm'; entry: QueueEntry; action: 'no-show' | 'leave' }
  | { kind: 'reschedule'; visit: Appointment };

/** Runs a queue change, refreshes the screen and reports the result. */
function useQueueAction(done?: () => void) {
  const client = useQueryClient();
  return useSubmit({
    mutationFn: ({ url, body }: { url: string; body?: unknown; message: string }, attempt) =>
      api.post(url, body, attempt),
    onSuccess: (_data, { message }) => {
      toast(message);
      done?.();
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['queues'] });
      void client.invalidateQueries({ queryKey: ['needs-reschedule'] });
    },
  });
}

function WalkInDialog({
  queues,
  doctorId,
  onClose,
  onAdded,
}: {
  queues: DoctorQueue[];
  doctorId: string;
  onClose: () => void;
  onAdded: (r: WalkInResult) => void;
}) {
  const client = useQueryClient();
  const [emergency, setEmergency] = useState(false);
  const add = useSubmit({
    mutationFn: (body: Record<string, string>, attempt) => api.post<WalkInResult>('/api/queue/walk-ins', body, attempt),
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: ['queues'] });
      onAdded(result);
    },
  });
  return (
    <Dialog title="Add a walk-in" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(formValues(e.currentTarget));
        }}
      >
        <FormError error={add.error} />
        <Select label="Doctor" name="doctorId" defaultValue={doctorId}>
          {queues.map((q) => (
            <option key={q.doctor.id} value={q.doctor.id}>
              {q.doctor.fullName}, {q.waiting.length} waiting
            </option>
          ))}
        </Select>
        <Input
          label="Patient name"
          name="patientName"
          data-autofocus // The doctor above is already filled in.
          required
          minLength={2}
          autoComplete="off"
          error={fieldError(add.error, 'patientName')}
        />
        <Input
          label="Phone (optional)"
          name="patientPhone"
          type="tel"
          autoComplete="off"
          error={fieldError(add.error, 'patientPhone')}
        />
        <Input label="Reason for visit (optional)" name="reason" maxLength={200} autoComplete="off" />
        <label className="flex min-h-11 items-center gap-3 font-medium">
          <input
            type="checkbox"
            className="size-5 accent-danger-600"
            checked={emergency}
            onChange={(e) => setEmergency(e.target.checked)}
          />
          This is an emergency
        </label>
        {emergency && (
          <Input
            label="What is the emergency?"
            name="emergencyReason"
            required
            minLength={3}
            maxLength={200}
            hint="They will be next, and this is recorded."
          />
        )}
        <Button type="submit" busy={add.isPending}>
          Add to queue
        </Button>
      </form>
    </Dialog>
  );
}

function LinkDialog({ token, link, onClose }: { token: string; link: TrackingLink; onClose: () => void }) {
  const copy = () =>
    navigator.clipboard.writeText(link.url).then(
      () => toast('Link copied.'),
      () => toast('Copying is blocked here. Ask the patient to scan the code.', 'error'),
    );
  return (
    <Dialog title={`Token ${token}`} onClose={onClose}>
      <p className="text-muted">
        The patient can scan this to follow their place in the queue. The link is private to them.
      </p>
      <img
        src={link.qr}
        alt={`QR code to track token ${token}`}
        width={224}
        height={224}
        className="mx-auto my-5 size-56"
      />
      <div className="flex justify-center gap-2">
        <Button onClick={onClose}>Done</Button>
        <Button variant="secondary" icon={Copy} onClick={() => void copy()}>
          Copy link
        </Button>
      </div>
    </Dialog>
  );
}

function MoveDialog({ entry, waiting, onClose }: { entry: QueueEntry; waiting: QueueEntry[]; onClose: () => void }) {
  const act = useQueueAction(onClose);
  const others = waiting.filter((e) => e.id !== entry.id && e.isEmergency === entry.isEmergency);
  return (
    <Dialog title={`Move ${entry.token}`} onClose={onClose}>
      {others.length === 0 ? (
        <p>There is nobody else in this part of the queue to move them past.</p>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const v = formValues(e.currentTarget);
            act.mutate({
              url: `/api/queue/${entry.id}/move`,
              body: { beforeId: v.beforeId || null, reason: v.reason },
              message: `${entry.token} moved.`,
            });
          }}
        >
          <FormError error={act.error} />
          <Select label={`Place ${entry.patientName}`} name="beforeId">
            {others.map((e) => (
              <option key={e.id} value={e.id}>
                Before {e.token}, {e.patientName}
              </option>
            ))}
            <option value="">At the end</option>
          </Select>
          <Input label="Reason" name="reason" required minLength={3} maxLength={200} hint="Recorded in the audit log" />
          <Button type="submit" busy={act.isPending}>
            Move patient
          </Button>
        </form>
      )}
    </Dialog>
  );
}

function EmergencyDialog({ entry, onClose }: { entry: QueueEntry; onClose: () => void }) {
  const act = useQueueAction(onClose);
  const raise = !entry.isEmergency;
  return (
    <Dialog
      title={raise ? `Make ${entry.token} an emergency?` : `Clear the emergency for ${entry.token}?`}
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          act.mutate({
            url: `/api/queue/${entry.id}/emergency`,
            body: { isEmergency: raise, reason: formValues(e.currentTarget).reason },
            message: raise ? `${entry.token} is now an emergency.` : `${entry.token} is back in normal order.`,
          });
        }}
      >
        <p>
          {raise
            ? `${entry.patientName} will be seen next. A consultation in progress is not interrupted.`
            : `${entry.patientName} returns to their original place.`}
        </p>
        <FormError error={act.error} />
        <Input label="Reason" name="reason" required minLength={3} maxLength={200} hint="Recorded in the audit log" />
        <Button type="submit" variant={raise ? 'danger' : 'primary'} busy={act.isPending}>
          {raise ? 'Make emergency' : 'Clear emergency'}
        </Button>
      </form>
    </Dialog>
  );
}

function ConfirmDialog({
  entry,
  action,
  onClose,
}: {
  entry: QueueEntry;
  action: 'no-show' | 'leave';
  onClose: () => void;
}) {
  const act = useQueueAction(onClose);
  const missed = action === 'no-show';
  return (
    <Dialog title={missed ? `Mark ${entry.token} as a no-show?` : `${entry.token} is leaving?`} onClose={onClose}>
      <p>
        {missed
          ? `${entry.patientName} leaves the queue. You can bring them back later today.`
          : `${entry.patientName} leaves the queue and any booking is cancelled. This cannot be undone.`}
      </p>
      <div className="mt-5 flex flex-col gap-3">
        <FormError error={act.error} />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            busy={act.isPending}
            onClick={() =>
              act.mutate({
                url: `/api/queue/${entry.id}/${action}`,
                message: missed ? `${entry.token} marked as a no-show.` : `${entry.token} has left.`,
              })
            }
          >
            {missed ? 'Mark no-show' : 'Remove from queue'}
          </Button>
          <Button variant="secondary" data-autofocus onClick={onClose}>
            Keep in queue
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function RescheduleDialog({ visit, onClose }: { visit: Appointment; onClose: () => void }) {
  const tz = useTimezone();
  const [slot, setSlot] = useState<string | null>(null);
  const act = useQueueAction(onClose);
  return (
    <Dialog title={`Move ${visit.patientName}’s visit`} onClose={onClose}>
      <p className="mb-4 text-muted">
        {visit.doctorName}, currently {dayTime(visit.startAt, tz)}. Phone {visit.patientPhone ?? 'not given'}.
      </p>
      <SlotPicker doctorId={visit.doctorId} value={slot} onChange={setSlot} />
      <div className="mt-5 flex flex-col gap-3">
        <FormError error={act.error} />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!slot}
            busy={act.isPending}
            onClick={() =>
              act.mutate({
                url: `/api/appointments/${visit.id}/reschedule`,
                body: { startAt: slot },
                message: 'Visit moved.',
              })
            }
          >
            Move visit
          </Button>
          <Button
            variant="secondary"
            disabled={act.isPending}
            onClick={() => act.mutate({ url: `/api/appointments/${visit.id}/cancel`, message: 'Visit cancelled.' })}
          >
            Cancel visit
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function BookDialog({ queues, doctorId, onClose }: { queues: DoctorQueue[]; doctorId: string; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [patient, setPatient] = useState<User | null>(null);
  const [doctor, setDoctor] = useState(doctorId);
  const [slot, setSlot] = useState<string | null>(null);
  const act = useQueueAction(onClose);
  const found = useQuery({
    queryKey: ['patients', q],
    queryFn: () => api.get<User[]>(`/api/patients?${new URLSearchParams({ q })}`),
    enabled: q.trim().length >= 2 && !patient,
    placeholderData: keepPreviousData,
  });
  return (
    <Dialog title="Book for a registered patient" onClose={onClose}>
      {!patient ? (
        <>
          <Input
            label="Find patient"
            type="search"
            placeholder="Name, email or phone"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            hint="Patients without an account can be added as walk-ins on the day."
          />
          <ul className="mt-3 max-h-72 divide-y divide-line overflow-y-auto">
            {q.trim().length >= 2 &&
              found.data?.slice(0, 20).map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => setPatient(p)}
                    className="w-full rounded-control px-2 py-2.5 text-left hover:bg-brand-50"
                  >
                    <span className="font-medium">{p.fullName}</span>
                    <span className="block text-sm text-muted">
                      {p.phone} · {p.email}
                    </span>
                  </button>
                </li>
              ))}
          </ul>
          {found.data?.length === 0 && q.trim().length >= 2 && (
            <p className="mt-3 text-muted">No registered patient matches.</p>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="flex items-center justify-between gap-3 rounded-control bg-canvas px-3 py-2">
            <span className="font-medium">{patient.fullName}</span>
            <Button variant="quiet" small onClick={() => setPatient(null)}>
              Change
            </Button>
          </p>
          <Select
            label="Doctor"
            value={doctor}
            onChange={(e) => {
              setDoctor(e.target.value);
              setSlot(null);
            }}
          >
            {queues.map((x) => (
              <option key={x.doctor.id} value={x.doctor.id}>
                {x.doctor.fullName}, {x.doctor.specialty}
              </option>
            ))}
          </Select>
          <SlotPicker key={doctor} doctorId={doctor} value={slot} onChange={setSlot} />
          <FormError error={act.error} />
          <Button
            disabled={!slot}
            busy={act.isPending}
            onClick={() =>
              act.mutate({
                url: '/api/appointments/for-patient',
                body: { doctorId: doctor, patientId: patient.id, startAt: slot },
                message: 'Visit booked.',
              })
            }
          >
            Book visit
          </Button>
        </div>
      )}
    </Dialog>
  );
}

function Expected({ visits }: { visits: Appointment[] }) {
  const tz = useTimezone();
  const now = useNow();
  const act = useQueueAction();
  return (
    <>
      <FormError error={act.error} />
      <ul className="divide-y divide-line">
        {visits.map((v) => {
          const late = Math.floor((now - Date.parse(v.startAt)) / 60_000);
          const busy = act.isPending && act.variables.url.includes(v.id);
          return (
            <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0">
              <span className="token w-20 text-lg">{time(v.startAt, tz)}</span>
              <span className="min-w-0 flex-1 basis-32">
                <span className="block truncate font-medium">{v.patientName}</span>
                {late >= 15 && <Badge tone="amber">{late} min late</Badge>}
              </span>
              <span className="flex gap-2">
                {late >= 0 && (
                  <Button
                    variant="secondary"
                    small
                    disabled={act.isPending}
                    aria-label={`Mark ${v.patientName} as a no-show`}
                    onClick={() =>
                      act.mutate({
                        url: `/api/appointments/${v.id}/no-show`,
                        message: `${v.patientName} marked as a no-show.`,
                      })
                    }
                  >
                    No-show
                  </Button>
                )}
                <Button
                  small
                  busy={busy}
                  disabled={act.isPending}
                  aria-label={`Check in ${v.patientName}`}
                  onClick={() =>
                    act.mutate({
                      url: `/api/appointments/${v.id}/check-in`,
                      message: `${v.patientName} is checked in.`,
                    })
                  }
                >
                  Check in
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function RowActions({
  entry,
  open,
  onToggle,
  onOpen,
}: {
  entry: QueueEntry;
  open: boolean;
  onToggle: () => void;
  onOpen: (o: Open) => void;
}) {
  const showLink = useMutation({
    mutationFn: () => api.get<TrackingLink>(`/api/queue/${entry.id}/tracking-link`),
    onSuccess: (link) => onOpen({ kind: 'link', token: entry.token, link }),
    onError: (e) => toast(e.message, 'error'),
  });
  return (
    <>
      <Button variant="quiet" small aria-expanded={open} aria-label={`Manage ${entry.token}`} onClick={onToggle}>
        Manage
        <ChevronDown aria-hidden className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </Button>
      {open && (
        <div className="animate-rise flex w-full flex-wrap gap-2 border-t border-line pt-3">
          <Button variant="secondary" small onClick={() => onOpen({ kind: 'move', entry })}>
            Move
          </Button>
          <Button variant="secondary" small onClick={() => onOpen({ kind: 'emergency', entry })}>
            {entry.isEmergency ? 'Clear emergency' : 'Emergency'}
          </Button>
          <Button variant="secondary" small onClick={() => onOpen({ kind: 'confirm', entry, action: 'no-show' })}>
            No-show
          </Button>
          <Button variant="secondary" small onClick={() => onOpen({ kind: 'confirm', entry, action: 'leave' })}>
            Leaving
          </Button>
          {entry.kind === 'walk_in' && (
            <Button variant="secondary" small busy={showLink.isPending} onClick={() => showLink.mutate()}>
              Tracking code
            </Button>
          )}
        </div>
      )}
    </>
  );
}

const DONE_LABEL = { completed: 'Seen', no_show: 'No-show', left: 'Left' } as Record<string, string>;

function Finished({ entries }: { entries: QueueEntry[] }) {
  const act = useQueueAction();
  return (
    <details className="rounded-panel border border-line bg-surface">
      <summary className="px-5 py-4 text-lg font-semibold">Finished today ({entries.length})</summary>
      <div className="px-5 pb-4">
        <FormError error={act.error} />
        <ul className="divide-y divide-line">
          {entries.map((e) => (
            <li key={e.id} className="flex min-h-12 items-center gap-3 py-2">
              <span className="token w-16">{e.token}</span>
              <span className="min-w-0 flex-1 truncate">{e.patientName}</span>
              <Badge tone={e.status === 'no_show' ? 'danger' : 'neutral'}>{DONE_LABEL[e.status]}</Badge>
              {e.status === 'no_show' && (
                <Button
                  variant="secondary"
                  small
                  disabled={act.isPending}
                  aria-label={`Bring back ${e.patientName}`}
                  onClick={() =>
                    act.mutate({ url: `/api/queue/${e.id}/restore`, message: `${e.token} is back in the queue.` })
                  }
                >
                  Bring back
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

function CurrentPatient({ queue }: { queue: DoctorQueue }) {
  const tz = useTimezone();
  const now = useNow();
  const { current } = queue;
  if (!current) return <p className="text-muted">Nobody is with the doctor.</p>;
  const since = Math.floor((now - Date.parse(current.calledAt!)) / 60_000);
  return (
    <div key={current.id + current.status} className="animate-rise flex flex-wrap items-center gap-x-4 gap-y-1">
      <span className="token text-3xl text-brand-700">{current.token}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{current.patientName}</span>
        <span className="text-sm text-muted">
          {current.status === 'called'
            ? `Called ${time(current.calledAt!, tz)}`
            : `In consultation since ${time(current.startedAt!, tz)}`}
        </span>
      </span>
      {current.status === 'called' && since >= 3 && <Badge tone="amber">Not responding, {since} min</Badge>}
    </div>
  );
}

export function Reception() {
  const queues = useQuery({
    queryKey: ['queues'],
    queryFn: () => api.get<DoctorQueue[]>('/api/queues'),
    refetchInterval: useLiveInterval(),
  });
  const flagged = useQuery({
    queryKey: ['needs-reschedule'],
    queryFn: () => api.get<Appointment[]>('/api/appointments/needs-reschedule'),
  });
  const tz = useTimezone();
  const [picked, setPicked] = useState<string | null>(null);
  const [managing, setManaging] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  if (queues.isPending) return <Loading rows={4} />;
  if (queues.isError && !queues.data) return <ErrorState error={queues.error} retry={() => void queues.refetch()} />;
  const busiest = [...queues.data].sort((a, b) => b.waiting.length - a.waiting.length)[0];
  const queue = queues.data.find((q) => q.doctor.id === picked) ?? busiest;
  if (!queue) return <Empty title="No active doctors">An admin can add doctors on the Doctors page.</Empty>;
  const close = () => setOpen(null);

  let dialog: ReactNode = null;
  if (open?.kind === 'walk-in')
    dialog = (
      <WalkInDialog
        queues={queues.data}
        doctorId={queue.doctor.id}
        onClose={close}
        onAdded={({ entry, tracking }) => {
          setPicked(entry.doctorId);
          setOpen({ kind: 'link', token: entry.token, link: tracking });
        }}
      />
    );
  else if (open?.kind === 'book')
    dialog = <BookDialog queues={queues.data} doctorId={queue.doctor.id} onClose={close} />;
  else if (open?.kind === 'link') dialog = <LinkDialog token={open.token} link={open.link} onClose={close} />;
  else if (open?.kind === 'move') dialog = <MoveDialog entry={open.entry} waiting={queue.waiting} onClose={close} />;
  else if (open?.kind === 'emergency') dialog = <EmergencyDialog entry={open.entry} onClose={close} />;
  else if (open?.kind === 'confirm') dialog = <ConfirmDialog entry={open.entry} action={open.action} onClose={close} />;
  else if (open?.kind === 'reschedule') dialog = <RescheduleDialog visit={open.visit} onClose={close} />;

  return (
    <>
      <PageTitle
        title="Reception"
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={CalendarPlus} onClick={() => setOpen({ kind: 'book' })}>
              Book ahead
            </Button>
            <Button icon={UserPlus} onClick={() => setOpen({ kind: 'walk-in' })}>
              Add walk-in
            </Button>
          </div>
        }
      />
      <fieldset className="mb-6">
        <legend className="sr-only">Doctor</legend>
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 py-1 lg:mx-0 lg:grid lg:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] lg:overflow-visible lg:px-0">
          {queues.data.map((q) => (
            <label
              key={q.doctor.id}
              className="relative w-44 shrink-0 cursor-pointer snap-start rounded-panel border border-line bg-surface p-4 lg:w-auto transition-colors has-checked:border-brand-600 has-checked:bg-brand-50 has-checked:ring-1 has-checked:ring-brand-600 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-600"
            >
              <input
                type="radio"
                name="doctor"
                className="absolute inset-0 cursor-[inherit] opacity-0"
                checked={q === queue}
                onChange={() => setPicked(q.doctor.id)}
                aria-label={`${q.doctor.fullName}, ${q.waiting.length} waiting`}
              />
              <span className="block truncate font-semibold">{q.doctor.fullName}</span>
              <span className="mt-2 flex items-end justify-between">
                <span>
                  <span className="token text-3xl">{q.waiting.length}</span>{' '}
                  <span className="text-sm text-muted">waiting</span>
                </span>
                <span className="text-right text-sm text-muted">{q.current ? q.current.token : 'Free'}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {flagged.data && flagged.data.length > 0 && (
        <Panel title="Visits to move" className="mb-6 border-amber-300">
          <p className="mb-3 text-muted">A doctor changed their hours. Call these patients and agree a new time.</p>
          <ul className="divide-y divide-line">
            {flagged.data.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  <span className="font-medium">{v.patientName}</span>
                  <span className="block text-sm text-muted">
                    {v.doctorName}, {dayTime(v.startAt, tz)} · {v.patientPhone ?? 'No phone'}
                  </span>
                </span>
                <Button
                  small
                  variant="secondary"
                  aria-label={`Move or cancel visit for ${v.patientName}`}
                  onClick={() => setOpen({ kind: 'reschedule', visit: v })}
                >
                  Move or cancel
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel title={`With ${queue.doctor.fullName}, ${queue.doctor.room}`}>
            <CurrentPatient queue={queue} />
          </Panel>
          <Panel title={`Waiting (${queue.waiting.length})`}>
            {queue.waiting.length === 0 ? (
              <Empty title="Nobody is waiting">Check in a booked patient or add a walk-in.</Empty>
            ) : (
              <QueueList
                key={queue.doctor.id}
                label={`Waiting for ${queue.doctor.fullName}`}
                entries={queue.waiting}
                renderActions={(entry) => (
                  <RowActions
                    entry={entry}
                    open={managing === entry.id}
                    onToggle={() => setManaging(managing === entry.id ? null : entry.id)}
                    onOpen={setOpen}
                  />
                )}
              />
            )}
          </Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Panel title={`Expected (${queue.expected.length})`}>
            {queue.expected.length === 0 ? (
              <Empty title="No more bookings today" />
            ) : (
              <Expected visits={queue.expected} />
            )}
          </Panel>
          {queue.done.length > 0 && <Finished entries={queue.done} />}
        </div>
      </div>
      {dialog}
    </>
  );
}
