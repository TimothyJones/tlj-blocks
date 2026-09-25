const test = require("node:test");
const assert = require("node:assert/strict");
const { App, Stack } = require("aws-cdk-lib");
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
