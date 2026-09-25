/**
 * What a feedback post has to contain, and how it reads as an email.
 *
 * Pure: the handler (index.ts) does the HTTP and SNS, this does the
 * checking and the wording, so the wording can be tested without either.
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
   * `key: value` line each, in the order given. A value with line breaks
   * is printed indented under its key.
   */
  system?: Record<string, string>;
}

/** SNS caps a subject at 100 characters. */
const SUBJECT_LIMIT = 100;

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
  if (candidate.email !== undefined && typeof candidate.email !== "string") {
    return { error: "email must be a string" };
  }
  if (candidate.system !== undefined && !isStringRecord(candidate.system)) {
    return { error: "system must be an object of string values" };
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
  return `[${appName}] ${typeLabel(body.type)}: ${body.title}`.slice(
    0,
    SUBJECT_LIMIT,
  );
}

/** The email's text: the headers, the description, then the system section. */
export function formatMessage(body: FeedbackBody): string {
  const lines = [
    `Type: ${typeLabel(body.type)}`,
    `From: ${body.email ?? "unknown"}`,
    `Title: ${body.title}`,
    "",
    body.description,
  ];
  const system = Object.entries(body.system ?? {});
  if (system.length > 0) {
    lines.push("", "--- System ---");
    for (const [key, value] of system) {
      if (value.includes("\n")) {
        lines.push(`${key}:`);
        for (const valueLine of value.split("\n")) lines.push(`  ${valueLine}`);
      } else {
        lines.push(`${key}: ${value}`);
      }
    }
  }
  return lines.join("\n");
}

function isFilledString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}
