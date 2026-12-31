import type { Role, User } from '@queueless/shared';
import { CalendarPlus, LogOut, MessageCircle, Ticket, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router';
import { HOME, useClinic, useLogout, useSession } from '../lib/session.ts';
import { Assistant } from './assistant.tsx';
import { Button, ErrorState, LinkButton, Loading } from './kit.tsx';

interface NavItem {
  to: string;
  label: string;
}
const NAV: { patient: (NavItem & { icon: LucideIcon })[] } & Record<Exclude<Role, 'patient'>, NavItem[]> = {
  patient: [
    { to: '/visits', label: 'My visits', icon: Ticket },
    { to: '/doctors', label: 'Book', icon: CalendarPlus },
  ],
  receptionist: [{ to: '/reception', label: 'Queue' }],
  doctor: [
    { to: '/consulting', label: 'Consulting' },
    { to: '/schedule', label: 'My schedule' },
  ],
  admin: [
    { to: '/admin', label: 'Overview' },
    { to: '/admin/doctors', label: 'Doctors' },
    { to: '/admin/staff', label: 'People' },
    { to: '/admin/settings', label: 'Settings' },
    { to: '/admin/audit', label: 'Audit log' },
  ],
};

const ROLE: Record<Role, string> = { patient: 'Patient', receptionist: 'Reception', doctor: 'Doctor', admin: 'Admin' };

const Brand = ({ short = false }: { short?: boolean }) => (
  <Link to="/" className="flex min-h-11 shrink-0 items-center gap-2.5 text-xl font-extrabold tracking-tight">
    <img src="/icon.svg" alt="" width={32} height={32} />
    <span className={short ? 'max-sm:sr-only' : ''}>QueueLess</span>
  </Link>
);

const SkipLink = () => (
  <a
    href="#main"
    className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-ink focus:px-5 focus:py-3 focus:font-bold focus:text-white"
  >
    Skip to content
  </a>
);

function DemoNotice() {
  if (!useClinic().data?.publicDemo) return null;
  return (
    <p className="bg-sunken px-4 py-1.5 text-center text-sm">
      Public demo, resets regularly. Don’t enter real details.
    </p>
  );
}

/** Who is logged in, on every signed-in page and at every width. */
function Account({ user }: { user: User }) {
  const logout = useLogout();
  return (
    <>
      <p className="min-w-0 truncate max-lg:text-sm">
        <span className="sr-only">Logged in as </span>
        <span className="font-bold">{user.fullName}</span>
        <span className="text-muted max-lg:sr-only"> {ROLE[user.role]}</span>
      </p>
      <button
        type="button"
        disabled={logout.isPending}
        onClick={() => logout.mutate()}
        className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full font-bold hover:bg-sunken lg:px-4"
      >
        <LogOut aria-hidden className="size-4.5" />
        <span className="max-lg:sr-only">Log out</span>
      </button>
    </>
  );
}

const TAB =
  'inline-flex min-h-11 items-center gap-2 rounded-full px-4 font-bold whitespace-nowrap text-muted hover:bg-sunken aria-[current=page]:bg-sunken aria-[current=page]:text-ink';

/** Public and patient pages: mobile-first, with a thumb-reachable tab bar for patients. */
export function PatientLayout({ extras }: { extras?: ReactNode }) {
  const { data: user } = useSession();
  const clinic = useClinic();
  const nav = user?.role === 'patient' ? NAV.patient : [];
  // Shared by the buttons below, so the conversation survives a change of page or width.
  const [asking, setAsking] = useState(false);
  const canAsk = user === null || user?.role === 'patient';
  const ask = { type: 'button', 'aria-label': 'Clinic assistant', 'aria-expanded': asking } as const;
  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink />
      <header className="border-b border-line">
        <DemoNotice />
        <div className="mx-auto flex h-17 max-w-page items-center gap-2 px-4">
          <Brand short={Boolean(user)} />
          <nav aria-label="Main" className="ml-4 hidden gap-1 lg:flex">
            {nav.map((item) => (
              <NavLink key={item.to} to={item.to} className={TAB}>
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-1">
            {canAsk && (
              <button
                {...ask}
                onClick={() => setAsking(true)}
                className={`${TAB} max-sm:w-11 max-sm:justify-center max-sm:px-0 ${nav.length > 0 ? 'max-lg:hidden' : ''}`}
              >
                <MessageCircle aria-hidden className="size-5" />
                <span className="max-sm:sr-only">Assistant</span>
              </button>
            )}
            {extras}
            {user === null && (
              <LinkButton to="/login" variant="quiet">
                Log in
              </LinkButton>
            )}
            {user && user.role !== 'patient' && (
              <LinkButton to={HOME[user.role]} variant="secondary" small className="mr-1">
                Back to work
              </LinkButton>
            )}
            {user && <Account user={user} />}
          </div>
        </div>
      </header>
      {/* On phones, and while loading, the page fills the screen, so the footer never jumps as content arrives. */}
      <div className="@container flex-1 max-lg:min-h-dvh has-[[aria-label=Loading]]:min-h-dvh">
        <main id="main" className="mx-auto w-full max-w-page px-4 py-6 sm:py-10">
          <Outlet />
        </main>
      </div>
      <footer className={`border-t border-line py-6 text-sm text-muted ${nav.length > 0 ? 'max-lg:pb-24' : ''}`}>
        <div className="mx-auto flex max-w-page flex-wrap justify-between gap-x-8 px-4 gap-y-1">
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
            <NavLink key={to} to={to} className={BOTTOM_TAB}>
              <Icon aria-hidden className="size-5" />
              {label}
            </NavLink>
          ))}
          <button {...ask} onClick={() => setAsking(true)} className={BOTTOM_TAB}>
            <MessageCircle aria-hidden className="size-5" />
            Assistant
          </button>
        </nav>
      )}
      {canAsk && <Assistant key={user?.id ?? 'guest'} open={asking} onClose={() => setAsking(false)} />}
    </div>
  );
}
const BOTTOM_TAB =
  'flex min-h-15 flex-1 flex-col items-center justify-center gap-0.5 border-t-3 border-transparent text-sm font-bold text-muted aria-[current=page]:border-ink aria-[current=page]:text-ink';

/** Staff pages: the same header, with the role's pages as tabs that scroll sideways on small screens. */
export function StaffLayout({ role }: { role: Exclude<Role, 'patient'> }) {
  const { data: user } = useSession();
  const { pathname } = useLocation();
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    tabs.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [pathname]);
  return (
    <div className="min-h-dvh">
      <SkipLink />
      <header className="border-b border-line">
        <DemoNotice />
        <div className="mx-auto flex max-w-page flex-wrap items-center gap-x-2 px-4 lg:h-17 lg:flex-nowrap">
          <Brand />
          {NAV[role].length > 1 && (
            <nav
              ref={tabs}
              aria-label="Main"
              className="-mx-4 flex gap-1 overflow-x-auto px-4 py-1.5 max-lg:order-last max-lg:w-[calc(100%+2rem)] lg:mx-0 lg:ml-3 lg:px-1"
            >
              {NAV[role].map(({ to, label }) => (
                <NavLink key={to} to={to} end className={`${TAB} lg:px-3`}>
                  {label}
                </NavLink>
              ))}
            </nav>
          )}
          <div className="ml-auto flex min-h-17 min-w-0 flex-1 items-center justify-end gap-1">
            {user && <Account user={user} />}
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-page px-4 py-6 lg:py-8">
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
  if (session.data.role !== role) return <NoAccess user={session.data} />;
  return children;
}

function NoAccess({ user }: { user: User }) {
  const logout = useLogout();
  return (
    <main id="main" className="mx-auto max-w-lg px-4 py-20">
      <span aria-hidden className="mb-5 block h-2 w-24 rounded-full bg-line-strong" />
      <h1 className="text-title">This page is for a different role</h1>
      <p className="mt-2 text-muted">
        You are logged in as <span className="font-bold text-ink">{user.fullName}</span>, and this account cannot open
        it.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <LinkButton to={HOME[user.role]}>Go to my page</LinkButton>
        <Button variant="secondary" busy={logout.isPending} onClick={() => logout.mutate()}>
          Switch account
        </Button>
      </div>
    </main>
  );
}
