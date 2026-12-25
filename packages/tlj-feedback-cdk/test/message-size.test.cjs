const test = require("node:test");
const assert = require("node:assert/strict");
const { SNSClient } = require("@aws-sdk/client-sns");

// The bundled handler loads this same SDK module, so nothing reaches AWS.
const published = [];
SNSClient.prototype.send = async (command) => {
  published.push(command.input);
  return {};
};
process.env.FEEDBACK_TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:test";
const { handler } = require("../dist/handler/index.js");

const post = (body) =>
  handler({
    requestContext: { http: { method: "POST" } },
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const system = (count, value) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, value]));

test("refuses an email over the SNS limit even when each field is allowed", async () => {
  published.length = 0;
  const base = { type: "bug", title: "T", description: "D" };

  // 200,000 characters either way, but three bytes each in the second.
  const ascii = await post({ ...base, system: system(10, "x".repeat(20_000)) });
  assert.equal(ascii.statusCode, 200);
  assert.equal(published.length, 1);

  const multibyte = await post({ ...base, system: system(10, "\u20AC".repeat(20_000)) });
  assert.equal(multibyte.statusCode, 400);
  assert.match(JSON.parse(multibyte.body).message, /262144 bytes/);

  // Under the limit as sent. Indenting the lines takes it over.
  const indented = await post({ ...base, system: system(10, "\n".repeat(20_000)) });
  assert.equal(indented.statusCode, 400);
  assert.equal(published.length, 1);
});

test("answers 400, not 500, for a field over its limit", async () => {
  published.length = 0;
  const response = await post({ type: "bug", title: "x".repeat(201), description: "D" });
  assert.equal(response.statusCode, 400);
  assert.deepEqual(JSON.parse(response.body), {
    error: "ValidationError",
    message: "title must be at most 200 characters",
  });
  assert.equal(published.length, 0);
});
