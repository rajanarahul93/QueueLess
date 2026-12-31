import type { Role } from '@queueless/shared';
import {
  CalendarClock,
  CalendarPlus,
  ChartColumn,
  ClipboardList,
  LogOut,
  ScrollText,
  Settings,
  Stethoscope,
  Ticket,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router';
import { HOME, useClinic, useLogout, useSession } from '../lib/session.ts';
import { Assistant } from './assistant.tsx';
import { Button, ErrorState, LinkButton, Loading } from './kit.tsx';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}
const NAV: Record<Role, NavItem[]> = {
  patient: [
    { to: '/visits', label: 'My visits', icon: Ticket },
    { to: '/doctors', label: 'Book', icon: CalendarPlus },
  ],
  receptionist: [{ to: '/reception', label: 'Queue', icon: ClipboardList }],
  doctor: [
    { to: '/consulting', label: 'Consulting', icon: Stethoscope },
    { to: '/schedule', label: 'My schedule', icon: CalendarClock },
  ],
  admin: [
    { to: '/admin', label: 'Overview', icon: ChartColumn },
    { to: '/admin/doctors', label: 'Doctors', icon: Stethoscope },
    { to: '/admin/staff', label: 'Staff and patients', icon: Users },
    { to: '/admin/settings', label: 'Clinic settings', icon: Settings },
    { to: '/admin/audit', label: 'Audit log', icon: ScrollText },
  ],
};

export function Brand({ light = false }: { light?: boolean }) {
  return (
    <Link
      to="/"
      className={`flex items-center gap-2.5 text-lg font-semibold tracking-tight ${light ? 'text-white' : 'text-brand-900'}`}
    >
      <img src="/icon.svg" alt="" className={`size-8 rounded-lg ${light ? 'ring-1 ring-white/40' : ''}`} />
      QueueLess
    </Link>
  );
}

const SkipLink = () => (
  <a
    href="#main"
    className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-2"
  >
    Skip to content
  </a>
);

function LogoutButton({ light = false }: { light?: boolean }) {
  const logout = useLogout();
  return (
    <button
      type="button"
      disabled={logout.isPending}
      onClick={() => logout.mutate()}
      className={`flex min-h-11 items-center gap-2 rounded-control px-3 text-sm font-medium ${light ? 'text-brand-100 hover:bg-white/10' : 'text-muted hover:bg-sunken'}`}
    >
      <LogOut aria-hidden className="size-4" />
      Log out
    </button>
  );
}

/** Public and patient pages: mobile-first, with a thumb-reachable tab bar for patients. */
export function PatientLayout({ extras }: { extras?: ReactNode }) {
  const { data: user } = useSession();
  const clinic = useClinic();
  const nav = user?.role === 'patient' ? NAV.patient : [];
  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-2 px-4">
          <Brand />
          <nav aria-label="Main" className="ml-6 hidden gap-1 lg:flex">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className="rounded-control px-3 py-2 font-medium text-muted hover:bg-sunken aria-[current=page]:text-brand-700"
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            {extras}
            {user === null && (
              <LinkButton to="/login" variant="quiet" small>
                Log in
              </LinkButton>
            )}
            {user && user.role !== 'patient' && (
              <LinkButton to={HOME[user.role]} variant="quiet" small>
                Back to work
              </LinkButton>
            )}
            {user && <LogoutButton />}
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:py-10">
        <Outlet />
      </main>
      <footer className="border-t border-line px-4 py-6 pr-20 pb-24 text-sm text-muted lg:pr-4 lg:pb-6">
        <div className="mx-auto flex max-w-5xl flex-wrap justify-between gap-x-8 gap-y-1">
          <span>{clinic.data ? `${clinic.data.name}, ${clinic.data.address}` : '\u00a0'}</span>
          {clinic.data && (
            <span>
              Reception {clinic.data.phone}. In an emergency call {clinic.data.emergencyNumber}.
            </span>
          )}
        </div>
      </footer>
      {nav.length > 0 && (
        <nav
          aria-label="Main, mobile"
          className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          {nav.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-sm font-medium text-muted aria-[current=page]:text-brand-700"
            >
              <Icon aria-hidden className="size-5" />
              {label}
            </NavLink>
          ))}
        </nav>
      )}
      {(user === null || user?.role === 'patient') && <Assistant key={user?.id ?? 'guest'} raised={nav.length > 0} />}
    </div>
  );
}

/** Staff pages: desktop-first with a side rail that becomes a scrolling top bar on small screens. */
export function StaffLayout({ role, extras }: { role: Exclude<Role, 'patient'>; extras?: ReactNode }) {
  const { data: user } = useSession();
  const clinic = useClinic();
  const { pathname } = useLocation();
  const tabs = useRef<HTMLElement>(null);
  // On a phone the tabs scroll sideways, so bring the current one into view.
  useEffect(() => {
    tabs.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [pathname]);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <SkipLink />
      <aside className="flex flex-col gap-1 bg-brand-900 p-3 text-white lg:sticky lg:top-0 lg:h-dvh lg:p-4">
        <div className="flex items-center justify-between gap-2 lg:mb-6">
          <Brand light />
          <div className="flex items-center lg:hidden">
            {extras}
            <LogoutButton light />
          </div>
        </div>
        <nav ref={tabs} aria-label="Main" className="flex gap-1 overflow-x-auto lg:flex-col">
          {NAV[role].map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end
              className="flex min-h-11 items-center gap-3 rounded-control px-3 font-medium whitespace-nowrap text-brand-100 hover:bg-white/10 aria-[current=page]:bg-white aria-[current=page]:text-brand-900"
            >
              <Icon aria-hidden className="size-4.5 shrink-0" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto hidden border-t border-white/15 pt-3 lg:block">
          <p className="px-3 font-medium">{user?.fullName}</p>
          <p className="px-3 text-sm text-brand-100">{clinic.data?.name ?? '\u00a0'}</p>
          <LogoutButton light />
        </div>
      </aside>
      <main id="main" className="min-w-0 px-4 py-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>
    </div>
  );
}

/** Hides pages a role cannot use. The API enforces the same rule on every request. */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const session = useSession();
  const location = useLocation();
  if (session.isPending) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10">
        <Loading />
      </div>
    );
  }
  if (session.isError) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <ErrorState error={session.error} retry={() => void session.refetch()} />
      </div>
    );
  }
  if (!session.data)
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash }} />;
  if (session.data.role !== role) return <NoAccess home={HOME[session.data.role]} />;
  return children;
}

function NoAccess({ home }: { home: string }) {
  const logout = useLogout();
  return (
    <main id="main" className="mx-auto max-w-lg px-4 py-20 text-center">
      <h1 className="text-2xl font-semibold">This page is for a different role</h1>
      <p className="mt-2 text-muted">Your account does not have access to it.</p>
      <div className="mt-6 flex justify-center gap-3">
        <LinkButton to={home}>Go to my page</LinkButton>
        <Button variant="secondary" busy={logout.isPending} onClick={() => logout.mutate()}>
          Switch account
        </Button>
      </div>
    </main>
  );
}
