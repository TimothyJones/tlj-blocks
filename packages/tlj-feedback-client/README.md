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

## API

`submitFeedback(options)` resolves when the endpoint accepts the feedback. It
throws a `FeedbackError` on invalid input or a non-OK response, and
`error.status` holds the HTTP status.

| Option      | Type                                        | Notes                             |
| ----------- | ------------------------------------------- | --------------------------------- |
| `endpoint`  | `string`                                    | Absolute feedback URL. Required.  |
| `feedback`  | `{ type, title, description }`              | `type` is `"bug"` or `"feature"`. |
| `authToken` | `string \| () => string \| Promise<string>` | Optional bearer token.            |
| `fetch`     | `typeof fetch`                              | Defaults to `globalThis.fetch`.   |
| `headers`   | `Record<string, string>`                    | Extra request headers.            |
| `signal`    | `AbortSignal`                               | Optional cancellation signal.     |
