# tlj-blocks

A monorepo of reusable building blocks for application development. Each block
is one small component, on the frontend or in infrastructure or both, that drops
into your own app.

## Blocks

| Package                                                           | What it does                                                            |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [`tlj-feedback-client`](./packages/tlj-feedback-client)           | Posts in-app bug and feature reports to your feedback endpoint.         |
| [`tlj-feedback-cdk`](./packages/tlj-feedback-cdk)                 | Receives that feedback on a Lambda Function URL and emails it via SNS.   |
| [`tlj-billing-alarm`](./packages/tlj-billing-alarm)               | Emails you when the AWS bill passes a spend threshold. CDK stack.       |
| `tlj-error-report`                                                | Not implemented yet.                                                    |

## Layout

This is an npm workspace. Every package is a direct child of `packages/`, with
no nesting. A block that needs both a frontend and an infrastructure half ships
them as two sibling packages.

```
Directory                    Published as
packages/
├── tlj-feedback-client/     @tlj-blocks/feedback-client
├── tlj-feedback-cdk/        @tlj-blocks/feedback-cdk
├── tlj-billing-alarm/       @tlj-blocks/billing-alarm-cdk
└── tlj-error-report/        @tlj-blocks/error-report
```

### The feedback pair

`tlj-feedback-client` and `tlj-feedback-cdk` are two halves of one block. The
frontend calls `submitFeedback()` from the client package, which posts to the
Lambda Function URL created by the CDK package. The Lambda publishes to an SNS
topic, and SNS emails the address you configured.

To set it up:

1. Add `@tlj-blocks/feedback-cdk` to your CDK stack and deploy it. It outputs a
   Function URL.
2. Confirm the SNS subscription email that AWS sends you once.
3. Pass the Function URL to `@tlj-blocks/feedback-client` in your frontend.

## Development

```sh
npm install      # install and link all workspaces
npm run build    # compile every package's TypeScript into its dist/
npm test         # run every package's tests
```

The packages are TypeScript and share the compiler options in
[`tsconfig.base.json`](./tsconfig.base.json).
