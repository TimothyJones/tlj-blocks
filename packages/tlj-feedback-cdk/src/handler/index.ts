/**
 * Lambda handler for the {@link Feedback} construct's Function URL.
 *
 * Bundled into this package's `dist/handler/` at build time (esbuild) and
 * deployed by the construct — it is not a public entry point of the package.
 *
 * HTTP contract (POST, JSON):
 * - Request body: `{ type: "bug" | "feature", title, description, email?,
 *   system? }` — see {@link FeedbackBody} in message.ts
 * - Optional `Authorization: Bearer <JWT>` header: its `email` claim is printed
 *   in the email as unverified. It does not authenticate the request, see
 *   token.ts
 * - `200 { success: true }` on success
 * - `400 { error: "ValidationError", message }` for a missing, invalid or
 *   oversized body
 * - `500 { error: "ConfigError" | "InternalError", message }` otherwise
 *
 * Environment variables (set by the construct):
 * - `FEEDBACK_TOPIC_ARN` (required) — SNS topic to publish to
 * - `FEEDBACK_APP_NAME` (optional, default `"App"`) — email subject prefix
 */
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from "aws-lambda";

import {
  fitsMessageLimit,
  formatMessage,
  formatSubject,
  MESSAGE_LIMIT_BYTES,
  validateFeedback,
} from "./message";
import { unverifiedTokenEmail } from "./token";

const sns = new SNSClient({});

function json(statusCode: number, body: unknown): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const topicArn = process.env.FEEDBACK_TOPIC_ARN;
  if (!topicArn) {
    return json(500, {
      error: "ConfigError",
      message: "Feedback topic not configured",
    });
  }

  if (!event.body) {
    return json(400, {
      error: "ValidationError",
      message: "Request body is required",
    });
  }

  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf-8")
    : event.body;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return json(400, {
      error: "ValidationError",
      message: "Invalid JSON body",
    });
  }

  const checked = validateFeedback(parsed);
  if ("error" in checked) {
    return json(400, { error: "ValidationError", message: checked.error });
  }

  // Fields within their own limits can still add up to more than SNS takes.
  let message = formatMessage(checked.body);
  if (!fitsMessageLimit(message)) {
    return json(400, {
      error: "ValidationError",
      message: `Feedback is too large: the resulting email must be at most ${MESSAGE_LIMIT_BYTES} bytes`,
    });
  }

  // A token never fails a submission, so its line is dropped if it won't fit.
  const withTokenEmail = formatMessage(
    checked.body,
    unverifiedTokenEmail(event.headers),
  );
  if (fitsMessageLimit(withTokenEmail)) message = withTokenEmail;

  const appName = process.env.FEEDBACK_APP_NAME ?? "App";

  try {
    await sns.send(
      new PublishCommand({
        TopicArn: topicArn,
        Subject: formatSubject(appName, checked.body),
        Message: message,
      }),
    );
    return json(200, { success: true });
  } catch (err) {
    console.error("Failed to publish feedback:", err);
    return json(500, {
      error: "InternalError",
      message: "Failed to submit feedback",
    });
  }
}
