import type { Notification } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { dayTime } from '../lib/format.ts';
import { useLiveInterval } from '../lib/live.ts';
import { useSession, useTimezone } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import { Dialog, Empty, ErrorState, Loading } from './kit.tsx';
import { toast } from './toast.tsx';

const KEY = ['notifications'];

export function NotificationBell() {
  const { data: user } = useSession();
  return user?.role === 'patient' ? <PatientBell /> : null;
}

function PatientBell() {
  const tz = useTimezone();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<Notification[]>('/api/notifications'),
    refetchInterval: useLiveInterval(),
  });
  const unread = query.data?.filter((n) => !n.readAt) ?? [];
  const read = useSubmit({
    mutationFn: (_: void, attempt) => api.post('/api/notifications/read', undefined, attempt),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });

  // Announce anything that arrives while the page is open, but not what was already there.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!query.data) return;
    if (seen.current) {
      for (const n of query.data.filter((n) => !seen.current!.has(n.id)).slice(0, 2))
        toast(`${n.title}. ${n.body}`, 'info');
    }
    seen.current = new Set(query.data.map((n) => n.id));
  }, [query.data]);

  return (
    <>
      <button
        type="button"
        aria-label={unread.length ? `Notifications, ${unread.length} unread` : 'Notifications'}
        onClick={() => {
          setOpen(true);
          if (unread.length > 0) read.mutate();
        }}
        className="relative grid size-11 place-items-center rounded-control text-muted hover:bg-sunken"
      >
        <Bell aria-hidden className="size-5" />
        {unread.length > 0 && (
          <span
            aria-hidden
            className="absolute top-1 right-1 grid min-w-4.5 place-items-center rounded-full bg-danger-600 px-1 text-xs font-semibold text-white"
          >
            {unread.length}
          </span>
        )}
      </button>
      {open && (
        <Dialog title="Notifications" onClose={() => setOpen(false)}>
          {query.isPending ? (
            <Loading rows={2} />
          ) : query.isError && !query.data ? (
            <ErrorState error={query.error} retry={() => void query.refetch()} />
          ) : query.data?.length === 0 ? (
            <Empty title="Nothing yet">We will tell you here when your turn is near or your wait changes.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {query.data?.map((n) => (
                <li key={n.id} className="py-3">
                  <p className="font-semibold">{n.title}</p>
                  <p>{n.body}</p>
                  <p className="mt-0.5 text-sm text-muted">{dayTime(n.createdAt, tz)}</p>
                </li>
              ))}
            </ul>
          )}
        </Dialog>
      )}
    </>
  );
}
