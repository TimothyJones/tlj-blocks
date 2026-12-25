/**
 * Lambda handler for the {@link Feedback} construct's Function URL.
 *
 * Bundled into this package's `dist/handler/` at build time (esbuild) and
 * deployed by the construct — it is not a public entry point of the package.
 *
 * HTTP contract (POST, with `Content-Type: application/json`):
 * - Request body: `{ type: "bug" | "feature", title, description, email?,
 *   system? }` — see {@link FeedbackBody} in message.ts
 * - `200 { success: true }` on success
 * - `400 { error: "ValidationError", message }` for a missing/invalid body
 * - `405 { error: "MethodNotAllowed", message }` for any method but POST
 * - `415 { error: "UnsupportedMediaType", message }` when the Content-Type is
 *   missing or isn't `application/json` (parameters such as `charset` are fine)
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

import { formatMessage, formatSubject, validateFeedback } from "./message";

const sns = new SNSClient({});

function json(
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {},
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  };
}

function isJson(contentType: string | undefined): boolean {
  return (
    contentType?.split(";")[0].trim().toLowerCase() === "application/json"
  );
}

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  if (event.requestContext.http.method !== "POST") {
    return json(
      405,
      { error: "MethodNotAllowed", message: "Only POST is supported" },
      { Allow: "POST" },
    );
  }

  // Browsers send some content types (e.g. text/plain) cross-origin without a
  // CORS preflight. Requiring JSON forces the preflight, so the browser checks
  // the Function URL's allowed origins before it sends the feedback.
  // Lambda lowercases header names.
  if (!isJson(event.headers["content-type"])) {
    return json(415, {
      error: "UnsupportedMediaType",
      message: "Content-Type must be application/json",
    });
  }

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

  const appName = process.env.FEEDBACK_APP_NAME ?? "App";

  try {
    await sns.send(
      new PublishCommand({
        TopicArn: topicArn,
        Subject: formatSubject(appName, checked.body),
        Message: formatMessage(checked.body),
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
