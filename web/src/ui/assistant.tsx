import type { ChatReply } from '@queueless/shared';
import { useQueryClient } from '@tanstack/react-query';
import { MessageCircle, SendHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { useSubmit } from '../lib/submit.ts';

interface Line {
  id: number;
  from: 'patient' | 'assistant';
  text: string;
  tone: ChatReply['tone'];
}
type QuickReply = ChatReply['quickReplies'][number];

const TONES: Record<ChatReply['tone'], string> = {
  normal: 'bg-sunken',
  success: 'bg-good-50 text-good-700',
  error: 'bg-amber-50 text-amber-800',
  urgent: 'bg-danger-600 font-semibold text-white',
};
const WELCOME: Line = {
  id: 0,
  from: 'assistant',
  tone: 'normal',
  text: 'Hello. Ask me about visits, waiting times, doctors or the clinic. I am an automated assistant and cannot give medical advice.',
};
const START: QuickReply[] = ['Book a visit', 'Which doctors are available?', 'Opening hours'].map((text) => ({
  label: text,
  text,
}));

/** The chat button and its panel. The conversation lives only in this page and is gone after a reload. */
export function Assistant({ raised }: { raised: boolean }) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([WELCOME]);
  const [choices, setChoices] = useState<QuickReply[]>(START);
  const [draft, setDraft] = useState('');
  const session = useRef<string | null>(null);
  const nextId = useRef(1);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const client = useQueryClient();

  const add = (from: Line['from'], texts: string[], tone: Line['tone'] = 'normal') =>
    setLines((old) => [...old, ...texts.map((text) => ({ id: nextId.current++, from, text, tone }))]);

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
  const close = () => setOpen(false);

  // The button is hidden while the panel is open, so it can only take focus back after the panel has closed.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) input.current?.focus();
    else if (wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [lines, choices, open, send.isPending]);

  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-expanded={open}
        aria-label="Clinic assistant"
        onClick={() => setOpen(true)}
        className={`fixed right-4 z-30 grid size-14 place-items-center rounded-full bg-brand-600 text-white shadow-lg hover:bg-brand-700 lg:right-6 lg:bottom-6 ${raised ? 'bottom-20' : 'bottom-4'} ${open ? 'invisible' : ''}`}
      >
        <MessageCircle aria-hidden className="size-6" />
      </button>
      {open && (
        <section
          role="dialog"
          aria-label="Clinic assistant"
          onKeyDown={(e) => e.key === 'Escape' && close()}
          className="fixed inset-x-0 bottom-0 z-40 flex h-[min(38rem,85dvh)] animate-rise flex-col rounded-t-panel border border-line bg-surface shadow-xl sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-96 sm:rounded-panel"
        >
          <div className="flex items-center justify-between border-b border-line py-2 pr-2 pl-4">
            <h2 className="font-semibold">Clinic assistant</h2>
            <button
              type="button"
              aria-label="Close assistant"
              onClick={close}
              className="grid size-11 place-items-center rounded-control hover:bg-sunken"
            >
              <X aria-hidden className="size-5" />
            </button>
          </div>
          <div
            ref={log}
            role="log"
            aria-label="Conversation"
            tabIndex={0}
            className="flex flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-4"
          >
            {lines.map((line) => (
              <p
                key={line.id}
                className={`max-w-[85%] animate-rise rounded-2xl px-3.5 py-2 break-words ${line.from === 'patient' ? 'self-end bg-brand-600 text-white' : `self-start ${TONES[line.tone]}`}`}
              >
                <span className="sr-only">{line.from === 'patient' ? 'You: ' : 'Assistant: '}</span>
                {line.text}
              </p>
            ))}
            {send.isPending ? (
              <p className="self-start px-1 text-sm text-muted">Checking…</p>
            ) : (
              <div className="mt-1 flex flex-wrap gap-2">
                {choices.map((c) => (
                  <button
                    key={c.text}
                    type="button"
                    onClick={() => submit(c.text)}
                    className="min-h-11 rounded-full border border-brand-600 px-4 text-sm font-medium text-brand-700 hover:bg-brand-50"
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
              className="grid size-11 shrink-0 place-items-center rounded-control bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50"
            >
              <SendHorizontal aria-hidden className="size-5" />
            </button>
          </form>
        </section>
      )}
    </>
  );
}
