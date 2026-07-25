import {
  type Environment,
  type PaymentIntent,
  PaymentIntentStatus,
  type PaymentMethodType,
  type Prisma,
} from "@prisma/client";
import { sha256 } from "../../core/crypto.js";
import { AppError, NotFoundError } from "../../core/errors.js";
import { createId } from "../../core/ids.js";
import { prisma } from "../../core/prisma.js";
import { enqueueEvent } from "../events/events.service.js";
import { postPaymentCaptured } from "../ledger/ledger.service.js";

export interface PaymentContext {
  organizationId: string;
  accountId: string;
  environment: Environment;
}

export interface CreatePaymentInput {
  amount: number;
  currency: string;
  reference?: string;
  storeId?: string;
  customerEmail?: string;
  description?: string;
  applicationFeeAmount: number;
  paymentMethodType?: PaymentMethodType;
  paymentMethodToken?: string;
  metadata: Record<string, unknown>;
  confirm?: boolean;
}

function paymentPayload(payment: PaymentIntent): Prisma.InputJsonObject {
  return {
    id: payment.id,
    reference: payment.reference,
    amount: payment.amount.toString(),
    feeAmount: payment.feeAmount.toString(),
    netAmount: payment.netAmount.toString(),
    currency: payment.currency,
    status: payment.status,
    environment: payment.environment,
  };
}

async function createIntentInTransaction(
  transaction: Prisma.TransactionClient,
  context: PaymentContext,
  input: CreatePaymentInput,
) {
  const amount = BigInt(input.amount);
  const feeAmount = BigInt(input.applicationFeeAmount);
  if (feeAmount >= amount) {
    throw new AppError(422, "invalid_fee_amount", "Fee amount must be lower than payment amount");
  }

  if (input.storeId) {
    const store = await transaction.store.findFirst({
      where: { id: input.storeId, accountId: context.accountId, status: "ACTIVE" },
    });
    if (!store) throw new NotFoundError("Store");
  }

  const id = createId("paymentIntent");
  const payment = await transaction.paymentIntent.create({
    data: {
      id,
      organizationId: context.organizationId,
      accountId: context.accountId,
      storeId: input.storeId,
      reference: input.reference ?? id,
      amount,
      feeAmount,
      netAmount: amount - feeAmount,
      currency: input.currency,
      status:
        input.paymentMethodType || input.paymentMethodToken
          ? PaymentIntentStatus.REQUIRES_CONFIRMATION
          : PaymentIntentStatus.REQUIRES_PAYMENT_METHOD,
      environment: context.environment,
      description: input.description,
      customerEmail: input.customerEmail,
      metadata: input.metadata as Prisma.InputJsonValue,
    },
  });
  await enqueueEvent(transaction, {
    organizationId: context.organizationId,
    accountId: context.accountId,
    type: "payment_intent.created",
    objectType: "payment_intent",
    objectId: payment.id,
    payload: paymentPayload(payment),
  });
  return payment;
}

export async function createPaymentIntent(
  context: PaymentContext,
  input: CreatePaymentInput,
) {
  const payment = await prisma.$transaction((transaction) =>
    createIntentInTransaction(transaction, context, input),
  );

  if (input.confirm && input.paymentMethodType) {
    return confirmPaymentIntent(context, payment.id, {
      paymentMethodType: input.paymentMethodType,
      paymentMethodToken: input.paymentMethodToken,
    });
  }
  return payment;
}

export async function confirmPaymentIntent(
  context: PaymentContext,
  paymentIntentId: string,
  input: {
    paymentMethodType: PaymentMethodType;
    paymentMethodToken?: string;
  },
) {
  return prisma.$transaction(async (transaction) => {
    const payment = await transaction.paymentIntent.findFirst({
      where: { id: paymentIntentId, accountId: context.accountId },
    });
    if (!payment) throw new NotFoundError("Payment intent");
    if (
      payment.status === PaymentIntentStatus.SUCCEEDED ||
      payment.status === PaymentIntentStatus.CANCELED
    ) {
      return payment;
    }

    if (context.environment === "LIVE") {
      const provider = await transaction.providerConnection.findFirst({
        where: {
          accountId: context.accountId,
          environment: "LIVE",
          status: "ACTIVE",
          capabilities: { has: input.paymentMethodType },
        },
        orderBy: { priority: "asc" },
      });
      if (!provider) {
        throw new AppError(
          409,
          "provider_not_configured",
          "Live execution remains disabled until an eligible payment provider is configured",
        );
      }
      throw new AppError(
        501,
        "provider_adapter_pending",
        "The selected live provider adapter has not been enabled",
      );
    }

    const token = input.paymentMethodToken ?? `sandbox_${createId("paymentMethod")}`;
    const paymentMethod = await transaction.paymentMethod.create({
      data: {
        id: createId("paymentMethod"),
        organizationId: context.organizationId,
        accountId: context.accountId,
        type: input.paymentMethodType,
        provider: "atlaspay_sandbox",
        providerToken: token,
        fingerprint: sha256(token).slice(0, 32),
        reusable: false,
      },
    });
    const attempt = await transaction.paymentAttempt.create({
      data: {
        id: createId("paymentAttempt"),
        paymentIntentId: payment.id,
        provider: "atlaspay_sandbox",
        providerPaymentId: `sandbox_${payment.id}`,
        amount: payment.amount,
        currency: payment.currency,
        status: "SUCCEEDED",
        providerResponse: { sandbox: true },
      },
    });
    await transaction.charge.create({
      data: {
        id: createId("charge"),
        paymentIntentId: payment.id,
        attemptId: attempt.id,
        providerChargeId: `sandbox_charge_${payment.id}`,
        status: "succeeded",
        amount: payment.amount,
        amountCaptured: payment.amount,
        currency: payment.currency,
      },
    });
    const succeeded = await transaction.paymentIntent.update({
      where: { id: payment.id },
      data: {
        paymentMethodId: paymentMethod.id,
        status: PaymentIntentStatus.SUCCEEDED,
      },
    });
    await postPaymentCaptured(transaction, {
      organizationId: context.organizationId,
      accountId: context.accountId,
      paymentIntentId: payment.id,
      amount: payment.amount,
      feeAmount: payment.feeAmount,
      assetCode: payment.currency,
    });
    await enqueueEvent(transaction, {
      organizationId: context.organizationId,
      accountId: context.accountId,
      type: "payment_intent.succeeded",
      objectType: "payment_intent",
      objectId: succeeded.id,
      payload: paymentPayload(succeeded),
    });
    return succeeded;
  });
}

export async function getPaymentIntent(context: PaymentContext, id: string) {
  const payment = await prisma.paymentIntent.findFirst({
    where: { id, accountId: context.accountId },
    include: { attempts: { orderBy: { createdAt: "desc" } }, charges: true },
  });
  if (!payment) throw new NotFoundError("Payment intent");
  return payment;
}

export async function listPaymentIntents(
  context: Pick<PaymentContext, "accountId">,
  input: { status?: string; limit: number; cursor?: string },
) {
  const rows = await prisma.paymentIntent.findMany({
    where: {
      accountId: context.accountId,
      ...(input.status ? { status: input.status as PaymentIntentStatus } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: input.limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > input.limit;
  const data = hasMore ? rows.slice(0, input.limit) : rows;
  return {
    data,
    hasMore,
    nextCursor: hasMore ? data.at(-1)?.id : undefined,
  };
}
