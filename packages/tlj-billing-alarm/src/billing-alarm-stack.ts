import { Stack, type StackProps } from "aws-cdk-lib";
import { Construct } from "constructs";
import { BillingAlarm, type BillingAlarmProps } from "./billing-alarm";

/** The only region in which AWS publishes the `AWS/Billing` metrics. */
export const BILLING_METRIC_REGION = "us-east-1";

/**
 * Configuration for {@link BillingAlarmStack}. It takes everything
 * {@link BillingAlarm} takes, plus the usual stack properties.
 */
export interface BillingAlarmStackProps extends StackProps, BillingAlarmProps {}

/**
 * A stack that holds account billing alarms and nothing else.
 *
 * It wraps {@link BillingAlarm} and sets the region to `us-east-1`, the only
 * region where AWS publishes the billing metric, so you do not have to remember
 * to. Passing a different region throws, rather than deploying a stack whose
 * alarms can never fire.
 *
 * One manual step remains. In the billing console, open Billing preferences,
 * tick "Receive CloudWatch billing alerts", and save.
 *
 * @example
 * ```ts
 * // bin/app.ts
 * import { App } from "aws-cdk-lib";
 * import { BillingAlarmStack } from "@tlj-blocks/billing-alarm-cdk";
 *
 * const app = new App();
 * new BillingAlarmStack(app, "BillingAlarms", {
 *   notificationEmail: "me@example.com",
 *   thresholds: [10, 100], // the default
 * });
 * ```
 */
export class BillingAlarmStack extends Stack {
  /** The alarms and the topic this stack created. */
  readonly billingAlarm: BillingAlarm;

  constructor(scope: Construct, id: string, props: BillingAlarmStackProps) {
    const { env, ...rest } = props;

    if (env?.region && env.region !== BILLING_METRIC_REGION) {
      throw new Error(
        `BillingAlarmStack only works in ${BILLING_METRIC_REGION}, because AWS publishes billing metrics there and nowhere else. Got ${env.region}. ` +
          `Use the BillingAlarm construct directly if you need it in a stack of your own.`,
      );
    }

    super(scope, id, { ...rest, env: { ...env, region: BILLING_METRIC_REGION } });

    this.billingAlarm = new BillingAlarm(this, "BillingAlarm", props);
  }
}
