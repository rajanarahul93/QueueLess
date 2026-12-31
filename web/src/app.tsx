import { lazy, Suspense, useLayoutEffect } from 'react';
import { Route, Routes, useLocation, useNavigationType } from 'react-router';
import { Login, ResetPassword, Signup } from './pages/auth.tsx';
import { BookVisit, Doctors } from './pages/doctors.tsx';
import { Home, NotFound } from './pages/home.tsx';
import { CheckIn, Track } from './pages/patient-live.tsx';
import { Visits } from './pages/visits.tsx';
import { useLiveUpdates } from './lib/live.ts';
import { useSession } from './lib/session.ts';
import { NotificationBell } from './ui/notifications.tsx';
import { ConnectionNotice } from './ui/connection.tsx';
import { Loading } from './ui/kit.tsx';
import { PatientLayout, RequireRole, StaffLayout } from './ui/layout.tsx';
import { Toasts } from './ui/toast.tsx';

const AdminStaff = lazy(() => import('./pages/admin-accounts.tsx').then((m) => ({ default: m.AdminStaff })));
const AdminDoctors = lazy(() => import('./pages/admin-doctors.tsx').then((m) => ({ default: m.AdminDoctors })));
const AdminDoctorSchedule = lazy(() =>
  import('./pages/admin-doctors.tsx').then((m) => ({ default: m.AdminDoctorSchedule })),
);
const Consulting = lazy(() => import('./pages/consulting.tsx').then((m) => ({ default: m.Consulting })));
const Reception = lazy(() => import('./pages/reception.tsx').then((m) => ({ default: m.Reception })));
const MySchedule = lazy(() => import('./pages/schedule.tsx').then((m) => ({ default: m.MySchedule })));
const AdminAudit = lazy(() => import('./pages/admin-accounts.tsx').then((m) => ({ default: m.AdminAudit })));
const AdminOverview = lazy(() => import('./pages/admin-overview.tsx').then((m) => ({ default: m.AdminOverview })));
const Display = lazy(() => import('./pages/display.tsx').then((m) => ({ default: m.Display })));
const AdminSettings = lazy(() => import('./pages/admin-settings.tsx').then((m) => ({ default: m.AdminSettings })));

export function App() {
  const session = useSession();
  const { pathname } = useLocation();
  const arrived = useNavigationType();
  // A new page starts at the top. Going back keeps the place the browser remembers.
  useLayoutEffect(() => {
    if (arrived !== 'POP') window.scrollTo(0, 0);
  }, [pathname, arrived]);
  useLiveUpdates(session.isPending ? undefined : (session.data?.id ?? null));
  return (
    <>
      <ConnectionNotice />
      <Suspense
        fallback={
          <div className="mx-auto max-w-5xl px-4 py-10">
            <Loading />
          </div>
        }
      >
        <Routes>
          <Route path="display" element={<Display />} />
          <Route element={<PatientLayout extras={<NotificationBell />} />}>
            <Route index element={<Home />} />
            <Route path="login" element={<Login />} />
            <Route path="signup" element={<Signup />} />
            <Route path="reset" element={<ResetPassword />} />
            <Route path="doctors" element={<Doctors />} />
            <Route path="doctors/:id" element={<BookVisit />} />
            <Route
              path="visits"
              element={
                <RequireRole role="patient">
                  <Visits />
                </RequireRole>
              }
            />
            <Route
              path="check-in"
              element={
                <RequireRole role="patient">
                  <CheckIn />
                </RequireRole>
              }
            />
            <Route path="track/:token" element={<Track />} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route
            element={
              <RequireRole role="receptionist">
                <StaffLayout role="receptionist" />
              </RequireRole>
            }
          >
            <Route path="reception" element={<Reception />} />
          </Route>
          <Route
            element={
              <RequireRole role="doctor">
                <StaffLayout role="doctor" />
              </RequireRole>
            }
          >
            <Route path="consulting" element={<Consulting />} />
            <Route path="schedule" element={<MySchedule />} />
          </Route>
          <Route
            element={
              <RequireRole role="admin">
                <StaffLayout role="admin" />
              </RequireRole>
            }
          >
            <Route path="admin" element={<AdminOverview />} />
            <Route path="admin/doctors" element={<AdminDoctors />} />
            <Route path="admin/doctors/:id" element={<AdminDoctorSchedule />} />
            <Route path="admin/staff" element={<AdminStaff />} />
            <Route path="admin/settings" element={<AdminSettings />} />
            <Route path="admin/audit" element={<AdminAudit />} />
          </Route>
        </Routes>
      </Suspense>
      <Toasts />
    </>
  );
}
