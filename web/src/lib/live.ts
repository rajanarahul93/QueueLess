import type { DoctorQueue, LiveEvent } from '@queueless/shared';
import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';

// The server speaks at least every 25 seconds, so a minute of silence means the connection is dead.
const SILENCE_MS = 60_000;

let connected = true;
const listeners = new Set<() => void>();
function setConnected(next: boolean): void {
  if (next === connected) return;
  connected = next;
  listeners.forEach((l) => l());
}
export const useConnected = (): boolean =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => connected,
  );

/** Live queries also poll, gently while connected (estimates drift with time) and faster while not. */
export const useLiveInterval = (): number => (useConnected() ? 30_000 : 10_000);

function staleKeys(event: LiveEvent): QueryKey[] {
  switch (event.type) {
    case 'queue':
      return [['queues'], ['own-queue'], ['tracking'], ['visits'], ['display']];
    case 'appointments':
      return [
        ['queues'],
        ['own-queue'],
        ['tracking'],
        ['visits'],
        ['needs-reschedule'],
        ['doctors'],
        ['slots', event.doctorId],
      ];
    case 'settings':
      return [['clinic'], ['display']];
    case 'notifications':
      return [['notifications']];
    default:
      return [];
  }
}

function apply(client: QueryClient, event: LiveEvent): void {
  if (event.type === 'resync') return void client.invalidateQueries();
  if (event.type === 'queue') {
    // Skip the echo of a change this screen has already loaded.
    const own = client.getQueryData<DoctorQueue>(['own-queue']);
    if (own?.doctor.id === event.doctorId && own.version >= event.version) return;
  }
  for (const queryKey of staleKeys(event)) void client.invalidateQueries({ queryKey });
}

/**
 * Keeps one WebSocket open. Messages only say what changed, and data is reloaded over HTTP. After any
 * reconnection everything on screen is reloaded, so missed messages cannot leave a stale queue.
 */
export function useLiveUpdates(userId: string | null | undefined): void {
  const client = useQueryClient();
  useEffect(() => {
    if (userId === undefined) return;
    let socket: WebSocket | null = null;
    let stopped = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let dropped = false;

    const connect = () => {
      clearTimeout(retry);
      const url = new URL('/api/live', window.location.href);
      url.protocol = url.protocol.replace('http', 'ws');
      const current = new WebSocket(url);
      socket = current;
      const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(() => current.close(), SILENCE_MS);
      };
      heard();
      current.onmessage = (message) => {
        heard();
        const event = JSON.parse(String(message.data)) as LiveEvent;
        if (event.type === 'hello') {
          attempt = 0;
          setConnected(true);
          if (dropped) void client.invalidateQueries();
          dropped = false;
          return;
        }
        // A short random delay stops every phone in the waiting room reloading in the same instant.
        setTimeout(() => apply(client, event), Math.random() * 200);
      };
      current.onclose = () => {
        clearTimeout(silence);
        if (stopped || socket !== current) return;
        dropped = true;
        // One quick reconnect is normal during a deploy. Only show the notice if it fails.
        if (attempt > 0) setConnected(false);
        const delay = Math.min(15_000, 500 * 2 ** attempt++) * (0.5 + Math.random() / 2);
        retry = setTimeout(connect, delay);
      };
    };
    const wentOnline = () => {
      attempt = 0;
      if (socket?.readyState !== WebSocket.OPEN) {
        socket?.close();
        connect();
      }
    };
    const wentOffline = () => {
      setConnected(false);
      socket?.close();
    };
    connect();
    window.addEventListener('online', wentOnline);
    window.addEventListener('offline', wentOffline);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(silence);
      window.removeEventListener('online', wentOnline);
      window.removeEventListener('offline', wentOffline);
      socket?.close();
    };
  }, [client, userId]);
}
