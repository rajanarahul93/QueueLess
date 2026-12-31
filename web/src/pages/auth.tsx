import { DEMO_PASSWORD, type User } from '@queueless/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { api } from '../lib/api.ts';
import { HOME, useClinic, useSession } from '../lib/session.ts';
import { useSubmit } from '../lib/submit.ts';
import { Button, fieldError, FormError, formValues, Input, LinkButton, PageTitle } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

function AuthCard({
  title,
  intro,
  children,
  footer,
}: {
  title: string;
  intro: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-md sm:py-4">
      <PageTitle title={title} intro={intro} />
      <div className="border-t-3 border-ink pt-6">{children}</div>
      {footer && <p className="mt-6 text-muted">{footer}</p>}
    </div>
  );
}

function useAuthForm(url: string) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const mutation = useSubmit({
    mutationFn: (values: Record<string, string>, attempt) => api.post<User>(url, values, attempt),
    onSuccess: (user) => {
      // Update the user in place: the header and live connection are watching this entry. Clearing the whole
      // cache would detach them, and they would go on showing a guest.
      client.setQueryData(['me'], user);
      client.removeQueries({ type: 'inactive' });
      navigate(from ?? HOME[user.role], { replace: true });
    },
  });
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    mutation.mutate(formValues(event.currentTarget));
  };
  return { mutation, onSubmit, state: location.state as unknown };
}

const linkClass = 'font-bold text-ink underline underline-offset-4';

const DEMO_LOGINS = [
  ['Patient', 'patient@demo.test'],
  ['Reception', 'reception@demo.test'],
  ['Doctor', 'doctor@demo.test'],
  ['Admin', 'admin@demo.test'],
] as const;

export function Login() {
  const session = useSession();
  const clinic = useClinic();
  const { mutation, onSubmit, state } = useAuthForm('/api/auth/login');
  if (session.data && !mutation.isPending && !mutation.isSuccess)
    return <Navigate to={HOME[session.data.role]} replace />;
  return (
    <AuthCard
      title="Log in"
      intro="Patients and clinic staff use the same page."
      footer={
        <>
          New patient?{' '}
          <Link to="/signup" state={state} className={linkClass}>
            Create an account
          </Link>
        </>
      }
    >
      {clinic.data?.publicDemo && (
        <section aria-labelledby="demo-logins" className="mb-8">
          <h2 id="demo-logins" className="mb-3 font-bold">
            Try the demo as
          </h2>
          <div className="grid grid-cols-2 gap-3">
            {DEMO_LOGINS.map(([label, email]) => (
              <Button
                key={email}
                variant="secondary"
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ email, password: DEMO_PASSWORD })}
              >
                {label}
              </Button>
            ))}
          </div>
        </section>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <FormError error={mutation.error} />
        <Input label="Email" name="email" type="email" autoComplete="username" required />
        <Input label="Password" name="password" type="password" autoComplete="current-password" required />
        <Button type="submit" busy={mutation.isPending}>
          Log in
        </Button>
        <p className="text-sm text-muted">Forgotten your password? Ask reception for a reset link.</p>
      </form>
    </AuthCard>
  );
}

export function Signup() {
  const { mutation, onSubmit, state } = useAuthForm('/api/auth/signup');
  return (
    <AuthCard
      title="Create your account"
      intro="Book visits, check in and follow your place in the queue."
      footer={
        <>
          Already registered?{' '}
          <Link to="/login" state={state} className={linkClass}>
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <FormError error={mutation.error} />
        <Input
          label="Full name"
          name="fullName"
          autoComplete="name"
          required
          minLength={2}
          error={fieldError(mutation.error, 'fullName')}
        />
        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          error={fieldError(mutation.error, 'email')}
        />
        <Input
          label="Phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          required
          placeholder="+91 98765 43210"
          error={fieldError(mutation.error, 'phone')}
        />
        <Input
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          hint="At least 10 characters"
          error={fieldError(mutation.error, 'password')}
        />
        <Button type="submit" busy={mutation.isPending}>
          Create account
        </Button>
      </form>
    </AuthCard>
  );
}

export function ResetPassword() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [token] = useState(() => window.location.hash.slice(1));
  const mutation = useSubmit({
    mutationFn: (password: string, attempt) => api.post('/api/auth/reset', { token, password }, attempt),
    onSuccess: async () => {
      // The server ends that person's sessions, which may include the one in this browser.
      await client.invalidateQueries({ queryKey: ['me'] });
      toast('Password saved. You can log in now.');
      navigate('/login', { replace: true });
    },
  });
  if (!token) {
    return (
      <AuthCard title="Link incomplete" intro="Open the full link you were given, or ask the clinic for a new one.">
        <LinkButton to="/login">Back to log in</LinkButton>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a password" intro="This link works once and expires after 24 hours.">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate(formValues(event.currentTarget).password ?? '');
        }}
      >
        <FormError error={mutation.error} />
        <Input
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          hint="At least 10 characters"
        />
        <Button type="submit" busy={mutation.isPending}>
          Save password
        </Button>
      </form>
    </AuthCard>
  );
}
