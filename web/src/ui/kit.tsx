import { CloudOff, LoaderCircle, Lock, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Link, type LinkProps } from 'react-router';
import { ApiError } from '../lib/api.ts';

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'inverse';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-ink text-white hover:bg-ink-soft',
  secondary: 'bg-surface text-ink ring-2 ring-inset ring-ink hover:bg-sunken',
  quiet: 'text-ink hover:bg-sunken',
  danger: 'bg-danger-600 text-white hover:bg-danger-700',
  /** On a doctor's colour. */
  inverse: 'bg-white text-ink hover:bg-white/90',
};
const buttonClass = (variant: Variant, small: boolean, extra = '') =>
  `inline-flex items-center justify-center gap-2 rounded-full font-bold whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55 ${small ? 'min-h-10 px-4 text-sm' : 'min-h-12 px-5'} ${VARIANT[variant]} ${extra}`;

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  small?: boolean;
  busy?: boolean;
  icon?: LucideIcon;
}
/** `busy` disables the button and keeps its width, which stops double submissions and layout shift. */
export function Button({
  variant = 'primary',
  small = false,
  busy = false,
  icon: Icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={buttonClass(variant, small, className)}
    >
      {busy ? (
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
      ) : (
        Icon && <Icon aria-hidden className="size-4" />
      )}
      {children}
    </button>
  );
}
export function LinkButton({
  variant = 'primary',
  small = false,
  className,
  ...rest
}: LinkProps & { variant?: Variant; small?: boolean; className?: string }) {
  return <Link {...rest} className={buttonClass(variant, small, className)} />;
}

const CONTROL =
  'w-full min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink placeholder:text-muted aria-invalid:border-danger-600 disabled:bg-sunken';

/** Finds the server's message for one form field. */
export const fieldError = (error: unknown, field: string): string | undefined =>
  error instanceof ApiError && Array.isArray(error.details)
    ? (error.details as { field: string; message: string }[]).find((d) => d.field === field)?.message
    : undefined;

interface FieldShell {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}
function Shell({ label, hint, error, id, children }: FieldShell & { id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-bold">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-note`} className="text-sm font-medium text-danger-600">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-note`} className="text-sm text-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}
export function Input({
  label,
  hint,
  error,
  className = '',
  ...rest
}: FieldShell & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <Shell {...{ label, hint, error, id }}>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        className={`${CONTROL} ${className}`}
        {...rest}
      />
    </Shell>
  );
}
export function Textarea({ label, hint, error, ...rest }: FieldShell & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <Shell {...{ label, hint, error, id }}>
      <textarea
        id={id}
        rows={3}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        className={`${CONTROL} py-2`}
        {...rest}
      />
    </Shell>
  );
}
export function Select({
  label,
  hint,
  error,
  children,
  ...rest
}: FieldShell & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <Shell {...{ label, hint, error, id }}>
      <select id={id} aria-describedby={error || hint ? `${id}-note` : undefined} className={CONTROL} {...rest}>
        {children}
      </select>
    </Shell>
  );
}

export function Panel({
  title,
  action,
  children,
  className = '',
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`min-w-0 border-t-3 border-ink pt-4 ${className}`}>
      {title && (
        <header className="mb-3 flex min-h-10 flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl">{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageTitle({ title, intro, action }: { title: string; intro?: ReactNode; action?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · QueueLess`;
  }, [title]);
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-title">{title}</h1>
        {intro && <p className="mt-1 max-w-prose text-muted">{intro}</p>}
      </div>
      {action}
    </header>
  );
}

type BadgeTone = 'neutral' | 'brand' | 'amber' | 'danger' | 'good';
const BADGE: Record<BadgeTone, string> = {
  neutral: 'bg-sunken text-ink',
  brand: 'bg-ink text-white',
  amber: 'bg-amber-50 text-amber-800',
  danger: 'bg-danger-50 text-danger-700',
  good: 'bg-good-50 text-good-700',
};
export const Badge = ({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) => (
  <span
    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-sm font-bold whitespace-nowrap ${BADGE[tone]}`}
  >
    {children}
  </span>
);

export const Skeleton = ({ className = 'h-16' }: { className?: string }) => (
  <div aria-hidden className={`animate-pulse rounded-control bg-sunken ${className}`} />
);
export const Loading = ({ rows = 3 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="flex flex-col gap-3">
    {Array.from({ length: rows }, (_, i) => (
      <Skeleton key={i} />
    ))}
  </div>
);

/** Nothing here, and nothing wrong: an empty stop on the line, and what happens next. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex gap-4 py-4">
      <span aria-hidden className="mt-0.5 size-5 shrink-0 rounded-full border-4 border-line-strong" />
      <div>
        <p className="font-bold">{title}</p>
        {children && <p className="mt-0.5 max-w-prose text-muted">{children}</p>}
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}

/** Something stopped. Offline is amber because nothing is lost, a refusal is neutral, a failure is red. */
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const status = error instanceof ApiError ? error.status : undefined;
  const refused = status === 401 || status === 403;
  const Icon = status === 0 ? CloudOff : refused ? Lock : TriangleAlert;
  const tone =
    status === 0
      ? 'border-amber-300 bg-amber-50 text-amber-800'
      : refused
        ? 'border-line-strong bg-sunken'
        : 'border-danger-600 bg-danger-50 text-danger-700';
  return (
    <div role="alert" className={`flex gap-3 rounded-r-control border-l-4 px-4 py-4 ${tone}`}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div>
        <p className="max-w-prose font-bold">{error instanceof Error ? error.message : 'Something went wrong.'}</p>
        {retry && (
          <Button variant="secondary" small className="mt-3" onClick={retry}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="rounded-r-control border-l-4 border-danger-600 bg-danger-50 px-3 py-2.5 font-bold text-danger-700"
    >
      {error instanceof Error ? error.message : 'Something went wrong.'}
    </p>
  );
}

/**
 * Uses the native dialog, which traps focus, closes on Escape and restores focus.
 * Focus starts on the element marked data-autofocus (the safe choice in a confirmation), else the first field,
 * else the dialog itself. Never on Close, where typing would be lost and Enter would dismiss it.
 */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // A layout effect, because its clean-up runs while the dialog is still in the page. Closing it any later would lose
  // the focus instead of giving it back.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      const start =
        dialog.querySelector<HTMLElement>('[data-autofocus]') ??
        dialog.querySelector<HTMLElement>('input:enabled, select:enabled, textarea:enabled') ??
        dialog;
      start.focus();
    }
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-panel bg-surface p-5 text-ink shadow-float outline-none sm:p-6 open:animate-rise"
    >
      <header className="mb-4 flex items-start justify-between gap-4">
        <h2 id={id} className="text-2xl">
          {title}
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="-m-2 grid size-11 shrink-0 place-items-center rounded-full hover:bg-sunken"
        >
          <X aria-hidden className="size-5" />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export const formValues = (form: HTMLFormElement): Record<string, string> =>
  Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, String(value)]));
