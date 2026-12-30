import { useSession, useClinic, HOME } from '../lib/session.ts';
import { LinkButton } from '../ui/kit.tsx';

export function Home() {
  const { data: user } = useSession();
  const clinic = useClinic();
  return (
    <section className="py-6 sm:py-12">
      <h1 className="max-w-2xl text-4xl leading-[1.08] font-semibold sm:text-6xl">
        Know when to walk in, not how long to sit.
      </h1>
      <p className="mt-5 max-w-xl text-lg text-muted">
        Book a visit at {clinic.data?.name ?? 'the clinic'}, check in when you arrive and follow your place in the queue
        from your phone.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        {user ? (
          <LinkButton to={HOME[user.role]}>Open my page</LinkButton>
        ) : (
          <LinkButton to="/signup">Create an account</LinkButton>
        )}
        <LinkButton to="/doctors" variant="secondary">
          See doctors and times
        </LinkButton>
      </div>
    </section>
  );
}

export function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-semibold">We could not find that page</h1>
      <p className="mt-2 text-muted">The link may be old or mistyped.</p>
      <LinkButton to="/" className="mt-6">
        Go to the home page
      </LinkButton>
    </div>
  );
}
