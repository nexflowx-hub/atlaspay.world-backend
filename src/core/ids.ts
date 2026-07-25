import { randomBytes } from "node:crypto";

const prefixes = {
  paymentIntent: "xpi",
  paymentAttempt: "xpa",
  paymentMethod: "xpm",
  charge: "xch",
  refund: "xre",
  dispute: "xdp",
  checkoutSession: "xcs",
  ledgerEntry: "xle",
  payout: "xpo",
  externalAccount: "xea",
  event: "xevt",
  webhookEndpoint: "xwe",
} as const;

export type ResourceName = keyof typeof prefixes;

export function createId(resource: ResourceName): string {
  return `${prefixes[resource]}_${randomBytes(12).toString("hex")}`;
}
