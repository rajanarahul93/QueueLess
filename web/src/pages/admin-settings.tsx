import type { DisplayLink, Settings } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useClinic } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import {
  Button,
  ErrorState,
  fieldError,
  FormError,
  formValues,
  Input,
  Loading,
  PageTitle,
  Panel,
  Textarea,
} from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

type Key = keyof Settings;
const DETAILS: [Key, string, string?][] = [
  ['name', 'Clinic name'],
  ['address', 'Address'],
  ['phone', 'Reception phone'],
  ['emergencyNumber', 'Emergency number'],
  ['mentalHealthNumber', 'Mental health line', 'Tele-MANAS. The assistant gives it to anyone who mentions suicide'],
  ['timezone', 'Timezone', 'An IANA name such as Asia/Kolkata'],
  ['openingHours', 'Opening hours', 'Shown to patients and used by the assistant'],
  ['parkingInfo', 'Parking'],
  ['paymentInfo', 'Payment'],
  ['whatToBring', 'What to bring'],
];
const RULES: [Key, string, string][] = [
  ['minNoticeMinutes', 'Minimum notice (minutes)', 'How soon before a slot patients can still book'],
  ['maxDaysAhead', 'Booking window (days)', 'How far ahead patients can book'],
  ['cancelCutoffMinutes', 'Cancellation cutoff (minutes)', 'After this, patients must call reception'],
  ['graceMinutes', 'Late arrival grace (minutes)', 'Later patients join the queue by arrival time'],
  ['checkinOpensMinutes', 'Check-in opens (minutes before)', 'Earliest time a booked patient can check in'],
  ['maxUpcoming', 'Upcoming visits per patient', 'Maximum active bookings at once'],
];
const LONG = new Set<Key>(['openingHours', 'parkingInfo', 'paymentInfo', 'whatToBring']);
const CALLED = new Set<Key>(['emergencyNumber', 'mentalHealthNumber']);
const NUMERIC = new Set<Key>(RULES.map(([key]) => key));

export function AdminSettings() {
  const clinic = useClinic();
  const client = useQueryClient();
  const save = useSubmit({
    mutationFn: (values: Record<string, string>, attempt) =>
      api.put<Settings>(
        '/api/clinic',
        Object.fromEntries(Object.entries(values).map(([k, v]) => [k, NUMERIC.has(k as Key) ? Number(v) : v])),
        attempt,
      ),
    onSuccess: (settings) => {
      client.setQueryData(['clinic'], settings);
      toast('Clinic settings saved.');
    },
  });
  const field = ([key, label, hint]: [Key, string, string?]) => {
    const shared = { label, name: key, defaultValue: clinic.data?.[key], hint, error: fieldError(save.error, key) };
    if (LONG.has(key)) return <Textarea key={key} {...shared} />;
    return (
      <Input
        key={key}
        {...shared}
        {...(NUMERIC.has(key) ? { type: 'number', min: 0, inputMode: 'numeric', required: true } : {})}
        {...(CALLED.has(key)
          ? {
              type: 'tel',
              required: true,
              pattern: '\\+?[0-9][0-9 ]+',
              title: 'Digits and spaces, with an optional + first',
            }
          : {})}
      />
    );
  };
  return (
    <>
      <PageTitle title="Clinic settings" intro="Changes apply immediately to new bookings and check-ins." />
      {clinic.isPending ? (
        <Loading rows={4} />
      ) : clinic.isError ? (
        <ErrorState error={clinic.error} retry={() => void clinic.refetch()} />
      ) : (
        <form
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(formValues(e.currentTarget));
          }}
        >
          <Panel title="Details patients see">
            <div className="grid gap-4 md:grid-cols-2">{DETAILS.map(field)}</div>
          </Panel>
          <Panel title="Booking and queue rules">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{RULES.map(field)}</div>
          </Panel>
          <FormError error={save.error} />
          <Button type="submit" busy={save.isPending} className="self-start">
            Save settings
          </Button>
        </form>
      )}
      <DisplayPanel />
    </>
  );
}

function DisplayPanel() {
  const client = useQueryClient();
  const link = useQuery({ queryKey: ['display-link'], queryFn: () => api.get<DisplayLink>('/api/display/link') });
  const replace = useSubmit({
    mutationFn: (_: void, attempt) => api.post<DisplayLink>('/api/display/link', undefined, attempt),
    onSuccess: (next) => {
      client.setQueryData(['display-link'], next);
      toast('New link created. Open it on the waiting-room screen.');
    },
  });
  return (
    <Panel title="Waiting-room display" className="mt-6">
      <p className="max-w-prose text-muted">
        Open this link on the waiting-room screen. It shows tokens, never names, and the check-in code. If the link gets
        out, replace it and the old one stops showing the code.
      </p>
      {link.isError ? (
        <ErrorState error={link.error} retry={() => void link.refetch()} />
      ) : (
        <p className="mt-3 min-h-6 text-sm break-all">{link.data?.url}</p>
      )}
      <FormError error={replace.error} />
      <div className="mt-4 flex flex-wrap gap-3">
        <a
          href={link.data?.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center rounded-control bg-brand-600 px-4 font-medium text-white hover:bg-brand-700"
        >
          Open display
        </a>
        <Button variant="secondary" busy={replace.isPending} onClick={() => replace.mutate()}>
          Replace link
        </Button>
      </div>
    </Panel>
  );
}
