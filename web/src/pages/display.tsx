import type { DisplayBoard } from '@queueless/shared';
import { useQuery } from '@tanstack/react-query';
import { Bell, BellOff } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api } from '../lib/api.ts';
import { time } from '../lib/format.ts';
import { useDoctors } from '../lib/doctors.ts';
import { useNow } from '../lib/hooks.ts';
import { useConnected, useLiveInterval } from '../lib/live.ts';
import { prefixOf, routeOf } from '../lib/route.ts';
import { RouteBadge } from '../ui/line.tsx';

/** Two soft notes made by the browser, so there is no sound file to load. */
function chime(audio: AudioContext): void {
  [660, 880].forEach((frequency, i) => {
    const at = audio.currentTime + i * 0.22;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.25, at + 0.03);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.7);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.75);
  });
}

/** The waiting-room screen. Tokens only: names must never appear here. */
export function Display() {
  const key = window.location.hash.slice(1);
  const interval = useLiveInterval();
  const connected = useConnected();
  const now = useNow(1000);
  const query = useQuery({
    queryKey: ['display', key],
    queryFn: () => api.get<DisplayBoard>('/api/display', key ? { 'X-Display-Key': key } : undefined),
    refetchInterval: interval,
    refetchIntervalInBackground: true,
  });
  const board = query.data;
  const cards = useDoctors().data;

  // Browsers only allow sound after someone has pressed a button.
  const [audio, setAudio] = useState<AudioContext | null>(null);
  const called = useRef<Set<string> | null>(null);
  useEffect(() => {
    document.title = 'Waiting room · QueueLess';
  }, []);
  useEffect(() => {
    if (!board) return;
    const tokens = new Set(board.doctors.flatMap((d) => (d.current?.status === 'called' ? [d.current.token] : [])));
    if (audio && called.current && [...tokens].some((t) => !called.current!.has(t))) chime(audio);
    called.current = tokens;
  }, [board, audio]);
  const toggleSound = () => {
    if (audio) {
      void audio.close();
      setAudio(null);
      return;
    }
    const next = new AudioContext();
    chime(next);
    setAudio(next);
  };

  if (!board) {
    return (
      <main className="grid min-h-dvh place-items-center p-8 text-center text-2xl">
        {query.isError ? 'The board cannot be loaded right now. Trying again.' : 'Loading the board'}
      </main>
    );
  }
  const stale = !connected || query.isError;
  // Sizes follow the shorter side of the screen and the number of rooms. With five rooms, the smallest text a patient
  // needs has capitals about 12 mm high on a 43 inch screen, which is readable from 5 metres.
  const unit = `min(1vmin, ${(4.6 / Math.max(5, board.doctors.length)).toFixed(2)}vmax)`;
  return (
    <main
      style={{ '--u': unit } as CSSProperties}
      className="flex min-h-dvh flex-col lg:h-dvh landscape:overflow-hidden"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-8 border-b-4 border-ink px-[calc(var(--u)*3)] py-[calc(var(--u)*1.6)]">
        <h1 className="text-[length:max(1.25rem,calc(var(--u)*4))]">{board.clinicName}</h1>
        <div className="flex items-center gap-4">
          <button
            type="button"
            aria-pressed={audio !== null}
            onClick={toggleSound}
            className="flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-bold hover:bg-sunken"
          >
            {audio ? <Bell aria-hidden className="size-5" /> : <BellOff aria-hidden className="size-5" />}
            {audio ? 'Sound on' : 'Sound off'}
          </button>
          <p className="text-[length:max(1.25rem,calc(var(--u)*4))] font-extrabold tabular-nums">
            {time(new Date(now).toISOString(), board.timezone)}
          </p>
        </div>
      </header>
      {stale && (
        <p
          role="status"
          className="bg-amber-50 px-[calc(var(--u)*3)] py-3 text-[length:max(1rem,calc(var(--u)*3))] font-bold text-amber-800"
        >
          Live updates are paused. Please check with reception.
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col landscape:flex-row">
        <ul className="flex min-h-0 flex-1 flex-col">
          {board.doctors.map((d) => {
            const calling = d.current?.status === 'called';
            const token = d.current?.token ?? d.next[0];
            const prefix = cards?.find((c) => c.id === d.doctorId)?.tokenPrefix ?? (token ? prefixOf(token) : '');
            const idle = !d.current && d.waitingCount === 0;
            return (
              <li
                key={d.doctorId}
                data-route={routeOf(prefix || 'A')}
                className={`relative grid min-h-0 grid-cols-[1fr_auto] items-center gap-x-[calc(var(--u)*3)] gap-y-2 border-b border-line px-[calc(var(--u)*3)] py-3 sm:grid-cols-[1.1fr_0.95fr_1.35fr] ${idle ? 'flex-1' : 'flex-2'} ${calling ? 'text-white' : ''}`}
              >
                {/* The doctor's colour runs across the whole row when someone is called. */}
                {calling && (
                  <span key={token} aria-hidden className="absolute inset-0 -z-1 origin-left animate-draw bg-route" />
                )}
                <div className="flex min-w-0 items-center gap-[calc(var(--u)*2)]">
                  <RouteBadge
                    prefix={prefix}
                    className={`size-[max(2.25rem,calc(var(--u)*7))] text-[length:max(1.1rem,calc(var(--u)*4))] ${calling ? 'ring-3 ring-white' : ''}`}
                  />
                  <div className="min-w-0">
                    <p className="text-[length:max(1.25rem,calc(var(--u)*4.6))]/tight font-extrabold tracking-tight">
                      {d.room}
                    </p>
                    <p className="text-[length:max(1rem,calc(var(--u)*3))]/tight">{d.doctorName}</p>
                  </div>
                </div>
                <div className="text-right sm:text-left">
                  {d.current ? (
                    <>
                      <p
                        key={d.current.token + d.current.status}
                        className="token animate-rise text-[length:max(2.5rem,calc(var(--u)*11))] leading-none"
                      >
                        {d.current.token}
                      </p>
                      <p className="text-[length:max(1rem,calc(var(--u)*3.2))]/tight font-bold">
                        {calling ? 'Please go in now' : 'With the doctor'}
                      </p>
                    </>
                  ) : (
                    <p className="text-[length:max(1rem,calc(var(--u)*3.2))] font-bold">
                      {idle ? 'No one waiting' : 'Calling soon'}
                    </p>
                  )}
                </div>
                {!idle && (
                  <div className="col-span-2 sm:col-span-1">
                    <p className="text-[length:max(1rem,calc(var(--u)*3))]/tight">
                      {d.next.length > 0 ? 'Next' : 'No one waiting'}
                    </p>
                    <p className="token flex flex-wrap gap-x-[calc(var(--u)*2)] text-[length:max(1.25rem,calc(var(--u)*4))]/tight">
                      {d.next.slice(0, 3).map((next) => (
                        <span key={next} className="animate-rise">
                          {next}
                        </span>
                      ))}
                      {d.waitingCount > 3 && <span>+{d.waitingCount - 3}</span>}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {board.checkInQr && (
          <aside className="flex items-center justify-center gap-[calc(var(--u)*3)] bg-sunken p-[calc(var(--u)*3)] landscape:w-[34vmin] landscape:flex-col">
            <img src={board.checkInQr} alt="QR code to check in" className="w-[26vmin] landscape:w-full" />
            <div>
              <h2 className="text-[length:max(1.25rem,calc(var(--u)*4.2))]/tight">Booked? Scan to check in</h2>
              <p className="mt-1 text-[length:max(1rem,calc(var(--u)*3))]/tight">No phone? Ask reception.</p>
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
