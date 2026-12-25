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

const encode = (text) => Buffer.from(text, "utf-8").toString("base64url");
const jwt = (claims) => `${encode('{"alg":"none"}')}.${encode(JSON.stringify(claims))}.c2ln`;

const FEEDBACK = { type: "bug", title: "T", description: "D", email: "typed@example.com" };

/** Submits feedback with these headers and returns the email's text. */
async function emailFor(headers, feedback = FEEDBACK) {
  published.length = 0;
  const response = await handler({
    requestContext: { http: { method: "POST" } },
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(feedback),
  });
  assert.equal(response.statusCode, 200);
  assert.equal(published.length, 1);
  return published[0].Message;
}

const WITHOUT_TOKEN =
  "Type: Bug Report\nFrom (unverified): typed@example.com\nTitle: T\n\n  D";
const withTokenEmail = (address) =>
  WITHOUT_TOKEN.replace("\nTitle", `\nToken email (unverified): ${address}\nTitle`);

test("adds the token's email below the one supplied", async () => {
  const token = jwt({ email: "account@example.com", sub: "secret-subject" });
  for (const headers of [
    { authorization: `Bearer ${token}` },
    { Authorization: `Bearer ${token}` },
    { AUTHORIZATION: `bearer ${token}` },
  ]) {
    assert.equal(await emailFor(headers), withTokenEmail("account@example.com"));
  }
});

test("decodes base64url and UTF-8 in the token", async () => {
  const token = jwt({ email: "zoë@example.com", pad: "???>>>~~~" });
  assert.match(token, /[-_]/);
  assert.equal(
    await emailFor({ authorization: `Bearer ${token}` }),
    withTokenEmail("zoë@example.com"),
  );
});

test("keeps the token's email to one line", async () => {
  for (const br of ["\n", "\r", "\r\n", "\u0085", "\u2028", "\u2029"]) {
    const token = jwt({ email: `\u202Ea@example.com${br}Title: Fake` });
    assert.equal(
      await emailFor({ authorization: `Bearer ${token}` }),
      withTokenEmail("a@example.com Title: Fake"),
    );
  }
});

test("accepts the feedback without the line when the token is unusable", async (t) => {
  const logged = ["log", "info", "warn", "error"].map((level) =>
    t.mock.method(console, level, () => {}),
  );
  const unusable = {
    "no header": undefined,
    empty: "",
    "no token": "Bearer ",
    "another scheme": "Basic dXNlcjpwYXNz",
    opaque: "Bearer abc123",
    "too few parts": `Bearer ${encode("{}")}.${encode("{}")}`,
    "not JSON": `Bearer a.${encode("not json")}.c`,
    "not base64url": "Bearer a.!!!.c",
    "null claims": `Bearer ${jwt(null)}`,
    "array claims": `Bearer ${jwt(["a@example.com"])}`,
    "no email claim": `Bearer ${jwt({ sub: "123" })}`,
    "number claim": `Bearer ${jwt({ email: 42 })}`,
    "object claim": `Bearer ${jwt({ email: { a: "a@example.com" } })}`,
    "blank claim": `Bearer ${jwt({ email: " \n " })}`,
    "claim over the limit": `Bearer ${jwt({ email: "x".repeat(255) })}`,
    "oversized token": `Bearer ${jwt({ email: "a@example.com", pad: "x".repeat(20_000) })}`,
  };
  for (const [name, authorization] of Object.entries(unusable)) {
    assert.equal(await emailFor({ authorization }), WITHOUT_TOKEN, name);
  }
  for (const mock of logged) assert.equal(mock.mock.callCount(), 0);
});

test("drops the line rather than the feedback when it won't fit", async () => {
  const system = Object.fromEntries(
    Array.from({ length: 14 }, (_, i) => [`k${i}`, "x".repeat(i < 13 ? 20_000 : 0)]),
  );
  const authorization = `Bearer ${jwt({ email: "account@example.com" })}`;
  const size = Buffer.byteLength(await emailFor({}, { ...FEEDBACK, system }));
  system.k13 = "x".repeat(262_144 - size);

  const message = await emailFor({ authorization }, { ...FEEDBACK, system });
  assert.equal(Buffer.byteLength(message), 262_144);
  assert.ok(!message.includes("Token email"));
});
