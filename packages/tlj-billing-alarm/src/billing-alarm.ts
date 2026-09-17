import { Duration } from "aws-cdk-lib";
import { Construct } from "constructs";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cloudwatchActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as sns from "aws-cdk-lib/aws-sns";
import * as snsSubscriptions from "aws-cdk-lib/aws-sns-subscriptions";

/** Spend thresholds used when {@link BillingAlarmProps.thresholds} is omitted. */
export const DEFAULT_THRESHOLDS = [10, 100];

/**
 * Configuration for the {@link BillingAlarm} construct.
 */
export interface BillingAlarmProps {
  /**
   * Email address that receives the alarm notifications.
   *
   * The construct creates an SNS email subscription for this address. After
   * the first deploy, AWS sends one confirmation email here. You must click the
   * link in it before SNS delivers any notification.
   *
   * Ignored when {@link topic} is supplied.
   */
  notificationEmail?: string;

  /**
   * Spend levels, in {@link currency}, to alarm at. The construct creates one
   * alarm per threshold, so you get a separate email each time the bill crosses
   * one of them.
   *
   * @default [10, 100]
   */
  thresholds?: number[];

  /**
   * Currency of the estimated-charges metric. This must match the currency
   * your account is billed in. AWS publishes the metric under that one currency
   * only, so a mismatch produces alarms that never receive data.
   *
   * @default "USD"
   */
  currency?: string;

  /**
   * An existing SNS topic to notify instead of creating one. Use this to send
   * billing alarms to a topic you already have, such as one wired to Slack or
   * PagerDuty. When set, the construct ignores {@link notificationEmail}.
   *
   * @default - a new topic with an email subscription to `notificationEmail`
   */
  topic?: sns.ITopic;

  /**
   * Explicit SNS topic name for the created topic. Leave unset to let
   * CloudFormation generate a unique name.
   *
   * @default - a CloudFormation-generated name
   */
  topicName?: string;

  /**
   * Prefix for the generated alarm names. `MyAccount` yields
   * `MyAccount-billing-over-10-USD`. The alarm name is what you see in the
   * CloudWatch console and in the subject of the notification email.
   *
   * @default "aws"
   */
  alarmNamePrefix?: string;

  /**
   * How often the alarms evaluate the estimated-charges metric. AWS refreshes
   * this metric a few times a day, so a period shorter than a few hours only
   * adds evaluations that find no new data.
   *
   * @default Duration.hours(6)
   */
  period?: Duration;
}

/**
 * CloudWatch billing alarms for an AWS account.
 *
 * In your stack it creates an {@link sns.Topic} with an email subscription,
 * unless you pass your own topic, and one {@link cloudwatch.Alarm} per
 * threshold. Each alarm watches the `AWS/Billing EstimatedCharges` metric and
 * notifies the topic when the month-to-date charges pass its threshold.
 *
 * CloudFormation cannot do either of the two account-level prerequisites, so
 * you have to do them once by hand.
 *
 * 1. Turn on billing alerts. In the billing console, open Billing preferences,
 *    tick "Receive CloudWatch billing alerts", and save. Until you do, AWS
 *    never publishes the metric and the alarms stay in `INSUFFICIENT_DATA`.
 * 2. Deploy to `us-east-1`. AWS publishes the billing metric there only,
 *    whatever regions you spend in. {@link BillingAlarmStack} sets the region
 *    for you. If you use this construct directly, put it in a `us-east-1`
 *    stack.
 *
 * The charges reset at the start of each month, so an alarm that fired in
 * January returns to `OK` in February and can fire again.
 *
 * @example
 * ```ts
 * import { Stack, StackProps } from "aws-cdk-lib";
 * import { Construct } from "constructs";
 * import { BillingAlarm } from "@tlj-blocks/billing-alarm-cdk";
 *
 * export class OpsStack extends Stack {
 *   constructor(scope: Construct, id: string, props?: StackProps) {
 *     // The billing metric only exists in us-east-1.
 *     super(scope, id, { ...props, env: { ...props?.env, region: "us-east-1" } });
 *
 *     new BillingAlarm(this, "BillingAlarm", {
 *       notificationEmail: "me@example.com",
 *       thresholds: [10, 100],
 *     });
 *   }
 * }
 * ```
 */
export class BillingAlarm extends Construct {
  /** The topic the alarms notify. Add more subscribers to it if you need them. */
  readonly topic: sns.ITopic;
  /** One alarm per threshold, in the order the thresholds were given. */
  readonly alarms: cloudwatch.Alarm[];

  constructor(scope: Construct, id: string, props: BillingAlarmProps = {}) {
    super(scope, id);

    const currency = props.currency ?? "USD";
    const prefix = props.alarmNamePrefix ?? "aws";
    const period = props.period ?? Duration.hours(6);
    const thresholds = props.thresholds ?? DEFAULT_THRESHOLDS;

    if (thresholds.length === 0) {
      throw new Error("BillingAlarm: `thresholds` must not be empty.");
    }
    for (const threshold of thresholds) {
      if (!Number.isFinite(threshold) || threshold <= 0) {
        throw new Error(
          `BillingAlarm: thresholds must be positive numbers, got ${threshold}.`,
        );
      }
    }
    if (new Set(thresholds).size !== thresholds.length) {
      // Duplicates would collide on the generated alarm name.
      throw new Error("BillingAlarm: `thresholds` must not contain duplicates.");
    }

    if (props.topic) {
      this.topic = props.topic;
    } else {
      if (!props.notificationEmail) {
        throw new Error(
          "BillingAlarm: pass `notificationEmail`, or `topic` to notify an existing topic.",
        );
      }
      const topic = new sns.Topic(this, "Topic", {
        topicName: props.topicName,
        displayName: "AWS Billing Alarms",
      });
      // SNS delivers nothing until the recipient confirms this subscription.
      topic.addSubscription(
        new snsSubscriptions.EmailSubscription(props.notificationEmail),
      );
      this.topic = topic;
    }

    const action = new cloudwatchActions.SnsAction(this.topic);

    this.alarms = thresholds.map((threshold) => {
      // AWS/Billing EstimatedCharges is a cumulative month-to-date total. AWS
      // publishes it in us-east-1 only, a few times a day. Maximum over the
      // period is the right statistic for a running total.
      const metric = new cloudwatch.Metric({
        namespace: "AWS/Billing",
        metricName: "EstimatedCharges",
        dimensionsMap: { Currency: currency },
        statistic: "Maximum",
        period,
      });

      const alarm = new cloudwatch.Alarm(this, `Over${threshold}`, {
        alarmName: `${prefix}-billing-over-${threshold}-${currency}`,
        alarmDescription: `Estimated AWS charges for the current month exceeded ${threshold} ${currency}.`,
        metric,
        threshold,
        evaluationPeriods: 1,
        comparisonOperator:
          cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        // Early in the month, and before you switch billing alerts on, there
        // is no data. That is not a billing problem, so do not alarm on it.
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });

      alarm.addAlarmAction(action);
      return alarm;
    });
  }
}
