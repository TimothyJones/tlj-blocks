const test = require("node:test");
const assert = require("node:assert/strict");
const { App, Stack } = require("aws-cdk-lib");
const { Template, Match } = require("aws-cdk-lib/assertions");
const {
  BillingAlarm,
  BillingAlarmStack,
} = require("../dist/index.js");

const usEast1 = (app, id = "TestStack") =>
  new Stack(app, id, { env: { account: "111111111111", region: "us-east-1" } });

test("creates a topic, email subscription and an alarm per default threshold", () => {
  const stack = usEast1(new App());
  new BillingAlarm(stack, "BillingAlarm", {
    notificationEmail: "me@example.com",
  });

  const template = Template.fromStack(stack);

  template.resourceCountIs("AWS::SNS::Topic", 1);
  template.hasResourceProperties("AWS::SNS::Subscription", {
    Protocol: "email",
    Endpoint: "me@example.com",
  });

  template.resourceCountIs("AWS::CloudWatch::Alarm", 2);
  for (const threshold of [10, 100]) {
    template.hasResourceProperties("AWS::CloudWatch::Alarm", {
      AlarmName: `aws-billing-over-${threshold}-USD`,
      Namespace: "AWS/Billing",
      MetricName: "EstimatedCharges",
      Dimensions: [{ Name: "Currency", Value: "USD" }],
      Statistic: "Maximum",
      Threshold: threshold,
      EvaluationPeriods: 1,
      ComparisonOperator: "GreaterThanThreshold",
      TreatMissingData: "notBreaching",
      AlarmActions: Match.anyValue(),
    });
  }
});

test("honours custom thresholds, currency and name prefix", () => {
  const stack = usEast1(new App());
  new BillingAlarm(stack, "BillingAlarm", {
    notificationEmail: "me@example.com",
    thresholds: [5],
    currency: "AUD",
    alarmNamePrefix: "personal",
  });

  const template = Template.fromStack(stack);
  template.resourceCountIs("AWS::CloudWatch::Alarm", 1);
  template.hasResourceProperties("AWS::CloudWatch::Alarm", {
    AlarmName: "personal-billing-over-5-AUD",
    Dimensions: [{ Name: "Currency", Value: "AUD" }],
    Threshold: 5,
  });
});

test("uses a supplied topic instead of creating one", () => {
  const stack = usEast1(new App());
  const { Topic } = require("aws-cdk-lib/aws-sns");
  const topic = new Topic(stack, "Existing");

  new BillingAlarm(stack, "BillingAlarm", { topic });

  const template = Template.fromStack(stack);
  template.resourceCountIs("AWS::SNS::Topic", 1);
  template.resourceCountIs("AWS::SNS::Subscription", 0);
  template.resourceCountIs("AWS::CloudWatch::Alarm", 2);
});

test("rejects invalid configuration", () => {
  const stack = usEast1(new App());

  assert.throws(
    () => new BillingAlarm(stack, "NoTarget", {}),
    /notificationEmail/,
  );
  assert.throws(
    () =>
      new BillingAlarm(stack, "Empty", {
        notificationEmail: "me@example.com",
        thresholds: [],
      }),
    /must not be empty/,
  );
  assert.throws(
    () =>
      new BillingAlarm(stack, "Negative", {
        notificationEmail: "me@example.com",
        thresholds: [-1],
      }),
    /positive numbers/,
  );
  assert.throws(
    () =>
      new BillingAlarm(stack, "Duplicate", {
        notificationEmail: "me@example.com",
        thresholds: [10, 10],
      }),
    /duplicates/,
  );
});

test("stack pins itself to us-east-1 and rejects other regions", () => {
  const app = new App();
  const stack = new BillingAlarmStack(app, "Billing", {
    notificationEmail: "me@example.com",
  });

  assert.equal(stack.region, "us-east-1");
  Template.fromStack(stack).resourceCountIs("AWS::CloudWatch::Alarm", 2);

  assert.throws(
    () =>
      new BillingAlarmStack(app, "Wrong", {
        notificationEmail: "me@example.com",
        env: { region: "ap-southeast-2" },
      }),
    /us-east-1/,
  );
});
