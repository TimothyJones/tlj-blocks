# @tlj-blocks/feedback-cdk

An AWS CDK construct that adds a feedback receiver to any CDK stack. It
creates a Lambda behind a public
[Function URL](https://docs.aws.amazon.com/lambda/latest/dg/lambda-urls.html)
that accepts `{ type, title, description }` posts and publishes them to an SNS
topic. The topic is one the construct creates and emails to an address you
configure, or one you already have.

The Lambda handler is bundled into this package, so you do not need esbuild,
Docker, or any bundling setup in your own app. Instantiate the construct and
deploy.

Pair it with [`@tlj-blocks/feedback-client`](../tlj-feedback-client) on the frontend, or post
to the endpoint yourself. See [HTTP contract](#http-contract).

## Install

```sh
npm install @tlj-blocks/feedback-cdk
```

`aws-cdk-lib` and `constructs` are peer dependencies. Your CDK app already has
them, but if not:

```sh
npm install aws-cdk-lib constructs
```

Requires `aws-cdk-lib` 2.160.0 or later, for `lambda.Runtime.NODEJS_22_X`, and
`constructs` 10.x.

## Quick start

Add the construct to a stack. The only required prop is `feedbackEmail` (or
`topic`, below).

```ts
// lib/my-stack.ts
import { Stack, StackProps, CfnOutput } from "aws-cdk-lib";
import { Construct } from "constructs";
import { Feedback } from "@tlj-blocks/feedback-cdk";

export class MyStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const feedback = new Feedback(this, "Feedback", {
      feedbackEmail: "team@example.com",
      appName: "MyApp",
      // Lock CORS down to your real origins in production.
      allowedOrigins: ["https://app.example.com", "http://localhost:5173"],
    });

    // Expose the endpoint so you can hand it to the frontend.
    new CfnOutput(this, "FeedbackUrl", { value: feedback.functionUrl.url });
  }
}
```

```ts
// bin/app.ts
import { App } from "aws-cdk-lib";
import { MyStack } from "../lib/my-stack";

const app = new App();
new MyStack(app, "MyStack");
```

## Deploy and confirm

```sh
cdk deploy
```

The stack output `FeedbackUrl` prints the endpoint URL.

AWS then sends a subscription confirmation email to `feedbackEmail`. Open it and
click "Confirm subscription". SNS delivers nothing until you do.

Submit a test from your frontend, or with the `curl` below. The feedback should
arrive by email.

## Bring your own topic

If your app already has a notification topic, or you want to own the topic's
subscribers and lifecycle, pass the topic instead of an address:

```ts
import { Topic } from "aws-cdk-lib/aws-sns";

const topic = new Topic(this, "Notifications");
const feedback = new Feedback(this, "Feedback", { topic, appName: "MyApp" });
```

The construct then creates no topic and no subscription. It only publishes
to yours. If you give `feedbackEmail` as well, the construct subscribes that
address to your topic too. One of the two props is required.

## Wire up the frontend

Give the `FeedbackUrl` to the [`@tlj-blocks/feedback-client`](../tlj-feedback-client):

```ts
import { submitFeedback } from "@tlj-blocks/feedback-client";

await submitFeedback({
  endpoint: feedbackUrl, // the CfnOutput value, via a build-time env var
  feedback: {
    type: "bug", // "bug" or "feature"
    title: "Save button does nothing",
    description: "Clicking Save on the settings page has no effect.",
  },
});
```

## HTTP contract

You do not need the client. Any HTTP caller works.

Post to the Function URL with `Content-Type: application/json`:

```json
{
  "type": "bug",
  "title": "Save button does nothing",
  "description": "Clicking Save on the settings page has no effect.",
  "email": "reporter@example.com",
  "system": {
    "App version": "1.4.0",
    "OS": "macos (aarch64)",
    "Settings": "{\n  \"theme\": \"dark\"\n}"
  }
}
```

`type` is `"bug"` or `"feature"` and is required. `title` and `description` are
required strings with at least one visible character. `email` is optional, and
the notification includes it when present, labelled `From (unverified)` because
nothing checks that the address belongs to the sender.

`system` is optional. It holds whatever the app knows about the reporter's
environment, as a flat object of string values. The email prints it after the
description under a `--- System ---` line, one indented `key: value` per entry in
the order given. A value containing line breaks is printed under its key and
indented further, so a block of JSON reads as JSON. A value that isn't a string is a `400`.

The handler treats every field as untrusted. In `title`, `email` and the
`system` keys, it turns line breaks, tabs and other control characters into
spaces. It indents each line of the description and of the system section by two
spaces, and each line of a multi-line `system` value by four. Only lines the
handler writes itself start at the left margin, so a sender can't fake a header
line or a `--- System ---` section. The handler also removes the Unicode bidirectional control characters that can reorder displayed text.
For the request above, the email reads:

```text
Type: Bug Report
From (unverified): reporter@example.com
Title: Save button does nothing

  Clicking Save on the settings page has no effect.

--- System ---
  App version: 1.4.0
  OS: macos (aarch64)
  Settings:
    {
      "theme": "dark"
    }
```

Each field has a size limit. Lengths are JavaScript string lengths, so most
emoji count as two characters.

| Field               | Limit                                    |
| ------------------- | ---------------------------------------- |
| `title`             | 200 characters                           |
| `email`             | 254 characters                           |
| `description`       | 20,000 characters                        |
| `system`            | 50 entries                               |
| Each `system` key   | 100 characters                           |
| Each `system` value | 20,000 characters                        |
| Whole email         | 262,144 bytes of UTF-8, the limit in SNS |

A post over a limit is a `400`, and `message` names the field and the limit. The
last limit applies to the finished email, including the indentation, so a post
can meet every other limit and still exceed it. The subject line is cut to 99
characters, and the full title is in the body of the email.

You can also send an `Authorization: Bearer <token>` header. If the token is a
JWT with a string `email` claim, the email gets an extra line under `From`:

```text
From (unverified): reporter@example.com
Token email (unverified): account@example.com
```

The handler does not check the token's signature, so anyone can put any address
in it. The header does not authenticate the request. If the token is missing or
malformed, or its `email` is over 254 characters, the handler leaves the line
out and accepts the feedback as usual. It never logs the token, and it does not
read any other claim.

The responses are:

| Status | Body                                                 | When                             |
| ------ | ---------------------------------------------------- | -------------------------------- |
| `200`  | `{ "success": true }`                                | Published to SNS                 |
| `400`  | `{ "error": "ValidationError", "message": "..." }`   | Missing or invalid body          |
| `500`  | `{ "error": "ConfigError" \| "InternalError", ... }` | Misconfig or SNS publish failure |

```sh
curl -X POST "$FEEDBACK_URL" \
  -H "Content-Type: application/json" \
  -d '{"type":"feature","title":"Dark mode","description":"Please add a dark theme."}'
```

## Props

| Prop             | Type             | Default       | Notes                                                       |
| ---------------- | ---------------- | ------------- | ----------------------------------------------------------- |
| `feedbackEmail`  | `string`         | none          | Who receives the feedback emails. Required without `topic`. |
| `topic`          | `sns.ITopic`     | a new topic   | Publish to this topic instead of creating one.              |
| `appName`        | `string`         | `"App"`       | Topic display name and email subject prefix.                |
| `topicName`      | `string`         | generated     | Names the SNS topic the construct creates.                  |
| `allowedOrigins` | `string[]`       | `["*"]`       | CORS origins allowed to call the Function URL.              |
| `runtime`        | `lambda.Runtime` | `NODEJS_22_X` | Lambda runtime for the receiver.                            |

## What the construct exposes

The underlying resources are public so you can extend them.

`functionUrl` is the `lambda.FunctionUrl`. Read `.url` for the endpoint.

`topic` is the `sns.ITopic`, either the one you passed in or the one the
construct made. Add more subscribers to it, such as SMS or extra email
addresses.

`handler` is the `lambda.Function`. Use it to add alarms, metrics, environment
variables, or log retention.

To notify a second address and alarm on errors:

```ts
import { Subscription, SubscriptionProtocol } from "aws-cdk-lib/aws-sns";

const feedback = new Feedback(this, "Feedback", {
  feedbackEmail: "team@example.com",
});

// Copy another mailbox.
new Subscription(this, "Cc", {
  topic: feedback.topic,
  protocol: SubscriptionProtocol.EMAIL,
  endpoint: "product@example.com",
});

// Alarm if the receiver starts erroring.
feedback.handler
  .metricErrors()
  .createAlarm(this, "FeedbackErrors", { threshold: 1, evaluationPeriods: 1 });
```

## Resources created

An `AWS::SNS::Topic` (unless you passed one in), an `AWS::SNS::Subscription`
of protocol `email` (when `feedbackEmail` is given), an
`AWS::Lambda::Function` with an execution role that can call `sns:Publish` on
that topic and nothing else, and an `AWS::Lambda::Url`.

## Authentication

The Function URL is public. It uses `authType: NONE`, so anyone who has the URL
can post feedback, which suits anonymous in-app feedback. The handler reads the
optional `email` field from the body but does not verify who sent it.

If you need authenticated submissions, put your own authorizer or API Gateway in
front of the handler, restrict `allowedOrigins`, or extend the construct.

## Troubleshooting

If no emails arrive, the SNS subscription is almost certainly unconfirmed. Look
in the inbox and the spam folder for the confirmation from AWS and click the
link.

A CORS error in the browser means the page's origin is missing from
`allowedOrigins`.

A `500 ConfigError` means the Lambda has no `FEEDBACK_TOPIC_ARN`. The construct
sets that variable, so this points to someone editing the function's
configuration by hand.
