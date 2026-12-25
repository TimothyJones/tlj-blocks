const test = require("node:test");
const assert = require("node:assert/strict");
const { SNSClient } = require("@aws-sdk/client-sns");

// The bundle leaves @aws-sdk external, so it shares this SNSClient class.
// Replacing send means no test can reach AWS.
let sent = [];
SNSClient.prototype.send = async (command) => {
  sent.push(command.input);
  return { MessageId: "stubbed" };
};

const TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:Feedback";
process.env.FEEDBACK_TOPIC_ARN = TOPIC_ARN;
process.env.FEEDBACK_APP_NAME = "Demo";

const { handler } = require("../dist/handler/index.js");

const FEEDBACK = JSON.stringify({ type: "bug", title: "T", description: "D" });

function request({
  method = "POST",
  headers = { "content-type": "application/json" },
  body = FEEDBACK,
  isBase64Encoded = false,
} = {}) {
  return { requestContext: { http: { method } }, headers, body, isBase64Encoded };
}

test.beforeEach(() => {
  sent = [];
});

function assertRejected(res, statusCode, error) {
  assert.equal(res.statusCode, statusCode);
  assert.equal(res.headers["Content-Type"], "application/json");
  const body = JSON.parse(res.body);
  assert.equal(body.error, error);
  assert.equal(typeof body.message, "string");
  assert.deepEqual(sent, []);
}

for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
  test(`rejects ${method} with a 405 that names POST`, async () => {
    const res = await handler(request({ method }));
    assertRejected(res, 405, "MethodNotAllowed");
    assert.equal(res.headers.Allow, "POST");
  });
}

for (const contentType of [
  "text/plain",
  "text/plain;charset=UTF-8",
  "text/plain; application/json",
  "application/x-www-form-urlencoded",
  "multipart/form-data; boundary=x",
  "application/jsonp",
  "",
]) {
  test(`rejects the content type "${contentType}" with a 415`, async () => {
    const res = await handler(
      request({ headers: { "content-type": contentType } }),
    );
    assertRejected(res, 415, "UnsupportedMediaType");
  });
}

test("rejects a missing content type with a 415", async () => {
  const res = await handler(request({ headers: {} }));
  assertRejected(res, 415, "UnsupportedMediaType");
});

test("checks the method and content type before the body", async () => {
  const body = "not json";
  assertRejected(
    await handler(request({ method: "PUT", body })),
    405,
    "MethodNotAllowed",
  );
  assertRejected(
    await handler(request({ headers: { "content-type": "text/plain" }, body })),
    415,
    "UnsupportedMediaType",
  );
});

test("rejects a missing, malformed or invalid body with a 400", async () => {
  for (const body of ["", "not json", JSON.stringify({ type: "bug" })]) {
    assertRejected(await handler(request({ body })), 400, "ValidationError");
  }
});

for (const contentType of [
  "application/json",
  "application/json; charset=utf-8",
  "application/json ;charset=utf-8",
  "Application/JSON",
]) {
  test(`publishes feedback sent as "${contentType}"`, async () => {
    const res = await handler(
      request({ headers: { "content-type": contentType } }),
    );
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), { success: true });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].TopicArn, TOPIC_ARN);
    assert.equal(sent[0].Subject, "[Demo] Bug Report: T");
    assert.match(sent[0].Message, /Title: T/);
  });
}

test("publishes a base64-encoded body", async () => {
  const res = await handler(
    request({
      body: Buffer.from(FEEDBACK).toString("base64"),
      isBase64Encoded: true,
    }),
  );
  assert.equal(res.statusCode, 200);
  assert.equal(sent.length, 1);
});
