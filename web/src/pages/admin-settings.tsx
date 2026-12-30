import type { Settings } from '@queueless/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useClinic } from '../lib/session.ts';
import { Button, ErrorState, fieldError, FormError, formValues, Input, Loading, PageTitle, Panel } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

type Key = keyof Settings;
const DETAILS: [Key, string, string?][] = [
  ['name', 'Clinic name'],
  ['address', 'Address'],
  ['phone', 'Reception phone'],
  ['emergencyNumber', 'Emergency number'],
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
const NUMERIC = new Set<Key>(RULES.map(([key]) => key));

export function AdminSettings() {
  const clinic = useClinic();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (values: Record<string, string>) =>
      api.put<Settings>(
        '/api/clinic',
        Object.fromEntries(Object.entries(values).map(([k, v]) => [k, NUMERIC.has(k as Key) ? Number(v) : v])),
      ),
    onSuccess: (settings) => {
      client.setQueryData(['clinic'], settings);
      toast('Clinic settings saved.');
    },
  });
  const field = ([key, label, hint]: [Key, string, string?]) => (
    <Input
      key={key}
      label={label}
      name={key}
      defaultValue={clinic.data?.[key]}
      hint={hint}
      error={fieldError(save.error, key)}
      {...(NUMERIC.has(key) ? { type: 'number', min: 0, inputMode: 'numeric', required: true } : {})}
    />
  );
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
    </>
  );
}
