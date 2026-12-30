import type { DisplayBoard } from '@queueless/shared';
import { useQuery } from '@tanstack/react-query';
import { Bell, BellOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { time } from '../lib/format.ts';
import { useNow } from '../lib/hooks.ts';
import { useConnected, useLiveInterval } from '../lib/live.ts';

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
      <main className="grid min-h-dvh place-items-center bg-brand-900 p-8 text-center text-2xl text-brand-100">
        {query.isError ? 'The board cannot be loaded right now. Trying again.' : 'Loading the board'}
      </main>
    );
  }
  const stale = !connected || query.isError;
  return (
    <main className="flex min-h-dvh flex-col gap-[2.5vmin] bg-brand-900 p-[max(1rem,3vmin)] text-white">
      <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2">
        <h1 className="text-[clamp(1.25rem,3.4vmin,3rem)] font-semibold">{board.clinicName}</h1>
        <div className="flex items-center gap-4">
          <button
            type="button"
            aria-pressed={audio !== null}
            onClick={toggleSound}
            className="flex min-h-11 items-center gap-2 rounded-control px-3 text-sm text-brand-100 hover:bg-white/10 focus-visible:outline-white"
          >
            {audio ? <Bell aria-hidden className="size-5" /> : <BellOff aria-hidden className="size-5" />}
            {audio ? 'Sound on' : 'Sound off'}
          </button>
          <p className="text-[clamp(1.25rem,3.4vmin,3rem)] font-semibold tabular-nums">
            {time(new Date(now).toISOString(), board.timezone)}
          </p>
        </div>
      </header>
      {stale && (
        <p role="status" className="rounded-control bg-amber-300 px-4 py-2 font-semibold text-ink">
          Live updates are paused. Please check with reception.
        </p>
      )}
      <div className="flex flex-1 flex-col gap-[2.5vmin] lg:flex-row">
        <ul className="flex flex-1 flex-col gap-[1.6vmin]">
          {board.doctors.map((d) => {
            const calling = d.current?.status === 'called';
            return (
              <li
                key={d.doctorId}
                className={`grid flex-1 grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 rounded-panel px-[max(1rem,2.6vmin)] py-3 transition-colors duration-500 sm:grid-cols-[1.3fr_1.4fr_1.5fr] ${calling ? 'bg-amber-300 text-ink' : 'bg-white/8'}`}
              >
                <div>
                  <p className="text-[clamp(1.1rem,3.2vmin,2.75rem)] font-semibold">{d.room}</p>
                  <p className={`text-[clamp(0.95rem,2.2vmin,1.75rem)] ${calling ? '' : 'text-brand-100'}`}>
                    {d.doctorName}
                  </p>
                </div>
                <div className="text-right sm:text-left">
                  <p
                    key={`${d.current?.token}${d.current?.status}`}
                    className={
                      !d.current
                        ? 'text-[clamp(1.1rem,3.2vmin,2.75rem)] text-brand-100'
                        : `token text-[clamp(2.25rem,9vmin,7.5rem)] leading-none ${calling ? 'origin-left animate-attention' : 'animate-rise'}`
                    }
                  >
                    {d.current?.token ?? 'No one called'}
                  </p>
                  {d.current && (
                    <p
                      className={`text-[clamp(0.95rem,2.2vmin,1.75rem)] ${calling ? 'font-semibold' : 'text-brand-100'}`}
                    >
                      {calling ? 'Please go in now' : 'With the doctor'}
                    </p>
                  )}
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <p className={`text-[clamp(0.95rem,2.2vmin,1.75rem)] ${calling ? '' : 'text-brand-100'}`}>
                    {d.next.length > 0 ? 'Next' : 'No one waiting'}
                  </p>
                  <p className="token flex flex-wrap gap-x-[2.4vmin] text-[clamp(1.1rem,3.4vmin,3rem)]">
                    {d.next.map((token) => (
                      <span key={token} className="animate-rise">
                        {token}
                      </span>
                    ))}
                    {d.waitingCount > d.next.length && <span>+{d.waitingCount - d.next.length}</span>}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
        {board.checkInQr && (
          <aside className="flex flex-col items-center justify-center gap-[2vmin] rounded-panel bg-white p-[max(1rem,3vmin)] text-center text-ink lg:w-[36vmin]">
            <h2 className="text-[clamp(1.25rem,3.2vmin,2.75rem)] leading-tight font-semibold">Booked? Check in here</h2>
            <img src={board.checkInQr} alt="QR code to check in" className="w-full max-w-72 lg:max-w-none" />
            <p className="text-[clamp(1rem,2.1vmin,1.75rem)] text-muted">
              Scan with your phone. No phone? Ask reception.
            </p>
          </aside>
        )}
      </div>
    </main>
  );
}
