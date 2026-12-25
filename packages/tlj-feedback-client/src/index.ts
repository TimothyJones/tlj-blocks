/**
 * @tlj-blocks/feedback-client — a small, dependency-free connector for submitting
 * user feedback to a tlj-feedback endpoint (see the `@tlj-blocks/feedback-cdk` package
 * for the matching backend).
 */

export type FeedbackType = "bug" | "feature";

export interface FeedbackPayload {
  type: FeedbackType;
  title: string;
  description: string;
  /** The reporter's address, if they gave one; the email says who it's from. */
  email?: string;
  /**
   * What the app knows about its environment — version, OS, configuration —
   * as a flat record. The email prints it after the description, one
   * `key: value` line each, in the order given; a value with line breaks
   * is printed indented under its key.
   */
  system?: Record<string, string>;
}

/** A bearer token, or a (possibly async) function that returns one. */
export type AuthTokenProvider = string | (() => string | Promise<string>);

/** How to retry when the endpoint is throttled (HTTP 429). */
export interface RetryOptions {
  /**
   * Retries after the first attempt. `0` disables retrying.
   *
   * @default 3
   */
  maxRetries?: number;
  /**
   * Upper bound of the first wait, in milliseconds. It doubles on each retry,
   * and the actual wait is a random time between half the bound and all of it.
   *
   * @default 500
   */
  baseDelayMs?: number;
  /**
   * The longest any single wait can be, in milliseconds, including one asked
   * for by a `Retry-After` header.
   *
   * @default 8000
   */
  maxDelayMs?: number;
}

export interface SubmitFeedbackOptions {
  /** Absolute URL of the feedback endpoint, e.g. `https://api.example.com/feedback`. */
  endpoint: string;
  /** The feedback to submit. */
  feedback: FeedbackPayload;
  /**
   * Optional bearer token (or a function returning one). When provided it is
   * sent as `Authorization: Bearer <token>`.
   */
  authToken?: AuthTokenProvider;
  /** Optional `fetch` implementation. Defaults to `globalThis.fetch`. */
  fetch?: typeof fetch;
  /** Extra headers merged into the request. */
  headers?: Record<string, string>;
  /** Optional `AbortSignal` to cancel the request, or a wait before a retry. */
  signal?: AbortSignal;
  /**
   * How to retry an HTTP 429, or `false` to never retry. No other failure is
   * retried, because the feedback may already have been delivered.
   */
  retry?: RetryOptions | false;
}

/** Error thrown when a feedback submission fails validation or the request. */
export class FeedbackError extends Error {
  /** HTTP status code, when the failure came from a response. */
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "FeedbackError";
    this.status = status;
  }
}

/**
 * Submit feedback to a tlj-feedback endpoint.
 *
 * Validates the payload, POSTs it as JSON, and resolves on a 2xx response.
 * Retries an HTTP 429 with exponential backoff, see {@link RetryOptions}.
 * Throws {@link FeedbackError} on invalid input or a non-OK response,
 * including a 429 that outlasts the retries.
 */
export async function submitFeedback(
  options: SubmitFeedbackOptions,
): Promise<void> {
  const { endpoint, feedback, authToken, headers, signal } = options;

  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new FeedbackError(
      "No fetch implementation available; pass options.fetch",
    );
  }

  validateFeedback(feedback);
  const retry = resolveRetry(options.retry);

  const requestHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...headers,
  };

  if (authToken !== undefined) {
    const token =
      typeof authToken === "function" ? await authToken() : authToken;
    if (token) {
      requestHeaders["Authorization"] = `Bearer ${token}`;
    }
  }

  const body = JSON.stringify(feedback);

  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: requestHeaders,
      body,
      signal,
    });

    if (res.ok) {
      return;
    }
    // Only a 429 is safe to retry: it was turned away before reaching the
    // handler. After a 5xx or a network error the feedback may already have
    // been delivered, and a retry would send it twice.
    if (res.status !== 429 || attempt >= retry.maxRetries) {
      throw new FeedbackError(
        `POST ${endpoint} failed: ${res.status}`,
        res.status,
      );
    }

    // Release the connection; nothing reads this body.
    res.body?.cancel().catch(() => {});
    await wait(retryDelayMs(res, attempt, retry), signal);
  }
}

/** The longest delay `setTimeout` supports; anything above fires at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

function resolveRetry(
  retry: RetryOptions | false | undefined,
): Required<RetryOptions> {
  const {
    maxRetries = 3,
    baseDelayMs = 500,
    maxDelayMs = 8000,
  } = retry === false ? { maxRetries: 0 } : (retry ?? {});

  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) {
    throw new FeedbackError(
      "retry.maxRetries must be a whole number of 0 or more",
    );
  }
  for (const [name, value] of Object.entries({ baseDelayMs, maxDelayMs })) {
    if (!(value >= 0 && value <= MAX_TIMEOUT_MS)) {
      throw new FeedbackError(
        `retry.${name} must be between 0 and ${MAX_TIMEOUT_MS}`,
      );
    }
  }
  return { maxRetries, baseDelayMs, maxDelayMs };
}

/** Exponential backoff with jitter, or `Retry-After` if longer, up to the cap. */
function retryDelayMs(
  res: Response,
  attempt: number,
  { baseDelayMs, maxDelayMs }: Required<RetryOptions>,
): number {
  const bound = Math.min(baseDelayMs * 2 ** Math.min(attempt, 31), maxDelayMs);
  const backoff = bound * (0.5 + Math.random() / 2);
  return Math.min(Math.max(backoff, retryAfterMs(res)), maxDelayMs);
}

/** `Retry-After` in milliseconds, or 0 if absent, unreadable or in the past. */
function retryAfterMs(res: Response): number {
  // Optional because a caller's own `fetch` may return a minimal response.
  const value = res.headers?.get("Retry-After")?.trim();
  if (!value) {
    return 0;
  }
  if (/^\d+$/.test(value)) {
    return Number(value) * 1000;
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? 0 : Math.max(0, date - Date.now());
}

/** Resolves after `ms`, or rejects with the signal's reason once it aborts. */
function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function validateFeedback(feedback: FeedbackPayload): void {
  if (!feedback || (feedback.type !== "bug" && feedback.type !== "feature")) {
    throw new FeedbackError("feedback.type must be 'bug' or 'feature'");
  }
  if (!feedback.title || !feedback.title.trim()) {
    throw new FeedbackError("feedback.title is required");
  }
  if (!feedback.description || !feedback.description.trim()) {
    throw new FeedbackError("feedback.description is required");
  }
  if (feedback.email !== undefined && typeof feedback.email !== "string") {
    throw new FeedbackError("feedback.email must be a string");
  }
  if (feedback.system !== undefined && !isStringRecord(feedback.system)) {
    throw new FeedbackError(
      "feedback.system must be an object whose values are strings",
    );
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}
