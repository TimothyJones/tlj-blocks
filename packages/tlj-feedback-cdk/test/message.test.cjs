const test = require("node:test");
const assert = require("node:assert/strict");
const {
  formatMessage,
  formatSubject,
  validateFeedback,
} = require("../dist/message/message.js");

test("accepts the required fields and drops what isn't in the contract", () => {
  const checked = validateFeedback({
    type: "bug",
    title: "T",
    description: "D",
    extra: "ignored",
  });
  assert.deepEqual(checked, { body: { type: "bug", title: "T", description: "D" } });
});

test("rejects a missing field, a blank one, and a bad type", () => {
  assert.ok("error" in validateFeedback({ type: "bug", title: "T" }));
  assert.ok("error" in validateFeedback({ type: "bug", title: " ", description: "D" }));
  assert.ok("error" in validateFeedback({ type: "praise", title: "T", description: "D" }));
  assert.ok("error" in validateFeedback("not an object"));
  assert.ok("error" in validateFeedback(null));
});

test("takes system as a record of strings and nothing else", () => {
  const good = validateFeedback({
    type: "feature",
    title: "T",
    description: "D",
    system: { "App version": "1.2.3", OS: "macos" },
  });
  assert.deepEqual(good.body.system, { "App version": "1.2.3", OS: "macos" });

  assert.ok("error" in validateFeedback({
    type: "feature", title: "T", description: "D", system: { count: 3 },
  }));
  assert.ok("error" in validateFeedback({
    type: "feature", title: "T", description: "D", system: ["a"],
  }));
});

test("writes the email with the system section after the description", () => {
  const message = formatMessage({
    type: "bug",
    title: "Save does nothing",
    description: "Clicked Save.\nNothing happened.",
    email: "me@example.com",
    system: {
      "App version": "0.1.8",
      "Channel config": '{\n  "roster": []\n}',
    },
  });
  assert.equal(
    message,
    [
      "Type: Bug Report",
      "From: me@example.com",
      "Title: Save does nothing",
      "",
      "Clicked Save.",
      "Nothing happened.",
      "",
      "--- System ---",
      "App version: 0.1.8",
      "Channel config:",
      "  {",
      '    "roster": []',
      "  }",
    ].join("\n"),
  );
});

test("leaves the system section out when there is nothing in it", () => {
  const message = formatMessage({ type: "feature", title: "T", description: "D" });
  assert.equal(message, "Type: Feature Request\nFrom: unknown\nTitle: T\n\nD");
  assert.equal(
    formatMessage({ type: "feature", title: "T", description: "D", system: {} }),
    message,
  );
});

test("cuts the subject to what SNS allows", () => {
  const subject = formatSubject("Demo", {
    type: "bug",
    title: "x".repeat(200),
    description: "D",
  });
  assert.equal(subject.length, 100);
  assert.ok(subject.startsWith("[Demo] Bug Report: "));
});
