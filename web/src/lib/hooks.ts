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
 * Slides items to their new places when the order changes, so people can see who moved.
 * Works for any element inside with a data-key. Uses the browser's own animation API (the FLIP technique).
 */
export function useSlide<T extends HTMLElement>(order: string): RefObject<T | null> {
  const ref = useRef<T>(null);
  const places = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const origin = list.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();
    for (const item of list.querySelectorAll<HTMLElement>('[data-key]')) {
      const box = item.getBoundingClientRect();
      const at = { x: box.left - origin.left, y: box.top - origin.top };
      next.set(item.dataset.key!, at);
      if (still || places.current.size === 0) continue;
      const before = places.current.get(item.dataset.key!);
      const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
      if (!before) {
        item.animate([{ opacity: 0 }, {}], { duration: 380, easing });
      } else if (Math.abs(before.x - at.x) + Math.abs(before.y - at.y) > 1) {
        const from = `translate(${before.x - at.x}px, ${before.y - at.y}px)`;
        item.animate([{ transform: from }, { transform: 'none' }], { duration: 620, easing });
      }
    }
    places.current = next;
  }, [order]);
  return ref;
}
