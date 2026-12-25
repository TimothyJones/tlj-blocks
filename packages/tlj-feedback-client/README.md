# @tlj-blocks/feedback-client

Submits user feedback to a [`@tlj-blocks/feedback-cdk`](../tlj-feedback-cdk) endpoint, which
is a Lambda Function URL that emails the feedback through SNS. It has no
dependencies and runs anywhere `fetch` exists.

## Install

```sh
npm install @tlj-blocks/feedback-client
```

## Usage

```ts
import { submitFeedback } from "@tlj-blocks/feedback-client";

await submitFeedback({
  endpoint: "https://<your-function-url>.lambda-url.us-east-1.on.aws/",
  feedback: {
    type: "bug", // "bug" or "feature"
    title: "Save button does nothing",
    description: "Clicking Save on the settings page has no effect.",
  },
});
```

### With the reporter's address and what the app knows

`email` names who sent it. `system` is a flat record of what the app knows
about its environment, such as its version, the OS and its configuration. The
email prints it after the description, one line per entry, in the order given.
A value with line breaks, such as a block of JSON, is printed indented under
its key.

```ts
await submitFeedback({
  endpoint,
  feedback: {
    type: "bug",
    title: "Save button does nothing",
    description: "Clicking Save on the settings page has no effect.",
    email: "reporter@example.com",
    system: {
      "App version": "1.4.0",
      OS: "macos (aarch64)",
      Settings: JSON.stringify(settings, null, 2),
    },
  },
});
```

### With auth

Pass a bearer token, or a function that returns one, and it goes out as an
`Authorization: Bearer <token>` header.

```ts
await submitFeedback({
  endpoint,
  feedback,
  authToken: () => auth.tokens.idToken, // string | () => string | Promise<string>
});
```

## Retries

The endpoint limits its concurrency, and answers `429` when it is over the
limit. The client retries a `429` up to 3 times. It waits up to 0.5 seconds
before the first retry and doubles that each time, with some randomness so that
clients don't all retry together. A `Retry-After` header can make a wait longer,
but no wait exceeds 8 seconds. If the last retry also gets a `429`, you get a
`FeedbackError` with a `status` of 429.

Nothing else is retried. After a network error or a `5xx` the feedback may
already have been delivered, and sending it again would duplicate it.

```ts
await submitFeedback({
  endpoint,
  feedback,
  retry: { maxRetries: 5, baseDelayMs: 1000, maxDelayMs: 20_000 }, // or false
});
```

Aborting `signal` also cancels a wait. The promise rejects with the signal's
abort reason.

In a browser, retries only work if the `429` carries CORS headers. Without them
`fetch` rejects with a `TypeError`, which looks the same as a network error, so
the client doesn't retry it. AWS says Lambda adds the configured CORS headers to
[all responses through a Function URL](https://docs.aws.amazon.com/lambda/latest/dg/urls-configuration.html#urls-cors),
but doesn't mention throttled ones specifically, and we haven't confirmed it.
Script in a browser can only read `Retry-After` if the endpoint lists it in
`Access-Control-Expose-Headers`, which the feedback-cdk endpoint doesn't.

## API

`submitFeedback(options)` resolves when the endpoint accepts the feedback. It
throws a `FeedbackError` on invalid input or a non-OK response, and
`error.status` holds the HTTP status.

| Option      | Type                                            | Notes                                                                  |
| ----------- | ----------------------------------------------- | ---------------------------------------------------------------------- |
| `endpoint`  | `string`                                        | Absolute feedback URL. Required.                                       |
| `feedback`  | `{ type, title, description, email?, system? }` | `type` is `"bug"` or `"feature"`. `system` is `Record<string, string>`. |
| `authToken` | `string \| () => string \| Promise<string>`     | Optional bearer token.                                                 |
| `fetch`     | `typeof fetch`                                  | Defaults to `globalThis.fetch`.                                        |
| `headers`   | `Record<string, string>`                        | Extra request headers.                                                 |
| `signal`    | `AbortSignal`                                   | Optional cancellation signal.                                          |
| `retry`     | `{ maxRetries?, baseDelayMs?, maxDelayMs? } \| false` | How to retry a `429`. `false` disables it. See [Retries](#retries). |
