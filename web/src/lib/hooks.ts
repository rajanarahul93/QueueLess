import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Current time, refreshed on an interval, for "waiting 12 min" style labels. */
export function useNow(everyMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/**
 * Slides list items to their new places when the order changes, so staff can see who moved.
 * Children need a data-key attribute. Uses the browser's own animation API (the FLIP technique).
 */
export function useSlide<T extends HTMLElement>(order: string): RefObject<T | null> {
  const ref = useRef<T>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const origin = list.getBoundingClientRect().top;
    const next = new Map<string, number>();
    for (const child of Array.from(list.children) as HTMLElement[]) {
      const key = child.dataset.key;
      if (!key) continue;
      const top = child.getBoundingClientRect().top - origin;
      next.set(key, top);
      if (still || tops.current.size === 0) continue;
      const before = tops.current.get(key);
      const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
      if (before === undefined) {
        child.animate([{ opacity: 0, transform: 'translateY(-8px)' }, {}], { duration: 380, easing });
      } else if (Math.abs(before - top) > 1) {
        child.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], {
          duration: 480,
          easing,
        });
      }
    }
    tops.current = next;
  }, [order]);
  return ref;
}
