export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** crypto.randomUUID needs https, but phones on the clinic network may use plain http. */
function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The key last used for each address, and the contents it was used for. One per form, see useSubmit. */
export type Attempt = Map<string, { contents: string; key: string }>;

/** The same contents keep their key until the form succeeds. Changed contents get a new one. */
function keyFor(attempt: Attempt | undefined, address: string, contents: string): string {
  const last = attempt?.get(address);
  if (last?.contents === contents) return last.key;
  const key = newKey();
  attempt?.set(address, { contents, key });
  return key;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRYABLE = new Set([502, 503, 504]);

async function request<T>(
  method: string,
  url: string,
  body?: unknown,
  { headers, attempt: tried }: { headers?: Record<string, string> | undefined; attempt?: Attempt | undefined } = {},
): Promise<T> {
  // One key per user action: every retry below repeats the same action, never a new one.
  const key = method === 'GET' ? undefined : keyFor(tried, `${method} ${url}`, JSON.stringify(body) ?? '');
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(key ? { 'Idempotency-Key': key } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }).catch(() => null);
    if ((!response || RETRYABLE.has(response.status)) && attempt < 2) {
      await wait(400 * 2 ** attempt);
      continue;
    }
    if (!response)
      throw new ApiError(0, 'offline', 'We could not reach the clinic. Check your connection and try again.');
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const error = data?.error;
      throw new ApiError(
        response.status,
        error?.code ?? 'unknown',
        error?.message ?? 'Something went wrong. Please try again.',
        error?.details,
      );
    }
    return data as T;
  }
}

export const api = {
  get: <T>(url: string, headers?: Record<string, string>) => request<T>('GET', url, undefined, { headers }),
  post: <T>(url: string, body?: unknown, attempt?: Attempt) => request<T>('POST', url, body, { attempt }),
  put: <T>(url: string, body: unknown, attempt?: Attempt) => request<T>('PUT', url, body, { attempt }),
  delete: <T>(url: string, attempt?: Attempt) => request<T>('DELETE', url, undefined, { attempt }),
};
