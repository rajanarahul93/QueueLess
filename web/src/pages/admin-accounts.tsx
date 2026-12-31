import type { AuditEntry, ResetLink, Role, User } from '@queueless/shared';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Pencil, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { dayTime } from '../lib/format.ts';
import { useSession, useTimezone } from '../lib/session.ts';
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
import { toast } from '../ui/toast.tsx';

const ROLE_LABEL: Record<Role, string> = {
  patient: 'Patient',
  receptionist: 'Receptionist',
  doctor: 'Doctor',
  admin: 'Admin',
};

/** Shows a one-time password link for the admin to hand over. */
export function ResetLinkDialog({ link, name, onClose }: { link: ResetLink; name: string; onClose: () => void }) {
  const tz = useTimezone();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      toast('Link copied.');
    } catch {
      toast('Copying is blocked here. Select the link and copy it.', 'error');
    }
  };
  return (
    <Dialog title={`Password link for ${name}`} onClose={onClose}>
      <p className="text-muted">
        Give this link to {name} privately. It works once and expires {dayTime(link.expiresAt, tz)}. It will not be
        shown again.
      </p>
      <p className="my-4 rounded-control bg-sunken p-3 font-mono text-sm break-all select-all">{link.url}</p>
      <div className="flex gap-2">
        <Button icon={Copy} onClick={() => void copy()}>
          Copy link
        </Button>
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}

function CreateStaff({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (name: string, link: ResetLink) => void;
}) {
  const client = useQueryClient();
  const create = useSubmit({
    mutationFn: (body: Record<string, string>, attempt) =>
      api.post<{ user: User; resetLink: ResetLink }>('/api/users', body, attempt),
    onSuccess: ({ user, resetLink }) => {
      void client.invalidateQueries({ queryKey: ['users'] });
      onCreated(user.fullName, resetLink);
    },
  });
  return (
    <Dialog title="Add staff" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(formValues(e.currentTarget));
        }}
      >
        <FormError error={create.error} />
        <Input label="Full name" name="fullName" required minLength={2} error={fieldError(create.error, 'fullName')} />
        <Input label="Email" name="email" type="email" required error={fieldError(create.error, 'email')} />
        <Input label="Phone" name="phone" type="tel" required error={fieldError(create.error, 'phone')} />
        <Select label="Role" name="role" hint="Doctors are added on the Doctors page.">
          <option value="receptionist">Receptionist</option>
          <option value="admin">Admin</option>
        </Select>
        <Button type="submit" busy={create.isPending}>
          Add and get password link
        </Button>
      </form>
    </Dialog>
  );
}

function EditUser({ user, onClose }: { user: User; onClose: () => void }) {
  const client = useQueryClient();
  const self = useSession().data?.id === user.id;
  const save = useSubmit({
    mutationFn: (v: Record<string, string>, attempt) =>
      api.put(
        `/api/users/${user.id}`,
        { fullName: v.fullName, phone: v.phone, isActive: self || v.isActive === 'on' },
        attempt,
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['users'] });
      toast('Account updated.');
      onClose();
    },
  });
  return (
    <Dialog title={`Edit ${user.fullName}`} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(formValues(e.currentTarget));
        }}
      >
        <FormError error={save.error} />
        <Input label="Full name" name="fullName" defaultValue={user.fullName} required />
        <Input
          label="Phone"
          name="phone"
          type="tel"
          defaultValue={user.phone ?? ''}
          required
          error={fieldError(save.error, 'phone')}
        />
        {self ? (
          <p className="text-sm text-muted">You cannot deactivate your own account.</p>
        ) : (
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="isActive" defaultChecked={user.isActive} className="size-5 accent-ink" />
            <span>
              Account is active
              <span className="block text-sm text-muted">Turning this off logs the person out immediately.</span>
            </span>
          </label>
        )}
        <Button type="submit" busy={save.isPending}>
          Save changes
        </Button>
      </form>
    </Dialog>
  );
}

export function AdminStaff() {
  const [role, setRole] = useState<Role | 'staff'>('staff');
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState<
    { kind: 'create' } | { kind: 'edit'; user: User } | { kind: 'link'; name: string; link: ResetLink } | null
  >(null);
  const users = useQuery({
    queryKey: ['users', role, q],
    queryFn: async () => {
      const roles: Role[] = role === 'staff' ? ['admin', 'doctor', 'receptionist'] : [role];
      const lists = await Promise.all(
        roles.map((r) => api.get<User[]>(`/api/users?${new URLSearchParams({ role: r, ...(q ? { q } : {}) })}`)),
      );
      return lists.flat();
    },
    placeholderData: keepPreviousData,
  });
  const reset = useSubmit({
    mutationFn: (user: User, attempt) =>
      api.post<ResetLink>(`/api/users/${user.id}/reset-link`, undefined, attempt).then((link) => ({ link, user })),
    onSuccess: ({ link, user }) => setDialog({ kind: 'link', name: user.fullName, link }),
    onError: (e) => toast(e.message, 'error'),
  });
  return (
    <>
      <PageTitle
        title="Staff and patients"
        intro="Add staff, issue password links and switch accounts off."
        action={
          <Button icon={UserPlus} onClick={() => setDialog({ kind: 'create' })}>
            Add staff
          </Button>
        }
      />
      <Panel>
        <div className="mb-4 grid gap-4 sm:grid-cols-[14rem_1fr]">
          <Select label="Show" value={role} onChange={(e) => setRole(e.target.value as Role | 'staff')}>
            <option value="staff">All staff</option>
            <option value="receptionist">Receptionists</option>
            <option value="doctor">Doctors</option>
            <option value="admin">Admins</option>
            <option value="patient">Patients</option>
          </Select>
          <Input
            label="Search"
            type="search"
            placeholder="Name, email or phone"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {users.isPending ? (
          <Loading />
        ) : users.isError ? (
          <ErrorState error={users.error} retry={() => void users.refetch()} />
        ) : users.data.length === 0 ? (
          <Empty title="Nobody matches">Try another name or role.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {users.data.map((user) => (
              <li key={user.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-bold">
                    {user.fullName} {!user.isActive && <Badge tone="danger">Inactive</Badge>}
                  </p>
                  <p className="truncate text-sm text-muted">
                    {ROLE_LABEL[user.role]}, {user.email}, {user.phone ?? 'No phone'}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    small
                    variant="secondary"
                    icon={KeyRound}
                    busy={reset.isPending && reset.variables.id === user.id}
                    onClick={() => reset.mutate(user)}
                  >
                    Password link
                  </Button>
                  <Button
                    small
                    variant="secondary"
                    icon={Pencil}
                    aria-label={`Edit ${user.fullName}`}
                    onClick={() => setDialog({ kind: 'edit', user })}
                  >
                    Edit
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {users.data?.length === 100 && (
          <p className="mt-3 text-sm text-muted">Showing the first 100. Search to narrow the list.</p>
        )}
      </Panel>
      {dialog?.kind === 'create' && (
        <CreateStaff
          onClose={() => setDialog(null)}
          onCreated={(name, link) => setDialog({ kind: 'link', name, link })}
        />
      )}
      {dialog?.kind === 'edit' && <EditUser user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'link' && (
        <ResetLinkDialog link={dialog.link} name={dialog.name} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

const words = (value: string) => value.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Codes such as walk_in read as words. Anything a person typed is left alone. */
const plain = (v: unknown): string =>
  Array.isArray(v)
    ? v.map(plain).join(', ')
    : /^[a-z]+(_[a-z]+)+$/.test(String(v))
      ? String(v).replaceAll('_', ' ')
      : String(v);

const CHANGES: Record<string, string> = {
  'queue.waiting': 'Joined the queue',
  'queue.called': 'Called in',
  'queue.in_consultation': 'Consultation started',
  'queue.completed': 'Consultation finished',
  'queue.no_show': 'Marked as no-show',
  'queue.left': 'Left the queue',
  'queue.moved': 'Moved in the queue',
};

export function AdminAudit() {
  const tz = useTimezone();
  const log = useInfiniteQuery({
    queryKey: ['audit'],
    queryFn: ({ pageParam }) => api.get<AuditEntry[]>(`/api/audit${pageParam ? `?before=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => (last.length === 50 ? last.at(-1)!.id : undefined),
  });
  const entries = log.data?.pages.flat() ?? [];
  return (
    <>
      <PageTitle
        title="Audit log"
        intro={`Every ${ROLE_LABEL.admin.toLowerCase()}, staff and patient change, newest first. Entries cannot be edited or deleted.`}
      />
      <Panel>
        {log.isPending ? (
          <Loading />
        ) : log.isError ? (
          <ErrorState error={log.error} retry={() => void log.refetch()} />
        ) : entries.length === 0 ? (
          <Empty title="No changes recorded yet" />
        ) : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Audit log entries">
            <table className="w-full text-left text-sm max-md:block md:min-w-3xl">
              <thead className="text-muted max-md:sr-only">
                <tr>
                  {['When', 'Who', 'Change', 'Status', 'Details'].map((h) => (
                    <th key={h} scope="col" className="border-b border-line py-2 pr-4 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="max-md:block">
                {entries.map((e) => (
                  <tr
                    key={e.id}
                    className="border-b border-line align-top last:border-0 max-md:block max-md:py-3 max-md:*:block max-md:*:py-0.5"
                  >
                    <td className="py-2.5 pr-4 whitespace-nowrap">{dayTime(e.at, tz)}</td>
                    <td className="py-2.5 pr-4">
                      {e.actorName}
                      <span className="block text-muted">{words(e.actorRole)}</span>
                    </td>
                    <td className="py-2.5 pr-4">{CHANGES[e.action] ?? words(e.action)}</td>
                    <td className="py-2.5 pr-4">
                      {e.toStatus
                        ? `${e.fromStatus ? `${words(e.fromStatus)} → ` : ''}${words(e.toStatus)}`
                        : 'No status change'}
                    </td>
                    <td className="max-w-md py-2.5 break-words text-muted">
                      {Object.entries(e.details)
                        .map(([k, v]) => `${words(k.replace(/([A-Z])/g, ' $1').toLowerCase())}: ${plain(v)}`)
                        .join(', ') || 'None'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {log.hasNextPage && (
          <Button
            variant="secondary"
            className="mt-4"
            busy={log.isFetchingNextPage}
            onClick={() => void log.fetchNextPage()}
          >
            Load older entries
          </Button>
        )}
      </Panel>
    </>
  );
}
