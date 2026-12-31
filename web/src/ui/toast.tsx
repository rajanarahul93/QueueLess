import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';

type Tone = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  tone: Tone;
  text: string;
}
let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const set = (next: Toast[]) => {
  toasts = next;
  listeners.forEach((l) => l());
};
const dismiss = (id: number) => set(toasts.filter((t) => t.id !== id));

export function toast(text: string, tone: Tone = 'success'): void {
  const id = nextId++;
  set([...toasts.slice(-2), { id, tone, text }]);
  setTimeout(() => dismiss(id), tone === 'error' ? 9000 : 5000);
}

const ICON = { success: CheckCircle2, error: TriangleAlert, info: Info };

export function Toasts() {
  const items = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
  );
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 top-18 z-50 flex flex-col items-center gap-2 lg:top-auto lg:bottom-6"
    >
      {items.map(({ id, tone, text }) => {
        const Icon = ICON[tone];
        return (
          <div
            key={id}
            className={`animate-rise pointer-events-auto flex max-w-md items-start gap-3 on-colour rounded-control px-4 py-3 font-medium text-white shadow-float ${tone === 'error' ? 'bg-danger-700' : 'bg-ink'}`}
          >
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{text}</span>
            <button type="button" aria-label="Dismiss message" onClick={() => dismiss(id)} className="-m-2 p-2">
              <X aria-hidden className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
