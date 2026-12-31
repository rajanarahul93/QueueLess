import type { ClinicInfo, DisplayLink, Settings } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api.ts';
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
  Select,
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
  ['timezone', 'Timezone', 'Every time in the app is shown in this timezone'],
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

const ZONES = Intl.supportedValuesOf('timeZone');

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
      client.setQueryData<ClinicInfo>(['clinic'], (old) => old && { ...old, ...settings });
      toast('Clinic settings saved.');
    },
  });
  const zoneRefused = save.error instanceof ApiError && save.error.code === 'has_bookings';
  const field = ([key, label, hint]: [Key, string, string?]) => {
    const shared = { label, name: key, defaultValue: clinic.data?.[key], hint, error: fieldError(save.error, key) };
    if (key === 'timezone') {
      const current = clinic.data!.timezone;
      return (
        <Select key={key} {...shared} error={zoneRefused ? 'Not changed, see below' : shared.error}>
          {/* Browsers list one name per zone, and the saved one may be an older name for it. */}
          {[...new Set([current, ...ZONES])].map((zone) => (
            <option key={zone}>{zone}</option>
          ))}
        </Select>
      );
    }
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
          className="flex flex-col gap-10"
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
          <div className="sticky bottom-0 z-10 -mx-4 flex flex-col items-start gap-3 border-t border-line bg-surface px-4 py-3">
            {zoneRefused ? (
              <div role="alert" className="rounded-r-control border-l-4 border-amber-300 bg-amber-50 px-4 py-3">
                <p className="font-extrabold text-amber-800">Settings were not saved</p>
                <p>
                  {save.error?.message} Choose {clinic.data.timezone} again to save the rest, or change it once every
                  visit is finished, moved or cancelled.
                </p>
              </div>
            ) : (
              <FormError error={save.error} />
            )}
            <Button type="submit" busy={save.isPending}>
              Save settings
            </Button>
          </div>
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
    <Panel title="Waiting-room display" className="mt-10">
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
          className="inline-flex min-h-12 items-center rounded-full bg-ink px-5 font-bold text-white hover:bg-ink-soft"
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
