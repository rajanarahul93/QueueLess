import type { Appointment, DoctorQueue, QueueEntry, TrackingLink, User, WalkInResult } from '@queueless/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, ChevronDown, Copy, Search, UserPlus } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api.ts';
import { dayTime, time } from '../lib/format.ts';
import { findPatients, type Found } from '../lib/find.ts';
import { useNow } from '../lib/hooks.ts';
import { useLiveInterval } from '../lib/live.ts';
import { routeOf } from '../lib/route.ts';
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
import { RouteBadge } from '../ui/line.tsx';
import { QueueList } from '../ui/queue-list.tsx';
import { SlotPicker } from '../ui/slot-picker.tsx';
import { toast } from '../ui/toast.tsx';

type Open =
  | { kind: 'walk-in' }
  | { kind: 'book' }
  | { kind: 'shortcuts' }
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
                    className="w-full rounded-control px-2 py-2.5 text-left hover:bg-sunken"
                  >
                    <span className="font-medium">{p.fullName}</span>
                    <span className="block text-sm text-muted">
                      {p.phone}, {p.email}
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
          <p className="flex items-center justify-between gap-3 rounded-control bg-sunken px-3 py-2">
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
            <li
              key={v.id}
              className="flex min-h-17 flex-wrap items-center gap-x-3 gap-y-1 py-2.5 has-[[data-row]:focus-visible]:bg-route-soft"
            >
              <span className="token w-19 shrink-0">{time(v.startAt, tz)}</span>
              <span className="min-w-0 flex-1 basis-28">
                <span className="block truncate font-bold">{v.patientName}</span>
                {late >= 15 && <span className="text-sm font-bold text-danger-700">{late} min late</span>}
              </span>
              <span className="ml-auto flex shrink-0 gap-1">
                {late >= 0 && (
                  <Button
                    variant="quiet"
                    small
                    className="max-sm:px-2.5"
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
                  data-row={v.id}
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
      <Button
        variant="quiet"
        small
        className="max-sm:px-3"
        data-row={entry.id}
        aria-expanded={open}
        aria-label={`Manage ${entry.token}`}
        onClick={onToggle}
      >
        <span className="max-sm:sr-only">Manage</span>
        <ChevronDown aria-hidden className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </Button>
      {open && (
        <div className="order-last flex w-full animate-rise flex-wrap gap-2 py-1.5">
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

function Finished({
  entries,
  open,
  onToggle,
}: {
  entries: QueueEntry[];
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const act = useQueueAction();
  return (
    <details open={open} onToggle={(e) => onToggle(e.currentTarget.open)} className="border-t-3 border-ink pt-3">
      <summary className="min-h-11 py-2 text-xl font-extrabold tracking-tight">
        Finished today ({entries.length})
      </summary>
      <div>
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
  const { doctor } = queue;
  if (!current)
    return (
      <p className="rounded-panel px-4 py-3 font-bold text-route ring-3 ring-route ring-inset">
        {doctor.room}: nobody is with {doctor.fullName}
      </p>
    );
  const since = Math.floor((now - Date.parse(current.calledAt!)) / 60_000);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-panel bg-route px-4 py-3 text-white">
      <span key={current.token} className="token animate-rise text-3xl">
        {current.token}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-lg font-bold">{current.patientName}</span>
        <span>
          {current.status === 'called'
            ? `Called to ${doctor.room} at ${time(current.calledAt!, tz)}`
            : `With ${doctor.fullName} since ${time(current.startedAt!, tz)}`}
        </span>
      </span>
      {current.status === 'called' && since >= 3 && <Badge tone="amber">Not responding, {since} min</Badge>}
    </div>
  );
}

const byLetter = (queues: DoctorQueue[]) =>
  queues.toSorted((a, b) => a.doctor.tokenPrefix.localeCompare(b.doctor.tokenPrefix));
const MINI_STOPS = 10;

/** Every doctor's line at a glance. Choosing one opens it below. */
function DoctorPicker({
  queues,
  chosen,
  onPick,
}: {
  queues: DoctorQueue[];
  chosen: DoctorQueue;
  onPick: (id: string) => void;
}) {
  const now = useNow();
  return (
    <fieldset className="mb-7">
      <legend className="sr-only">Doctor</legend>
      <div className="overflow-hidden rounded-panel ring-1 ring-line">
        {queues.map((q) => {
          const late = q.expected.filter((v) => now - Date.parse(v.startAt) >= 15 * 60_000).length;
          return (
            <label
              key={q.doctor.id}
              data-route={routeOf(q.doctor.tokenPrefix)}
              className="relative grid min-h-12 cursor-pointer grid-cols-[1.75rem_1fr_auto] items-center gap-3 border-t border-line px-4 py-1.5 transition-colors first:border-0 hover:bg-sunken has-checked:bg-route-soft has-checked:shadow-[inset_5px_0_var(--route)] has-focus-visible:outline-3 has-focus-visible:-outline-offset-3 has-focus-visible:outline-ink md:grid-cols-[1.75rem_12rem_5rem_1fr_auto]"
            >
              <input
                type="radio"
                name="doctor"
                className="absolute inset-0 cursor-[inherit] opacity-0"
                checked={q === chosen}
                onChange={() => onPick(q.doctor.id)}
                aria-label={`${q.doctor.fullName}, ${q.waiting.length} waiting`}
              />
              <RouteBadge prefix={q.doctor.tokenPrefix} className="size-7 text-sm" />
              <span className="truncate font-bold">{q.doctor.fullName}</span>
              <span className="token max-md:hidden">{q.current?.token ?? 'Free'}</span>
              <span aria-hidden className="flex items-center max-md:hidden">
                {q.waiting.slice(0, MINI_STOPS).map((e) => (
                  <span key={e.id} className="flex items-center">
                    <span className="h-1 w-4 bg-route" />
                    <span
                      className={`size-4 rounded-full border-4 bg-surface ${e.isEmergency ? 'border-danger-600' : 'border-route'}`}
                    />
                  </span>
                ))}
                {q.waiting.length > MINI_STOPS && (
                  <span className="pl-2 text-sm font-bold text-route">+{q.waiting.length - MINI_STOPS}</span>
                )}
              </span>
              <span className="text-right">
                {late > 0 && <span className="mr-2 text-sm font-bold text-danger-700">{late} late</span>}
                {q.waiting.length} waiting
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const STATE: Record<Found['state'], string> = {
  expected: 'Still to arrive',
  waiting: 'Waiting',
  current: 'With the doctor',
  done: 'Finished',
};

function Results({ found, onPick }: { found: Found[]; onPick: (f: Found) => void }) {
  const tz = useTimezone();
  return (
    <section aria-label="Search results" className="mb-7 border-t-3 border-ink">
      <p role="status" className="py-3 text-muted">
        {found.length === 0 ? 'Nobody today matches that name, token or phone.' : `${found.length} found today`}
      </p>
      <ul>
        {found.slice(0, 12).map((f) => (
          <li key={f.id} className="border-t border-line">
            <button
              type="button"
              data-row={f.id}
              onClick={() => onPick(f)}
              className="grid min-h-14 w-full grid-cols-[5rem_1fr_auto] items-center gap-3 px-2 text-left hover:bg-sunken"
            >
              <span className="token">{f.token ?? time(f.startAt!, tz)}</span>
              <span className="min-w-0">
                <span className="block truncate font-bold">{f.name}</span>
                <span className="block truncate text-sm text-muted">{f.doctorName}</span>
              </span>
              <span className="text-sm">{STATE[f.state]}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const KEYS = 'queueless.single-keys';
const HELP: [string, string][] = [
  ['/', 'find a patient'],
  ['W', 'add walk-in'],
  ['B', 'book ahead'],
  ['↑ ↓', 'choose a patient'],
  ['M', 'move'],
  ['E', 'emergency'],
  ['N', 'no-show'],
  ['L', 'leaving'],
];

export function Reception() {
  const queues = useQuery({
    queryKey: ['queues'],
    queryFn: () => api.get<DoctorQueue[]>('/api/queues'),
    // In the order of the token letters, like the rooms and the waiting-room screen.
    select: byLetter,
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
  const [q, setQ] = useState('');
  const [showDone, setShowDone] = useState(false);
  // Single-letter shortcuts can get in the way of speech input, so they can be switched off (WCAG 2.1.4).
  const [keys, setKeys] = useState(() => localStorage.getItem(KEYS) !== 'off');
  const search = useRef<HTMLInputElement>(null);
  const goTo = useRef<string | null>(null);
  // After choosing a search result, the page changes doctor first and then moves the focus to that patient.
  useEffect(() => {
    if (!goTo.current) return;
    document.querySelector<HTMLElement>(`[data-row="${goTo.current}"]`)?.focus();
    goTo.current = null;
  }, [picked, q]);
  const waitingNow = queues.data?.flatMap((x) => x.waiting);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (open || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // Only from the list itself or the search box, so the arrows still scroll the page and change the doctor.
        if (!at.dataset.row && at !== search.current) return;
        const rows = [...document.querySelectorAll<HTMLElement>('[data-row]:enabled')];
        const next = at.dataset.row ? rows.indexOf(at) + (e.key === 'ArrowDown' ? 1 : -1) : 0;
        e.preventDefault();
        if (next < 0) search.current?.focus();
        else rows[next]?.focus();
        return;
      }
      if (!keys || at.matches('input:not([type=radio]), select, textarea')) return;
      const key = e.key.toLowerCase();
      const entry = waitingNow?.find((w) => w.id === at.dataset.row);
      const act = {
        '/': () => search.current?.focus(),
        w: () => setOpen({ kind: 'walk-in' }),
        b: () => setOpen({ kind: 'book' }),
        m: entry && (() => setOpen({ kind: 'move', entry })),
        e: entry && (() => setOpen({ kind: 'emergency', entry })),
        n: entry && (() => setOpen({ kind: 'confirm', entry, action: 'no-show' })),
        l: entry && (() => setOpen({ kind: 'confirm', entry, action: 'leave' })),
      }[key];
      if (!act) return;
      e.preventDefault();
      act();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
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
  else if (open?.kind === 'move') {
    // A shortcut can act on a search result, which may belong to another doctor.
    const own = queues.data.find((x) => x.doctor.id === open.entry.doctorId) ?? queue;
    dialog = <MoveDialog entry={open.entry} waiting={own.waiting} onClose={close} />;
  } else if (open?.kind === 'emergency') dialog = <EmergencyDialog entry={open.entry} onClose={close} />;
  else if (open?.kind === 'confirm') dialog = <ConfirmDialog entry={open.entry} action={open.action} onClose={close} />;
  else if (open?.kind === 'reschedule') dialog = <RescheduleDialog visit={open.visit} onClose={close} />;
  else if (open?.kind === 'shortcuts')
    dialog = (
      <Dialog title="Keyboard shortcuts" onClose={close}>
        <dl className="flex flex-wrap gap-x-5 gap-y-2 py-2">
          {HELP.map(([key, what]) => (
            <div key={key} className="flex items-center gap-1.5">
              <dt>
                <kbd className="rounded-md bg-sunken px-2 py-0.5 font-sans font-bold">{key}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted">M, E, N and L act on the waiting patient you have chosen with the arrows.</p>
        <label className="flex min-h-11 items-center gap-2.5">
          <input
            type="checkbox"
            className="size-5 accent-ink"
            checked={keys}
            onChange={(e) => {
              setKeys(e.target.checked);
              localStorage.setItem(KEYS, e.target.checked ? 'on' : 'off');
            }}
          />
          Use single-letter shortcuts
        </label>
      </Dialog>
    );

  const choose = (f: Found) => {
    goTo.current = f.id;
    setPicked(f.doctorId);
    if (f.state === 'done') setShowDone(true);
    setQ('');
  };

  return (
    <div data-route={routeOf(queue.doctor.tokenPrefix)}>
      <PageTitle
        title="Reception"
        action={
          <div className="flex flex-wrap gap-2 max-sm:w-full">
            <label className="relative flex-1 max-sm:basis-full sm:w-64">
              <span className="sr-only">Find a patient</span>
              <Search aria-hidden className="absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-muted" />
              <input
                ref={search}
                type="search"
                placeholder="Name, token or phone"
                autoComplete="off"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setQ('')}
                className="min-h-12 w-full rounded-full border border-line-strong pr-3 pl-11 placeholder:text-muted"
              />
            </label>
            <Button
              small
              variant="quiet"
              className="self-center max-lg:hidden"
              onClick={() => setOpen({ kind: 'shortcuts' })}
            >
              Shortcuts
            </Button>
            <Button variant="secondary" icon={CalendarPlus} onClick={() => setOpen({ kind: 'book' })}>
              Book ahead
            </Button>
            <Button icon={UserPlus} onClick={() => setOpen({ kind: 'walk-in' })}>
              Add walk-in
            </Button>
          </div>
        }
      />
      {q.trim() && <Results found={findPatients(queues.data, q)} onPick={choose} />}
      <DoctorPicker queues={queues.data} chosen={queue} onPick={setPicked} />
      {flagged.data && flagged.data.length > 0 && (
        <Panel title="Visits to move" className="mb-7 border-amber-300!">
          <p className="mb-3 text-muted">A doctor changed their hours. Call these patients and agree a new time.</p>
          <ul className="divide-y divide-line">
            {flagged.data.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  <span className="font-bold">{v.patientName}</span>
                  <span className="block text-sm text-muted">
                    {v.doctorName}, {dayTime(v.startAt, tz)}, {v.patientPhone ?? 'No phone'}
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
      <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[1.7fr_1fr]">
        <section aria-labelledby="line" className="min-w-0">
          <h2 id="line" className="sr-only">
            {queue.doctor.fullName}, {queue.doctor.room}
          </h2>
          <CurrentPatient queue={queue} />
          {queue.expected.length > 0 && (
            <a
              href="#arrivals"
              className="mt-2 inline-flex min-h-11 items-center font-bold underline underline-offset-4 lg:hidden"
            >
              {queue.expected.length} still to arrive
            </a>
          )}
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
        </section>
        <div id="arrivals" className="flex min-w-0 scroll-mt-4 flex-col gap-8">
          <Panel title={`Still to arrive (${queue.expected.length})`}>
            {queue.expected.length === 0 ? (
              <Empty title="No more bookings today" />
            ) : (
              <Expected visits={queue.expected} />
            )}
          </Panel>
          {queue.done.length > 0 && <Finished entries={queue.done} open={showDone} onToggle={setShowDone} />}
        </div>
      </div>
      {dialog}
    </div>
  );
}
