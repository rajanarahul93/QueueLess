import { CloudOff } from 'lucide-react';
import { useConnected } from '../lib/live.ts';

/** Tells the user that what they see may be old, without hiding it. */
export function ConnectionNotice() {
  const connected = useConnected();
  return (
    <div role="status" className="sticky top-0 z-40">
      {!connected && (
        <p className="flex items-center justify-center gap-2 bg-amber-50 px-4 py-2 text-center text-sm font-medium text-amber-800">
          <CloudOff aria-hidden className="size-4 shrink-0" />
          Live updates are paused. Reconnecting, and showing the last known queue.
        </p>
      )}
    </div>
  );
}
