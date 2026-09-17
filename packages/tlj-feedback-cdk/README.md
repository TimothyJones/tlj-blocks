# @tlj-blocks/feedback-cdk

An AWS CDK construct that stands up a feedback receiver you can drop into any
CDK stack. It creates a Lambda behind a public
[Function URL](https://docs.aws.amazon.com/lambda/latest/dg/lambda-urls.html)
that accepts `{ type, title, description }` posts and publishes them to an SNS
topic, which emails an address you configure.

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

Add the construct to a stack. The only required prop is `feedbackEmail`.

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
  "email": "reporter@example.com"
}
```

`type` is `"bug"` or `"feature"` and is required. `title` and `description` are
required non-empty strings. `email` is optional, and the notification includes
it when present.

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

| Prop             | Type             | Default       | Notes                                          |
| ---------------- | ---------------- | ------------- | ---------------------------------------------- |
| `feedbackEmail`  | `string`         | required      | Who receives the feedback emails.              |
| `appName`        | `string`         | `"App"`       | Topic display name and email subject prefix.   |
| `topicName`      | `string`         | generated     | Names the SNS topic.                           |
| `allowedOrigins` | `string[]`       | `["*"]`       | CORS origins allowed to call the Function URL. |
| `runtime`        | `lambda.Runtime` | `NODEJS_22_X` | Lambda runtime for the receiver.               |

## What the construct exposes

The underlying resources are public so you can extend them.

`functionUrl` is the `lambda.FunctionUrl`. Read `.url` for the endpoint.

`topic` is the `sns.Topic`. Add more subscribers to it, such as SMS or extra
email addresses.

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

An `AWS::SNS::Topic`, an `AWS::SNS::Subscription` of protocol `email`, an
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
