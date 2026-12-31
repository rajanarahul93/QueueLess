import type { ChatReply } from '@queueless/shared';
import { useQueryClient } from '@tanstack/react-query';
import { SendHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { useSubmit } from '../lib/submit.ts';

interface Line {
  id: number;
  from: 'patient' | 'assistant';
  text: string;
  tone: ChatReply['tone'];
  /** Its place in the reply, so a long answer arrives one bubble after another. */
  part: number;
}
type QuickReply = ChatReply['quickReplies'][number];

const TONES: Record<ChatReply['tone'], string> = {
  normal: 'bg-sunken',
  success: 'bg-good-50 text-good-700',
  error: 'bg-amber-50 text-amber-800',
  urgent: 'bg-danger-600 font-bold text-white',
};
const WELCOME: Line = {
  id: 0,
  from: 'assistant',
  tone: 'normal',
  part: 0,
  text: 'Hello. Ask me about visits, waiting times, doctors or the clinic. I am an automated assistant and cannot give medical advice.',
};
const START: QuickReply[] = ['Book a visit', 'Which doctors are available?', 'Opening hours'].map((text) => ({
  label: text,
  text,
}));

/** The chat panel, opened from the header or tab bar. The conversation is gone after a reload. */
export function Assistant({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [lines, setLines] = useState<Line[]>([WELCOME]);
  const [choices, setChoices] = useState<QuickReply[]>(START);
  const [draft, setDraft] = useState('');
  const session = useRef<string | null>(null);
  const nextId = useRef(1);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const client = useQueryClient();

  const add = (from: Line['from'], texts: string[], tone: Line['tone'] = 'normal') =>
    setLines((old) => [...old, ...texts.map((text, part) => ({ id: nextId.current++, from, text, tone, part }))]);

  const send = useSubmit({
    mutationFn: (text: string, attempt) =>
      api.post<ChatReply>('/api/chat', { sessionId: session.current, text }, attempt),
    onMutate: (text) => {
      add('patient', [text]);
      setDraft('');
    },
    onSuccess: (reply) => {
      session.current = reply.sessionId;
      add('assistant', reply.messages, reply.tone);
      setChoices(reply.quickReplies);
      if (reply.changed) void client.invalidateQueries();
    },
    onError: (error, text) => {
      add(
        'assistant',
        [error instanceof ApiError ? error.message : 'Something went wrong. Please try again.'],
        'error',
      );
      setDraft(text);
    },
  });
  const submit = (text: string) => {
    if (!text.trim() || send.isPending) return;
    send.mutate(text.trim());
    input.current?.focus();
  };

  // Whichever button opened the panel gets the focus back.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      opener.current = document.activeElement;
      input.current?.focus();
    } else if (!open && wasOpen.current && opener.current instanceof HTMLElement) opener.current.focus();
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [lines, choices, open, send.isPending]);

  if (!open) return null;
  return (
    <section
      role="dialog"
      aria-label="Clinic assistant"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="fixed inset-x-0 bottom-0 z-40 flex h-[min(38rem,85dvh)] animate-rise flex-col rounded-t-panel border border-line bg-surface shadow-float sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-96 sm:rounded-panel"
    >
      <div className="flex items-center justify-between border-b border-line py-2 pr-2 pl-4">
        <h2 className="text-lg">Clinic assistant</h2>
        <button
          type="button"
          aria-label="Close assistant"
          onClick={onClose}
          className="grid size-11 place-items-center rounded-full hover:bg-sunken"
        >
          <X aria-hidden className="size-5" />
        </button>
      </div>
      <div
        ref={log}
        role="log"
        aria-label="Conversation"
        tabIndex={0}
        className="flex flex-1 flex-col gap-1 overflow-y-auto overscroll-contain p-4"
      >
        {lines.map((line, i) => {
          // Bubbles from one speaker sit together, and each new reply starts further down.
          const starts = i > 0 && lines[i - 1]!.from !== line.from;
          return (
            <p
              key={line.id}
              style={{ animationDelay: `${Math.min(line.part, 5) * 90}ms` }}
              className={`max-w-[85%] animate-rise rounded-2xl px-3.5 py-2 break-words ${starts ? 'mt-3' : ''} ${line.from === 'patient' ? 'self-end rounded-br-sm bg-ink text-white' : `self-start rounded-bl-sm ${TONES[line.tone]}`}`}
            >
              <span className="sr-only">{line.from === 'patient' ? 'You: ' : 'Assistant: '}</span>
              {line.text}
            </p>
          );
        })}
        {send.isPending ? (
          <p className="mt-3 flex gap-1 self-start rounded-2xl rounded-bl-sm bg-sunken px-4 py-3.5">
            <span className="sr-only">The assistant is typing</span>
            {[0, 1, 2].map((dot) => (
              <span
                key={dot}
                aria-hidden
                style={{ animationDelay: `${dot * 140}ms` }}
                className="size-2 animate-typing rounded-full bg-muted"
              />
            ))}
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {choices.map((c) => (
              <button
                key={c.text}
                type="button"
                onClick={() => submit(c.text)}
                className="min-h-11 animate-rise rounded-full px-4 text-sm font-bold ring-2 ring-ink ring-inset hover:bg-sunken"
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <form
        className="flex gap-2 border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
      >
        <input
          ref={input}
          aria-label="Message"
          placeholder="Type a message"
          autoComplete="off"
          maxLength={300}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-3"
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={!draft.trim() || send.isPending}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-ink text-white hover:bg-ink-soft disabled:opacity-50"
        >
          <SendHorizontal aria-hidden className="size-5" />
        </button>
      </form>
    </section>
  );
}
