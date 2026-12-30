import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { Login, ResetPassword, Signup } from './pages/auth.tsx';
import { BookVisit, Doctors } from './pages/doctors.tsx';
import { Home, NotFound } from './pages/home.tsx';
import { Visits } from './pages/visits.tsx';
import { Loading } from './ui/kit.tsx';
import { PatientLayout, RequireRole, StaffLayout } from './ui/layout.tsx';
import { Toasts } from './ui/toast.tsx';

const AdminStaff = lazy(() => import('./pages/admin-accounts.tsx').then((m) => ({ default: m.AdminStaff })));
const AdminDoctors = lazy(() => import('./pages/admin-doctors.tsx').then((m) => ({ default: m.AdminDoctors })));
const AdminDoctorSchedule = lazy(() =>
  import('./pages/admin-doctors.tsx').then((m) => ({ default: m.AdminDoctorSchedule })),
);
const MySchedule = lazy(() => import('./pages/schedule.tsx').then((m) => ({ default: m.MySchedule })));
const AdminAudit = lazy(() => import('./pages/admin-accounts.tsx').then((m) => ({ default: m.AdminAudit })));
const AdminSettings = lazy(() => import('./pages/admin-settings.tsx').then((m) => ({ default: m.AdminSettings })));

export function App() {
  return (
    <>
      <Suspense
        fallback={
          <div className="mx-auto max-w-5xl px-4 py-10">
            <Loading />
          </div>
        }
      >
        <Routes>
          <Route element={<PatientLayout />}>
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
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route
            element={
              <RequireRole role="doctor">
                <StaffLayout role="doctor" />
              </RequireRole>
            }
          >
            <Route path="schedule" element={<MySchedule />} />
          </Route>
          <Route
            element={
              <RequireRole role="admin">
                <StaffLayout role="admin" />
              </RequireRole>
            }
          >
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
