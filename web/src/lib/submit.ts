import { useMutation, type UseMutationOptions } from '@tanstack/react-query';
import { useRef } from 'react';
import type { Attempt } from './api.ts';

type Options<Data, Values> = Omit<UseMutationOptions<Data, Error, Values>, 'mutationFn'> & {
  mutationFn: (values: Values, attempt: Attempt) => Promise<Data>;
};

/**
 * useMutation for anything that changes data. Repeat submits are dropped at once, because a disabled button only
 * takes effect after a render. Pass `attempt` to the API call: trying again after a failure then reuses its
 * Idempotency-Key, so a change that was saved but whose answer was lost is not made twice.
 */
export function useSubmit<Data, Values = void>({ mutationFn, ...options }: Options<Data, Values>) {
  const running = useRef(false);
  const attempt = useRef<Attempt>(new Map());
  const mutation = useMutation<Data, Error, Values>({
    ...options,
    mutationFn: async (values) => {
      const data = await mutationFn(values, attempt.current);
      attempt.current.clear();
      return data;
    },
  });
  const mutate = (values: Values) => {
    if (running.current) return;
    running.current = true;
    mutation
      .mutateAsync(values)
      .catch(() => undefined) // Shown through mutation.error.
      .finally(() => (running.current = false));
  };
  return { ...mutation, mutate };
}
