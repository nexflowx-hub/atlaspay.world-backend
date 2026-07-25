import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../core/async-handler.js";
import { AppError, NotFoundError } from "../../core/errors.js";
import { sendData } from "../../core/http.js";
import { createId } from "../../core/ids.js";
import { prisma } from "../../core/prisma.js";
import { requireApiKey, requireScope } from "../../middleware/api-key.js";
import { requireIdempotencyKey } from "../../middleware/idempotency.js";
import { validate } from "../../middleware/validate.js";
import { enqueueEvent } from "../events/events.service.js";
import { postRefund } from "../ledger/ledger.service.js";

const refundSchema = z.object({
  paymentIntentId: z.string().startsWith("xpi_"),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  reason: z.string().trim().max(240).optional(),
});

export const refundsRouter = Router();
refundsRouter.use(requireApiKey);

refundsRouter.post(
  "/",
  requireScope("refunds:write"),
  requireIdempotencyKey,
  validate("body", refundSchema),
  asyncHandler(async (request, response) => {
    const apiKey = request.apiKey!;
    const refund = await prisma.$transaction(async (transaction) => {
      const payment = await transaction.paymentIntent.findFirst({
        where: {
          id: request.body.paymentIntentId,
          accountId: apiKey.accountId,
          status: "SUCCEEDED",
        },
      });
      if (!payment) throw new NotFoundError("Successful payment intent");
      if (apiKey.environment === "LIVE") {
        throw new AppError(
          501,
          "provider_adapter_pending",
          "Live refunds remain disabled until a provider adapter is configured",
        );
      }
      const previous = await transaction.refund.aggregate({
        where: { paymentIntentId: payment.id, status: { in: ["PENDING", "SUCCEEDED"] } },
        _sum: { amount: true },
      });
      const remaining = payment.amount - (previous._sum.amount ?? 0n);
      const amount = request.body.amount ? BigInt(request.body.amount) : remaining;
      if (amount <= 0n || amount > remaining) {
        throw new AppError(422, "invalid_refund_amount", "Refund exceeds the refundable amount");
      }
      const charge = await transaction.charge.findFirst({
        where: { paymentIntentId: payment.id },
        orderBy: { createdAt: "desc" },
      });
      const created = await transaction.refund.create({
        data: {
          id: createId("refund"),
          organizationId: apiKey.organizationId,
          accountId: apiKey.accountId,
          paymentIntentId: payment.id,
          chargeId: charge?.id,
          amount,
          currency: payment.currency,
          status: "SUCCEEDED",
          reason: request.body.reason,
          providerRefundId: `sandbox_refund_${payment.id}`,
        },
      });
      const feeReversal =
        payment.amount === 0n ? 0n : (payment.feeAmount * amount) / payment.amount;
      await postRefund(transaction, {
        organizationId: apiKey.organizationId,
        accountId: apiKey.accountId,
        refundId: created.id,
        amount,
        feeReversalAmount: feeReversal,
        assetCode: payment.currency,
      });
      await enqueueEvent(transaction, {
        organizationId: apiKey.organizationId,
        accountId: apiKey.accountId,
        type: "refund.succeeded",
        objectType: "refund",
        objectId: created.id,
        payload: {
          id: created.id,
          paymentIntentId: payment.id,
          amount: amount.toString(),
          currency: payment.currency,
          status: created.status,
        },
      });
      return created;
    });
    return sendData(response, refund, 201);
  }),
);
