import { CheckoutSessionStatus, type Prisma } from "@prisma/client";
import { env } from "../../core/env.js";
import { AppError, NotFoundError } from "../../core/errors.js";
import { createId } from "../../core/ids.js";
import { prisma } from "../../core/prisma.js";
import { enqueueEvent } from "../events/events.service.js";
import {
  confirmPaymentIntent,
  createPaymentIntent,
  type PaymentContext,
} from "../payments/payment.service.js";
import type { PaymentMethodType } from "@prisma/client";

export async function createCheckoutSession(
  context: PaymentContext,
  input: {
    storeId: string;
    amount: number;
    currency: string;
    reference: string;
    customerEmail?: string;
    customerName?: string;
    allowedPaymentMethods?: PaymentMethodType[];
    successUrl?: string;
    cancelUrl?: string;
    expiresInMinutes: number;
    metadata: Record<string, unknown>;
  },
) {
  return prisma.$transaction(async (transaction) => {
    const store = await transaction.store.findFirst({
      where: { id: input.storeId, accountId: context.accountId, status: "ACTIVE" },
    });
    if (!store) throw new NotFoundError("Store");

    const session = await transaction.checkoutSession.create({
      data: {
        id: createId("checkoutSession"),
        organizationId: context.organizationId,
        accountId: context.accountId,
        storeId: store.id,
        reference: input.reference,
        amount: BigInt(input.amount),
        currency: input.currency,
        environment: context.environment,
        customerEmail: input.customerEmail,
        customerName: input.customerName,
        allowedPaymentMethods:
          input.allowedPaymentMethods ?? store.allowedPaymentMethods,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        brandColor: store.brandColor,
        logoUrl: store.logoUrl,
        metadata: input.metadata as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + input.expiresInMinutes * 60 * 1000),
      },
    });
    await enqueueEvent(transaction, {
      organizationId: context.organizationId,
      accountId: context.accountId,
      type: "checkout_session.created",
      objectType: "checkout_session",
      objectId: session.id,
      payload: {
        id: session.id,
        reference: session.reference,
        amount: session.amount.toString(),
        currency: session.currency,
        status: session.status,
      },
    });
    return {
      ...session,
      checkoutUrl: `${env.CHECKOUT_BASE_URL}/pay/${session.id}`,
    };
  });
}

export async function getPublicCheckoutSession(sessionId: string) {
  const session = await prisma.checkoutSession.findUnique({
    where: { id: sessionId },
    include: {
      store: { select: { name: true, domain: true } },
    },
  });
  if (!session) throw new NotFoundError("Checkout session");

  let status = session.status;
  if (
    session.expiresAt <= new Date() &&
    session.status === CheckoutSessionStatus.OPEN
  ) {
    const updated = await prisma.checkoutSession.update({
      where: { id: session.id },
      data: { status: CheckoutSessionStatus.EXPIRED },
    });
    status = updated.status;
  }

  return {
    id: session.id,
    reference: session.reference,
    amount: session.amount,
    currency: session.currency,
    status,
    environment: session.environment,
    customerEmail: session.customerEmail,
    customerName: session.customerName,
    allowedPaymentMethods: session.allowedPaymentMethods,
    successUrl: session.successUrl,
    cancelUrl: session.cancelUrl,
    brandColor: session.brandColor,
    logoUrl: session.logoUrl,
    expiresAt: session.expiresAt,
    merchant: session.store,
  };
}

export async function initiateCheckout(input: {
  sessionId: string;
  paymentMethodType: PaymentMethodType;
  paymentMethodToken?: string;
  customer?: { email?: string; name?: string };
}) {
  const session = await prisma.checkoutSession.findUnique({
    where: { id: input.sessionId },
  });
  if (!session) throw new NotFoundError("Checkout session");
  if (session.status === CheckoutSessionStatus.COMPLETED && session.paymentIntentId) {
    return {
      session: await getPublicCheckoutSession(session.id),
      paymentIntentId: session.paymentIntentId,
    };
  }
  if (session.expiresAt <= new Date()) {
    await prisma.checkoutSession.update({
      where: { id: session.id },
      data: { status: CheckoutSessionStatus.EXPIRED },
    });
    throw new AppError(410, "checkout_session_expired", "Checkout session has expired");
  }
  if (session.status !== CheckoutSessionStatus.OPEN) {
    throw new AppError(409, "checkout_session_unavailable", "Checkout session is not open");
  }
  if (!session.allowedPaymentMethods.includes(input.paymentMethodType)) {
    throw new AppError(
      422,
      "payment_method_not_allowed",
      "The selected payment method is not enabled for this checkout",
    );
  }

  const context: PaymentContext = {
    organizationId: session.organizationId,
    accountId: session.accountId,
    environment: session.environment,
  };
  const payment = await createPaymentIntent(context, {
    amount: Number(session.amount),
    currency: session.currency,
    reference: `checkout:${session.id}`,
    storeId: session.storeId,
    customerEmail: input.customer?.email ?? session.customerEmail ?? undefined,
    description: `Checkout ${session.reference}`,
    applicationFeeAmount: 0,
    paymentMethodType: input.paymentMethodType,
    paymentMethodToken: input.paymentMethodToken,
    metadata: { checkoutSessionId: session.id },
  });
  const confirmed = await confirmPaymentIntent(context, payment.id, {
    paymentMethodType: input.paymentMethodType,
    paymentMethodToken: input.paymentMethodToken,
  });
  const completed = await prisma.checkoutSession.update({
    where: { id: session.id },
    data: {
      paymentIntentId: confirmed.id,
      status:
        confirmed.status === "SUCCEEDED"
          ? CheckoutSessionStatus.COMPLETED
          : CheckoutSessionStatus.PROCESSING,
      customerEmail: input.customer?.email ?? session.customerEmail,
      customerName: input.customer?.name ?? session.customerName,
    },
  });

  return {
    session: await getPublicCheckoutSession(completed.id),
    paymentIntentId: confirmed.id,
    paymentStatus: confirmed.status,
  };
}
