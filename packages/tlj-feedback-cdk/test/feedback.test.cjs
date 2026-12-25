const test = require("node:test");
const assert = require("node:assert/strict");
const { App, CfnParameter, Stack } = require("aws-cdk-lib");
const { Template } = require("aws-cdk-lib/assertions");
const { Feedback } = require("../dist/index.js");

test("provisions a topic, email subscription, lambda and function url", () => {
  const app = new App();
  const stack = new Stack(app, "TestStack");
  new Feedback(stack, "Feedback", {
    feedbackEmail: "test@example.com",
    appName: "Demo",
  });

  const template = Template.fromStack(stack);

  template.resourceCountIs("AWS::SNS::Topic", 1);
  template.hasResourceProperties("AWS::SNS::Subscription", {
    Protocol: "email",
    Endpoint: "test@example.com",
  });
  template.resourceCountIs("AWS::Lambda::Function", 1);
  template.resourceCountIs("AWS::Lambda::Url", 1);
  template.hasResourceProperties("AWS::Lambda::Function", {
    Environment: {
      Variables: {
        FEEDBACK_APP_NAME: "Demo",
      },
    },
  });
});

test("publishes to a topic it is handed instead of making one", () => {
  const app = new App();
  const stack = new Stack(app, "TestStack");
  const { Topic } = require("aws-cdk-lib/aws-sns");
  const topic = new Topic(stack, "Existing");
  const feedback = new Feedback(stack, "Feedback", { topic, appName: "Demo" });

  const template = Template.fromStack(stack);

  template.resourceCountIs("AWS::SNS::Topic", 1);
  template.resourceCountIs("AWS::SNS::Subscription", 0);
  assert.equal(feedback.topic, topic);
  template.hasResourceProperties("AWS::Lambda::Function", {
    Environment: {
      Variables: {
        FEEDBACK_TOPIC_ARN: { Ref: stack.getLogicalId(topic.node.defaultChild) },
      },
    },
  });
});

test("subscribes the address to a handed-in topic when both are given", () => {
  const app = new App();
  const stack = new Stack(app, "TestStack");
  const { Topic } = require("aws-cdk-lib/aws-sns");
  const topic = new Topic(stack, "Existing");
  new Feedback(stack, "Feedback", { topic, feedbackEmail: "test@example.com" });

  const template = Template.fromStack(stack);
  template.resourceCountIs("AWS::SNS::Topic", 1);
  template.hasResourceProperties("AWS::SNS::Subscription", {
    Protocol: "email",
    Endpoint: "test@example.com",
    TopicArn: { Ref: stack.getLogicalId(topic.node.defaultChild) },
  });
});

test("refuses to be given neither an address nor a topic", () => {
  const app = new App();
  const stack = new Stack(app, "TestStack");
  assert.throws(() => new Feedback(stack, "Feedback", {}), /feedbackEmail/);
});

function functionProperties(props) {
  const stack = new Stack(new App(), "TestStack");
  new Feedback(stack, "Feedback", {
    feedbackEmail: "test@example.com",
    ...props,
  });
  const functions = Template.fromStack(stack).findResources(
    "AWS::Lambda::Function",
  );
  return Object.values(functions)[0].Properties;
}

test("reserves a concurrency of 2 by default", () => {
  assert.equal(functionProperties({}).ReservedConcurrentExecutions, 2);
});

test("reserves the concurrency it is given, including 0", () => {
  for (const reservedConcurrency of [0, 1, 25]) {
    assert.equal(
      functionProperties({ reservedConcurrency }).ReservedConcurrentExecutions,
      reservedConcurrency,
    );
  }
});

test("reserves nothing when reservedConcurrency is false", () => {
  assert.equal(
    "ReservedConcurrentExecutions" in
      functionProperties({ reservedConcurrency: false }),
    false,
  );
});

test("accepts a reservedConcurrency only known at deploy time", () => {
  const stack = new Stack(new App(), "TestStack");
  const limit = new CfnParameter(stack, "Limit", { type: "Number" });
  new Feedback(stack, "Feedback", {
    feedbackEmail: "test@example.com",
    reservedConcurrency: limit.valueAsNumber,
  });
  Template.fromStack(stack).hasResourceProperties("AWS::Lambda::Function", {
    ReservedConcurrentExecutions: { Ref: "Limit" },
  });
});

test("refuses a reservedConcurrency that isn't a whole number of 0 or more", () => {
  for (const reservedConcurrency of [-1, 1.5, NaN, Infinity, "2", true]) {
    assert.throws(
      () => functionProperties({ reservedConcurrency }),
      /reservedConcurrency must be a whole number/,
    );
  }
});
