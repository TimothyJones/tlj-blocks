const test = require("node:test");
const assert = require("node:assert/strict");
const {
  LIMITS,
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
      "From (unverified): me@example.com",
      "Title: Save does nothing",
      "",
      "  Clicked Save.",
      "  Nothing happened.",
      "",
      "--- System ---",
      "  App version: 0.1.8",
      "  Channel config:",
      "    {",
      '      "roster": []',
      "    }",
    ].join("\n"),
  );
});

test("leaves the system section out when there is nothing in it", () => {
  const message = formatMessage({ type: "feature", title: "T", description: "D" });
  assert.equal(message, "Type: Feature Request\nFrom (unverified): unknown\nTitle: T\n\n  D");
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
  assert.equal(subject.length, 99);
  assert.ok(subject.startsWith("[Demo] Bug Report: "));
});

const LINE_BREAKS = ["\n", "\r", "\r\n", "\v", "\f", "\u0085", "\u2028", "\u2029"];
const ANY_LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/;

test("keeps the title, email and system keys to one line each", () => {
  for (const br of LINE_BREAKS) {
    const message = formatMessage({
      type: "bug",
      title: `Real${br}Title: Fake`,
      description: "D",
      email: `me@example.com${br}--- System ---`,
      system: { [`OS${br}Title: Fake`]: "macos" },
    });
    assert.deepEqual(
      message.split(ANY_LINE_BREAK),
      [
        "Type: Bug Report",
        "From (unverified): me@example.com --- System ---",
        "Title: Real Title: Fake",
        "",
        "  D",
        "",
        "--- System ---",
        "  OS Title: Fake: macos",
      ],
      JSON.stringify(br),
    );
  }
});

test("indents every line of the description and of a multi-line value", () => {
  for (const br of LINE_BREAKS) {
    const message = formatMessage({
      type: "bug",
      title: "T",
      description: `one${br}--- System ---${br}Title: Fake`,
      system: { Settings: `a${br}Title: Fake` },
    });
    assert.deepEqual(
      message.split(ANY_LINE_BREAK).slice(4),
      [
        "  one",
        "  --- System ---",
        "  Title: Fake",
        "",
        "--- System ---",
        "  Settings:",
        "    a",
        "    Title: Fake",
      ],
      JSON.stringify(br),
    );
  }
});

test("starts only the handler's own lines at the left margin", () => {
  const hostile = [
    "Type",
    "From (unverified)",
    "Token email (unverified)",
    "Title",
    "--- System ---",
    "\nTitle",
    "",
  ];
  for (const value of ["Fake", "Fake\nTitle: Fake\r--- System ---\u2028\u2028Type: Fake"]) {
    const message = formatMessage({
      type: "bug",
      title: "Real",
      description: `--- System ---\n${value}`,
      email: "me@example.com",
      system: Object.fromEntries(hostile.map((key) => [key, value])),
    });
    assert.deepEqual(
      message.split(ANY_LINE_BREAK).filter((line) => !line.startsWith("  ")),
      [
        "Type: Bug Report",
        "From (unverified): me@example.com",
        "Title: Real",
        "",
        "",
        "--- System ---",
      ],
    );
  }
});

test("removes bidi overrides and other control characters", () => {
  const message = formatMessage({
    type: "bug",
    title: "a\u202Eb\tc\u0000d",
    description: "\u2066x\u2069\ty\u0007z",
    email: "\u202Dme@example.com",
    system: { "k\u202E": "v\u202E" },
  });
  assert.equal(
    message,
    [
      "Type: Bug Report",
      "From (unverified): me@example.com",
      "Title: ab c d",
      "",
      "  x\ty z",
      "",
      "--- System ---",
      "  k: v",
    ].join("\n"),
  );
});

test("gives SNS a subject with no line breaks or control characters", () => {
  const subject = formatSubject("De\nmo", {
    type: "bug",
    title: "a\r\nb\u2028c\u0000d\u202Ee",
    description: "D",
  });
  assert.equal(subject, "[De mo] Bug Report: a b c de");
});

test("doesn't cut the subject through a surrogate pair", () => {
  for (const pad of ["", "x"]) {
    const subject = formatSubject("Demo", {
      type: "bug",
      title: pad + "\u{1F600}".repeat(90),
      description: "D",
    });
    assert.ok(subject.length >= 98 && subject.length <= 99);
    assert.ok(subject.isWellFormed());
  }
});

test("rejects a title or description with nothing visible in it", () => {
  for (const blank of ["\n\t", "\u0000", "\u202E", "\u200B"]) {
    assert.ok("error" in validateFeedback({ type: "bug", title: blank, description: "D" }));
    assert.ok("error" in validateFeedback({ type: "bug", title: "T", description: blank }));
  }
});

test("accepts each field at its limit and names the one that is over", () => {
  const base = { type: "bug", title: "T", description: "D" };
  const entries = (count) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, "v"]));
  const cases = [
    [(n) => ({ title: "x".repeat(n) }), LIMITS.title, /^title .* 200 /],
    [(n) => ({ email: "x".repeat(n) }), LIMITS.email, /^email .* 254 /],
    [(n) => ({ description: "x".repeat(n) }), LIMITS.description, /^description .* 20000 /],
    [(n) => ({ system: entries(n) }), LIMITS.systemEntries, /^system .* 50 entries/],
    [(n) => ({ system: { ["k".repeat(n)]: "v" } }), LIMITS.systemKey, /system key .* 100 /],
    [(n) => ({ system: { Log: "v".repeat(n) } }), LIMITS.systemValue, /"Log" .* 20000 /],
  ];
  for (const [fields, limit, expected] of cases) {
    assert.ok("body" in validateFeedback({ ...base, ...fields(limit) }));
    assert.match(validateFeedback({ ...base, ...fields(limit + 1) }).error, expected);
  }
});
