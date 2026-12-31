import type { Conflict, DoctorSchedule, WeeklyRule } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import { api, ApiError, type Attempt } from '../lib/api.ts';
import { day, dayTime, localDate, time } from '../lib/format.ts';
import { useSession, useTimezone } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import {
  Badge,
  Button,
  Dialog,
  Empty,
  ErrorState,
  FormError,
  formValues,
  Input,
  Loading,
  PageTitle,
  Panel,
  Select,
} from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
type Change =
  | { kind: 'weekly'; rules: WeeklyRule[] }
  | { kind: 'add'; body: Record<string, string> }
  | { kind: 'remove'; id: string };

const send = (doctorId: string, change: Change, confirm: boolean, attempt: Attempt): Promise<DoctorSchedule> => {
  const base = `/api/doctors/${doctorId}`;
  if (change.kind === 'weekly') return api.put(`${base}/schedule`, { rules: change.rules, confirm }, attempt);
  if (change.kind === 'add') return api.post(`${base}/exceptions`, { ...change.body, confirm }, attempt);
  return api.delete(`${base}/exceptions/${change.id}?confirm=${confirm}`, attempt);
};

const timeField = 'min-h-11 rounded-control border border-line-strong bg-surface px-2';

function WeeklyEditor({
  saved,
  busy,
  onSave,
}: {
  saved: WeeklyRule[];
  busy: boolean;
  onSave: (rules: WeeklyRule[]) => void;
}) {
  const [rules, setRules] = useState(() => saved.map((r, key) => ({ ...r, key })));
  const [nextKey, setNextKey] = useState(saved.length);
  const change = (key: number, patch: Partial<WeeklyRule>) =>
    setRules((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = (weekday: number) => {
    const last = rules.filter((r) => r.weekday === weekday).at(-1);
    setRules([
      ...rules,
      {
        weekday,
        start: last ? last.end : '09:00',
        end: last && last.end >= '17:00' ? '20:00' : last ? '18:00' : '13:00',
        key: nextKey,
      },
    ]);
    setNextKey(nextKey + 1);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(rules.map(({ weekday, start, end }) => ({ weekday, start, end })));
      }}
    >
      <ul className="divide-y divide-line">
        {DAYS.map((name, i) => {
          const mine = rules.filter((r) => r.weekday === i + 1);
          return (
            <li
              key={name}
              className="grid grid-cols-[1fr_auto] items-start gap-x-2 py-1.5 sm:grid-cols-[8rem_1fr_auto]"
            >
              <span className="py-2.5 font-bold">{name}</span>
              <div className="flex flex-col gap-2 max-sm:order-last max-sm:col-span-2">
                {mine.length === 0 && (
                  <span className="text-muted max-sm:-mt-3 max-sm:pb-2 sm:pt-2.5">Not working</span>
                )}
                {mine.map((r) => (
                  <div key={r.key} className="flex items-center gap-2 [&_input]:w-33 max-sm:gap-1.5">
                    <input
                      type="time"
                      required
                      aria-label={`${name} start`}
                      className={timeField}
                      value={r.start}
                      onChange={(e) => change(r.key, { start: e.target.value })}
                    />
                    <span className="text-muted">to</span>
                    <input
                      type="time"
                      required
                      aria-label={`${name} end`}
                      className={timeField}
                      value={r.end}
                      min={r.start}
                      onChange={(e) => change(r.key, { end: e.target.value })}
                    />
                    <Button
                      variant="quiet"
                      small
                      icon={Trash2}
                      aria-label={`Remove ${name} ${r.start} to ${r.end}`}
                      onClick={() => setRules(rules.filter((x) => x.key !== r.key))}
                    />
                  </div>
                ))}
              </div>
              <Button variant="quiet" small icon={Plus} aria-label={`Add hours on ${name}`} onClick={() => add(i + 1)}>
                Add hours
              </Button>
            </li>
          );
        })}
      </ul>
      <Button type="submit" busy={busy} className="mt-4">
        Save weekly hours
      </Button>
    </form>
  );
}

export function ScheduleEditor({ doctorId }: { doctorId: string }) {
  const tz = useTimezone();
  const client = useQueryClient();
  const key = ['schedule', doctorId];
  const schedule = useQuery({
    queryKey: key,
    queryFn: () => api.get<DoctorSchedule>(`/api/doctors/${doctorId}/schedule`),
  });
  const [conflicts, setConflicts] = useState<{ change: Change; list: z.infer<typeof Conflict>[] } | null>(null);
  const [formKey, setFormKey] = useState(0);
  const save = useSubmit({
    mutationFn: ({ change, confirm }: { change: Change; confirm: boolean }, attempt) =>
      send(doctorId, change, confirm, attempt),
    onSuccess: (data) => {
      client.setQueryData(key, data);
      void client.invalidateQueries({ queryKey: ['slots', doctorId] });
      void client.invalidateQueries({ queryKey: ['doctors'] });
      setConflicts(null);
      setFormKey((k) => k + 1);
      toast('Schedule updated.');
    },
    onError: (error, { change }) => {
      if (error instanceof ApiError && error.code === 'bookings_affected') {
        setConflicts({ change, list: error.details as z.infer<typeof Conflict>[] });
      }
    },
  });
  const error = save.error instanceof ApiError && save.error.code === 'bookings_affected' ? null : save.error;
  if (schedule.isPending) return <Loading rows={4} />;
  if (schedule.isError) return <ErrorState error={schedule.error} retry={() => void schedule.refetch()} />;
  return (
    <div className="grid items-start gap-x-14 gap-y-8 lg:grid-cols-[3fr_2fr]">
      <Panel title="Weekly hours">
        <WeeklyEditor
          key={JSON.stringify(schedule.data.rules)}
          saved={schedule.data.rules}
          busy={save.isPending}
          onSave={(rules) => save.mutate({ change: { kind: 'weekly', rules }, confirm: false })}
        />
      </Panel>
      <div className="flex flex-col gap-8">
        <Panel title="Add a break, leave or extra hours">
          <form
            key={formKey}
            className="grid grid-cols-2 gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ change: { kind: 'add', body: formValues(e.currentTarget) }, confirm: false });
            }}
          >
            <div className="col-span-2">
              <Select label="Type" name="kind">
                <option value="off">Break or leave</option>
                <option value="extra">Extra hours</option>
              </Select>
            </div>
            <div className="col-span-2">
              <Input
                label="Date"
                name="date"
                type="date"
                required
                min={localDate(new Date(), tz)}
                defaultValue={localDate(new Date(), tz)}
              />
            </div>
            <Input label="From" name="start" type="time" required />
            <Input label="To" name="end" type="time" required />
            <div className="col-span-2">
              <Input label="Note (optional)" name="reason" maxLength={120} hint="Only staff can see this" />
            </div>
            <Button type="submit" busy={save.isPending} className="col-span-2">
              Add to schedule
            </Button>
          </form>
        </Panel>
        <FormError error={error} />
        <Panel title="Upcoming changes">
          {schedule.data.exceptions.length === 0 ? (
            <Empty title="No upcoming breaks or extra hours" />
          ) : (
            <ul className="divide-y divide-line">
              {schedule.data.exceptions.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-3">
                  <span>
                    <span className="font-medium">
                      {day(e.startAt, tz)}, {time(e.startAt, tz)} to {time(e.endAt, tz)}
                    </span>
                    <span className="mt-1 flex items-center gap-2 text-sm text-muted">
                      <Badge tone={e.kind === 'off' ? 'neutral' : 'brand'}>
                        {e.kind === 'off' ? 'Away' : 'Extra hours'}
                      </Badge>
                      {e.reason}
                    </span>
                  </span>
                  <Button
                    variant="quiet"
                    small
                    icon={Trash2}
                    disabled={save.isPending}
                    aria-label={`Remove ${e.kind === 'off' ? 'break' : 'extra hours'} on ${dayTime(e.startAt, tz)}`}
                    onClick={() => save.mutate({ change: { kind: 'remove', id: e.id }, confirm: false })}
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {conflicts && (
        <Dialog title="This affects booked visits" onClose={() => setConflicts(null)}>
          <p>
            These patients are booked outside the new hours. If you continue, their visits stay booked but are flagged
            for reception to move.
          </p>
          <ul className="my-4 max-h-60 divide-y divide-line overflow-y-auto rounded-control border border-line px-3">
            {conflicts.list.map((c) => (
              <li key={c.id} className="flex justify-between gap-4 py-2">
                <span className="font-medium">{c.patientName}</span>
                <span className="text-muted">{dayTime(c.startAt, tz)}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button busy={save.isPending} onClick={() => save.mutate({ change: conflicts.change, confirm: true })}>
              Change hours and flag visits
            </Button>
            <Button variant="secondary" data-autofocus onClick={() => setConflicts(null)}>
              Keep current hours
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

export function MySchedule() {
  const { data: user } = useSession();
  return (
    <>
      <PageTitle title="My schedule" intro="Patients can only book inside these hours. All times are clinic time." />
      {user && <ScheduleEditor doctorId={user.id} />}
    </>
  );
}
