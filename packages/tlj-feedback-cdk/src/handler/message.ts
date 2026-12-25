/**
 * What a feedback post has to contain, and how it reads as an email.
 *
 * Pure: the handler (index.ts) does the HTTP and SNS, this does the
 * checking and the wording, so the wording can be tested without either.
 *
 * Everything in a post is untrusted, and the email is plain text, so the
 * layout is the only thing telling the reader which lines the handler wrote.
 * Single-line fields are therefore flattened to one line, and the description
 * and the whole system section are indented. Only lines the handler writes
 * itself start at the left margin.
 */

export type FeedbackType = "bug" | "feature";

export interface FeedbackBody {
  type: FeedbackType;
  title: string;
  description: string;
  /** Optional reporter email; included in the notification when present. */
  email?: string;
  /**
   * What the reporter's app knows about its environment — version, OS,
   * configuration — as a flat record. Printed after the description, one
   * indented `key: value` line each, in the order given. A value with line
   * breaks is printed under its key, indented further. See {@link LIMITS} for the sizes
   * allowed.
   */
  system?: Record<string, string>;
}

/**
 * The largest post accepted. Lengths are JavaScript string lengths (UTF-16
 * code units), measured on the text as it was sent.
 */
export const LIMITS = {
  title: 200,
  /** The longest address SMTP allows. */
  email: 254,
  description: 20_000,
  systemEntries: 50,
  systemKey: 100,
  /** Generous, because a value can be a JSON dump of the app's settings. */
  systemValue: 20_000,
} as const;

/** SNS requires a subject of less than 100 characters. */
const SUBJECT_LIMIT = 99;

/** SNS rejects a message of more than 256 KB, counted in UTF-8 bytes. */
export const MESSAGE_LIMIT_BYTES = 262_144;

/** Embeddings, overrides and isolates, which can reorder the text displayed. */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

/** Every line break a mail client might honour, with CRLF as one break. */
const LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;

/**
 * The parsed body as a {@link FeedbackBody}, or the reason it isn't one.
 * `parsed` is whatever JSON.parse produced, so nothing about it is trusted.
 */
export function validateFeedback(
  parsed: unknown,
): { body: FeedbackBody } | { error: string } {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { error: "Body must be a JSON object" };
  }
  const candidate = parsed as Record<string, unknown>;
  if (
    (candidate.type !== "bug" && candidate.type !== "feature") ||
    !isFilledString(candidate.title) ||
    !isFilledString(candidate.description)
  ) {
    return {
      error: "Body must include type (bug|feature), title, and description",
    };
  }
  if (candidate.title.length > LIMITS.title) {
    return tooLong("title", LIMITS.title);
  }
  if (candidate.description.length > LIMITS.description) {
    return tooLong("description", LIMITS.description);
  }
  if (candidate.email !== undefined && typeof candidate.email !== "string") {
    return { error: "email must be a string" };
  }
  if (candidate.email !== undefined && candidate.email.length > LIMITS.email) {
    return tooLong("email", LIMITS.email);
  }
  if (candidate.system !== undefined && !isStringRecord(candidate.system)) {
    return { error: "system must be an object of string values" };
  }
  const system = Object.entries(candidate.system ?? {});
  if (system.length > LIMITS.systemEntries) {
    return { error: `system must have at most ${LIMITS.systemEntries} entries` };
  }
  for (const [key, value] of system) {
    if (key.length > LIMITS.systemKey) {
      return tooLong("each system key", LIMITS.systemKey);
    }
    if (value.length > LIMITS.systemValue) {
      return tooLong(`system value "${singleLine(key)}"`, LIMITS.systemValue);
    }
  }
  return {
    body: {
      type: candidate.type,
      title: candidate.title,
      description: candidate.description,
      ...(candidate.email !== undefined ? { email: candidate.email } : {}),
      ...(candidate.system !== undefined ? { system: candidate.system } : {}),
    },
  };
}

export function typeLabel(type: FeedbackType): string {
  return type === "bug" ? "Bug Report" : "Feature Request";
}

/** The email's subject line: `[App] Bug Report: <title>`, cut to fit SNS. */
export function formatSubject(appName: string, body: FeedbackBody): string {
  return (
    singleLine(`[${appName}] ${typeLabel(body.type)}: ${body.title}`)
      .slice(0, SUBJECT_LIMIT)
      // The cut can land inside a surrogate pair. Drop the half left behind.
      .replace(/[\uD800-\uDBFF]$/, "")
  );
}

/**
 * The email's text: the headers, the description, then the system section.
 *
 * `tokenEmail` is the address from the caller's bearer token, already cleaned
 * by token.ts. It gets its own line, so it can't be mistaken for the address
 * the reporter typed. It is no more trustworthy than that one.
 */
export function formatMessage(body: FeedbackBody, tokenEmail?: string): string {
  const lines = [
    `Type: ${typeLabel(body.type)}`,
    // Whatever the reporter typed. Nothing checks that the address is theirs.
    `From (unverified): ${singleLine(body.email ?? "") || "unknown"}`,
    ...(tokenEmail ? [`Token email (unverified): ${tokenEmail}`] : []),
    `Title: ${singleLine(body.title)}`,
    "",
    ...indentedLines(body.description),
  ];
  const system = Object.entries(body.system ?? {});
  if (system.length > 0) {
    lines.push("", "--- System ---");
    for (const [key, value] of system) {
      if (LINE_BREAK.test(value)) {
        lines.push(`  ${singleLine(key)}:`, ...indentedLines(value, "    "));
      } else {
        lines.push(`  ${singleLine(key)}: ${singleLine(value)}`);
      }
    }
  }
  return lines.join("\n");
}

/** Whether SNS will take a message of this size. */
export function fitsMessageLimit(message: string): boolean {
  return Buffer.byteLength(message, "utf-8") <= MESSAGE_LIMIT_BYTES;
}

/**
 * Untrusted text as one line. Line breaks, tabs and other control characters
 * become a space, so the words either side of them stay apart.
 */
export function singleLine(text: string): string {
  return text
    .replace(BIDI_CONTROLS, "")
    .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
    .trim();
}

/** Untrusted text as indented lines, which can't pass for a header or section. */
function indentedLines(text: string, indent = "  "): string[] {
  return text
    .replace(BIDI_CONTROLS, "")
    .split(LINE_BREAK)
    .map((line) => `${indent}${line.replace(/[^\P{Cc}\t]/gu, " ")}`);
}

function tooLong(field: string, limit: number): { error: string } {
  return { error: `${field} must be at most ${limit} characters` };
}

/** A string with something visible in it, not only spaces and control characters. */
function isFilledString(value: unknown): value is string {
  return typeof value === "string" && /[^\p{Z}\p{Cc}\p{Cf}\p{Cs}]/u.test(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}
